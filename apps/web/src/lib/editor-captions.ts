/**
 * Browser-side auto captions for the Studio Editor (round 3, §9).
 *
 * Runs OpenAI Whisper (tiny, multilingual) entirely in the browser via
 * `@huggingface/transformers` (ONNX Runtime Web / WebAssembly). The model
 * is downloaded from the HuggingFace hub on first use and cached by the
 * library (IndexedDB), so later uses are offline. No server endpoint, no
 * API key, no audio ever leaves the device.
 *
 * The UI agent consumes exactly this API (see round3-contract.md §9):
 *   - `isAutoCaptionsAvailable()` — false when the engine cannot load.
 *   - `transcribeVideoFile(file, onProgress)` — word timestamps merged
 *     into phrase segments; `[]` when no speech is found.
 *
 * The transformers library is loaded with a dynamic `import()` so it is
 * code-split out of the main bundle and only fetched when captions are
 * actually used.
 */

export interface CaptionSegment {
  /** Start time in seconds (timeline time of the source video). */
  start: number
  /** End time in seconds. */
  end: number
  text: string
  /** Word timestamps (round 4, item 36) for karaoke highlight. */
  words?: { start: number; end: number; text: string }[]
}

export interface CaptionProgress {
  phase: 'loading-model' | 'transcribing' | 'done'
  /** 0..100. During 'transcribing' this stays 0 — the pipeline reports no
   *  per-chunk progress; the phase + note are the honest signal. */
  percent: number
  note: string
}

/** Multilingual tiny Whisper, as specified by the round-3 contract. */
const MODEL_ID = 'Xenova/whisper-tiny'

/** Whisper expects 16 kHz mono audio. */
const SAMPLE_RATE = 16000

/** Phrase merging: at most this many words per caption… */
const MAX_WORDS_PER_SEGMENT = 8
/** …or this long in seconds… */
const MAX_SEGMENT_SECONDS = 4
/** …and a pause longer than this always starts a new caption. */
const WORD_GAP_BREAK_SECONDS = 1.0

/** Internal chunking handed to the Whisper pipeline (its own stride
 *  handling merges the overlaps). */
const CHUNK_LENGTH_S = 30
const STRIDE_LENGTH_S = 5

interface WordTimestamp {
  start: number
  end: number
  text: string
}

interface TranscriptionResult {
  text: string
  chunks?: { timestamp: [number, number]; text: string }[]
}

type TranscriberFn = (
  audio: Float32Array,
  options: {
    return_timestamps: 'word'
    chunk_length_s: number
    stride_length_s: number
    task: 'transcribe'
  },
) => Promise<TranscriptionResult>

interface ModelLoadProgressInfo {
  status: string
  name?: string
  file?: string
  progress?: number
  loaded?: number
  total?: number
}

/** Cached promise for the loaded pipeline — the ~40 MB model downloads once. */
let transcriberPromise: Promise<TranscriberFn> | null = null

/**
 * True when the in-browser transcription engine can plausibly run.
 * Never throws. This only proves the library bundle loads and WebAssembly
 * exists — it does NOT download the model (that would cost ~40 MB just to
 * answer "is it available?"); a failed model download surfaces as a
 * thrown Error from `transcribeVideoFile` instead.
 */
export async function isAutoCaptionsAvailable(): Promise<boolean> {
  try {
    if (typeof WebAssembly !== 'object' || typeof WebAssembly.instantiate !== 'function') {
      return false
    }
    if (typeof window === 'undefined' || typeof window.AudioContext === 'undefined') {
      return false
    }
    await import('@huggingface/transformers')
    return true
  } catch {
    return false
  }
}

/**
 * Transcribe the audio track of a video (or audio) file into caption
 * segments. Throws a plain Error with a human message on failure
 * (unreadable file, model download failed, out of memory). Returns `[]`
 * when the file has no detectable speech — the caller shows
 * "No speech found in this video".
 */
export async function transcribeVideoFile(
  file: File,
  onProgress: (p: CaptionProgress) => void,
): Promise<CaptionSegment[]> {
  onProgress({ phase: 'loading-model', percent: 0, note: 'Reading audio from video…' })

  let audio: Float32Array
  try {
    audio = await decodeFileToMono16k(file)
  } catch {
    throw new Error(
      'Could not read audio from this file. Use a video with an audio track (MP4, WebM, MOV).',
    )
  }
  if (audio.length === 0) {
    onProgress({ phase: 'done', percent: 100, note: 'No speech found in this video' })
    return []
  }
  // Whisper pads short audio to its 30 s chunk size and can hallucinate
  // words with timestamps beyond the real audio (e.g. a stray "you" at
  // 10–30 s on a 3 s silence clip). Anything outside the real duration
  // is not speech in this file, so it is dropped, never captioned.
  const durationSeconds = audio.length / SAMPLE_RATE

  let transcriber: TranscriberFn
  try {
    transcriber = await loadTranscriber(onProgress)
  } catch (err) {
    throw new Error(
      `Could not load the speech model — check your connection and try again. (${errorMessage(err)})`,
    )
  }

  onProgress({ phase: 'transcribing', percent: 0, note: 'Transcribing audio…' })
  let result: TranscriptionResult
  try {
    result = await transcriber(audio, {
      return_timestamps: 'word',
      chunk_length_s: CHUNK_LENGTH_S,
      stride_length_s: STRIDE_LENGTH_S,
      task: 'transcribe',
    })
  } catch (err) {
    // Drop the cached pipeline so a later retry reloads it fresh.
    transcriberPromise = null
    throw new Error(`Transcription failed. (${errorMessage(err)})`)
  }

  const words: WordTimestamp[] = (result.chunks ?? [])
    .filter(
      (c): c is { timestamp: [number, number]; text: string } =>
        Array.isArray(c.timestamp) &&
        typeof c.timestamp[0] === 'number' &&
        typeof c.timestamp[1] === 'number' &&
        c.timestamp[1] > c.timestamp[0] &&
        typeof c.text === 'string' &&
        c.text.trim().length > 0,
    )
    .map((c) => ({
      start: c.timestamp[0],
      end: Math.min(c.timestamp[1], durationSeconds),
      text: c.text.trim(),
    }))
    .filter((w) => w.start < durationSeconds && w.end > w.start)
    .sort((a, b) => a.start - b.start)

  const segments = mergeWordsIntoSegmentsWithWords(words)
  onProgress({
    phase: 'done',
    percent: 100,
    note:
      segments.length > 0
        ? `${segments.length} caption${segments.length === 1 ? '' : 's'} found`
        : 'No speech found in this video',
  })
  return segments
}

/**
 * Merge word-level timestamps into phrase segments: up to 8 words or
 * ~4 s each, breaking early on a pause. Exported for testing.
 * (Round 4: the plain version strips the word timestamps; use
 * `mergeWordsIntoSegmentsWithWords` when karaoke highlight is needed.)
 */
export function mergeWordsIntoSegments(words: WordTimestamp[]): CaptionSegment[] {
  return mergeWordsIntoSegmentsWithWords(words).map(({ words: _w, ...seg }) => seg)
}

/**
 * Same merge as `mergeWordsIntoSegments`, but each segment keeps its
 * words attached (round 4, item 36 — karaoke highlight). Word times
 * are absolute (same clock as the segment start/end).
 */
export function mergeWordsIntoSegmentsWithWords(words: WordTimestamp[]): CaptionSegment[] {
  const segments: CaptionSegment[] = []
  let current: { start: number; end: number; words: WordTimestamp[] } | null = null

  const flush = () => {
    if (!current) return
    segments.push({
      start: round2(current.start),
      end: round2(Math.max(current.end, current.start + 0.4)),
      text: current.words.map((w) => w.text.trim()).join(' '),
      words: current.words.map((w) => ({
        start: round2(w.start),
        end: round2(w.end),
        text: w.text.trim(),
      })),
    })
    current = null
  }

  for (const word of words) {
    const text = word.text.trim()
    if (!text) continue
    if (!current) {
      current = { start: word.start, end: word.end, words: [{ ...word, text }] }
      continue
    }
    const span = word.end - current.start
    const gap = word.start - current.end
    if (
      current.words.length >= MAX_WORDS_PER_SEGMENT ||
      span > MAX_SEGMENT_SECONDS ||
      gap > WORD_GAP_BREAK_SECONDS
    ) {
      flush()
      current = { start: word.start, end: word.end, words: [{ ...word, text }] }
    } else {
      current.words.push({ ...word, text })
      current.end = word.end
    }
  }
  flush()
  return segments
}

/** Load (and cache) the Whisper pipeline, reporting real download progress. */
function loadTranscriber(onProgress: (p: CaptionProgress) => void): Promise<TranscriberFn> {
  if (transcriberPromise) return transcriberPromise

  transcriberPromise = (async (): Promise<TranscriberFn> => {
    const { pipeline } = await import('@huggingface/transformers')

    // Aggregate per-file byte progress into one overall percent.
    const perFile = new Map<string, { loaded: number; total: number }>()
    const progressCallback = (info: ModelLoadProgressInfo) => {
      if (
        info.file &&
        typeof info.loaded === 'number' &&
        typeof info.total === 'number' &&
        info.total > 0
      ) {
        perFile.set(info.file, { loaded: info.loaded, total: info.total })
      }
      let loaded = 0
      let total = 0
      perFile.forEach((v) => {
        loaded += v.loaded
        total += v.total
      })
      const percent = total > 0 ? Math.min(100, Math.round((loaded / total) * 100)) : 0
      onProgress({
        phase: 'loading-model',
        percent,
        note: info.file ? `Downloading speech model (${info.file})…` : 'Loading speech model…',
      })
    }

    try {
      // Quantized (q8, ~40 MB) first: much smaller download and faster
      // WebAssembly inference than fp32 for the same tiny model.
      const transcriber = await pipeline('automatic-speech-recognition', MODEL_ID, {
        dtype: 'q8',
        progress_callback: progressCallback,
      })
      return transcriber as unknown as TranscriberFn
    } catch (err) {
      // Fall back to the library's default dtype (fp32) and surface the
      // original error if that fails too.
      onProgress({ phase: 'loading-model', percent: 0, note: 'Retrying model download…' })
      try {
        const transcriber = await pipeline('automatic-speech-recognition', MODEL_ID, {
          progress_callback: progressCallback,
        })
        return transcriber as unknown as TranscriberFn
      } catch {
        throw err
      }
    }
  })()

  transcriberPromise.catch(() => {
    transcriberPromise = null
  })
  return transcriberPromise
}

/** Decode any audio/video file to mono 16 kHz Float32Array via Web Audio. */
async function decodeFileToMono16k(file: File): Promise<Float32Array> {
  const arrayBuffer = await file.arrayBuffer()
  const AudioCtx =
    window.AudioContext ??
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
  if (!AudioCtx) {
    throw new Error('AudioContext is not available in this browser.')
  }
  const ctx = new AudioCtx()
  try {
    const decoded = await ctx.decodeAudioData(arrayBuffer)
    return downmixAndResample(decoded)
  } finally {
    void ctx.close()
  }
}

/**
 * Downmix to mono and linearly resample to 16 kHz in plain JS (no
 * OfflineAudioContext, so no browser sample-rate quirks).
 */
function downmixAndResample(decoded: AudioBuffer): Float32Array {
  const channels = decoded.numberOfChannels
  const length = decoded.length
  const mono = new Float32Array(length)
  for (let c = 0; c < channels; c++) {
    const data = decoded.getChannelData(c)
    for (let i = 0; i < length; i++) mono[i] += data[i]
  }
  if (channels > 1) {
    const inv = 1 / channels
    for (let i = 0; i < length; i++) mono[i] *= inv
  }

  const ratio = decoded.sampleRate / SAMPLE_RATE
  if (ratio === 1) return mono
  const outLength = Math.max(0, Math.floor(length / ratio))
  const out = new Float32Array(outLength)
  for (let i = 0; i < outLength; i++) {
    const pos = i * ratio
    const idx = Math.floor(pos)
    const frac = pos - idx
    const a = mono[idx]
    const b = idx + 1 < length ? mono[idx + 1] : a
    out[i] = a + (b - a) * frac
  }
  return out
}

function round2(n: number): number {
  return Math.round(n * 100) / 100
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

// ---------------------------------------------------------------------------
// Round 5, item 7 — word-level caption timing editor
// ---------------------------------------------------------------------------

/** Deep-copy caption segments (never mutates the caller's list). */
export function cloneCaptionSegments(segments: CaptionSegment[]): CaptionSegment[] {
  return JSON.parse(JSON.stringify(segments)) as CaptionSegment[]
}

/**
 * Nudge one word's start/end by `deltaSeconds` (clamped so the word
 * stays inside its segment and start < end). Returns new segments.
 */
export function nudgeCaptionWord(
  segments: CaptionSegment[],
  segIndex: number,
  wordIndex: number,
  deltaSeconds: number,
): CaptionSegment[] {
  const out = cloneCaptionSegments(segments)
  const seg = out[segIndex]
  const word = seg?.words?.[wordIndex]
  if (!seg || !word) return out
  const start = Math.max(seg.start, Math.min(seg.end - 0.05, word.start + deltaSeconds))
  const end = Math.max(start + 0.05, Math.min(seg.end, word.end + deltaSeconds))
  word.start = round2(start)
  word.end = round2(end)
  return out
}

/**
 * Split one word into two at `atSeconds` (must lie strictly inside
 * the word): the first half keeps the first half of the text, the
 * second half the rest. Returns new segments.
 */
export function splitCaptionWord(
  segments: CaptionSegment[],
  segIndex: number,
  wordIndex: number,
  atSeconds: number,
): CaptionSegment[] {
  const out = cloneCaptionSegments(segments)
  const seg = out[segIndex]
  const words = seg?.words
  const word = words?.[wordIndex]
  if (!seg || !words || !word) return out
  if (atSeconds <= word.start || atSeconds >= word.end) return out
  const text = word.text
  const mid = Math.max(1, Math.floor(text.length / 2))
  const first = { ...word, text: text.slice(0, mid), end: round2(atSeconds) }
  const second = { ...word, text: text.slice(mid), start: round2(atSeconds) }
  words.splice(wordIndex, 1, first, second)
  seg.text = words.map((w) => w.text).join(' ')
  return out
}

/**
 * Merge word `wordIndex` with the next word in the same segment
 * (joined text, spanning both times). Returns new segments.
 */
export function mergeCaptionWords(
  segments: CaptionSegment[],
  segIndex: number,
  wordIndex: number,
): CaptionSegment[] {
  const out = cloneCaptionSegments(segments)
  const seg = out[segIndex]
  const words = seg?.words
  if (!seg || !words || wordIndex < 0 || wordIndex >= words.length - 1) return out
  const a = words[wordIndex]
  const b = words[wordIndex + 1]
  words.splice(wordIndex, 2, {
    start: a.start,
    end: b.end,
    text: `${a.text} ${b.text}`.trim(),
  })
  seg.text = words.map((w) => w.text).join(' ')
  return out
}

// ---------------------------------------------------------------------------
// Round 5, item 52 — subtitle export (.srt / .vtt)
// ---------------------------------------------------------------------------

function srtTimestamp(seconds: number): string {
  const total = Math.max(0, seconds)
  const ms = Math.floor((total % 1) * 1000)
  const s = Math.floor(total) % 60
  const m = Math.floor(total / 60) % 60
  const h = Math.floor(total / 3600)
  const pad = (n: number, len = 2): string => String(n).padStart(len, '0')
  return `${pad(h)}:${pad(m)}:${pad(s)},${pad(ms, 3)}`
}

function vttTimestamp(seconds: number): string {
  return srtTimestamp(seconds).replace(',', '.')
}

/** Caption segments as an .srt file (empty string when no segments). */
export function captionsToSrt(segments: CaptionSegment[]): string {
  return segments
    .map((seg, i) => `${i + 1}\n${srtTimestamp(seg.start)} --> ${srtTimestamp(seg.end)}\n${seg.text}\n`)
    .join('\n')
}

/** Caption segments as a .vtt file (empty body when no segments). */
export function captionsToVtt(segments: CaptionSegment[]): string {
  const body = segments
    .map((seg) => `${vttTimestamp(seg.start)} --> ${vttTimestamp(seg.end)}\n${seg.text}\n`)
    .join('\n')
  return `WEBVTT\n\n${body}`
}
