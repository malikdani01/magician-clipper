/**
 * Studio Editor — beat detection, silence detection, scene detection
 * (round 4, §2 + items 7, 18, 65, 47).
 *
 * Audio analysis decodes with Web Audio (AudioContext.decodeAudioData)
 * and works on the decoded buffer — never on fake data: `detectBeats`
 * returns `beats: []` + `confidence: 0` when nothing is found, and
 * `findSilences` returns `[]` when there is no silence.
 *
 * NOTE on the shared decode path (contract §2): editor-captions.ts
 * keeps its own 16 kHz decode (that file is owned by round 3 and was
 * not in this round's file list), so the decode here is the single
 * decode path for THIS module — beats, silences, normalisation and
 * scene sampling all go through `decodeFileToAudioBuffer` below, and
 * no second copy exists in this file.
 */

export interface BeatResult {
  bpm: number
  beats: number[]
  /** 0..1: fraction of the expected beat grid that has a real onset nearby. */
  confidence: number
}

export interface SilenceRegion {
  start: number
  end: number
}

export interface SceneCutResult {
  /** Cut times in seconds from the file start. */
  cuts: number[]
  duration: number
}

/** Decode any audio/video file to an AudioBuffer via Web Audio. */
export async function decodeFileToAudioBuffer(file: File): Promise<AudioBuffer> {
  const arrayBuffer = await file.arrayBuffer()
  const AudioCtx =
    window.AudioContext ??
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
  if (!AudioCtx) {
    throw new Error('AudioContext is not available in this browser.')
  }
  const ctx = new AudioCtx()
  try {
    return await ctx.decodeAudioData(arrayBuffer)
  } finally {
    void ctx.close()
  }
}

/** Decode a file and downmix to mono at its native sample rate. */
export async function decodeFileToMono(file: File): Promise<{ samples: Float32Array; sampleRate: number }> {
  const decoded = await decodeFileToAudioBuffer(file)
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
  return { samples: mono, sampleRate: decoded.sampleRate }
}

/**
 * Peak absolute sample across channels; returns 1 when silent (so a
 * `1 / peak` normalisation factor is a no-op on silence, never infinite).
 */
export function normalizeGainPeak(buffer: AudioBuffer): number {
  let peak = 0
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const data = buffer.getChannelData(c)
    for (let i = 0; i < data.length; i++) {
      const v = Math.abs(data[i])
      if (v > peak) peak = v
    }
  }
  return peak > 0 ? peak : 1
}

/** Normalisation gain for a buffer: 1/peak, clamped to a max boost of 6 dB (factor <= 2). */
export function normalizeGainFactor(buffer: AudioBuffer): number {
  return Math.min(2, 1 / normalizeGainPeak(buffer))
}

/** Onset envelope: positive energy difference between ~10 ms windows. */
function onsetEnvelope(samples: Float32Array, sampleRate: number): { envelope: Float32Array; windowSeconds: number } {
  const windowSize = Math.max(1, Math.round(sampleRate * 0.01))
  const count = Math.floor(samples.length / windowSize)
  const envelope = new Float32Array(Math.max(0, count))
  let prevEnergy = 0
  for (let i = 0; i < count; i++) {
    let energy = 0
    const off = i * windowSize
    for (let j = 0; j < windowSize; j++) {
      const v = samples[off + j]
      energy += v * v
    }
    energy /= windowSize
    envelope[i] = Math.max(0, energy - prevEnergy)
    prevEnergy = energy
  }
  return { envelope, windowSeconds: windowSize / sampleRate }
}

/** Adaptive onset picking: local maxima above mean + 0.5 * std, min 0.25 s apart. */
function pickOnsets(envelope: Float32Array, windowSeconds: number): number[] {
  if (envelope.length === 0) return []
  let mean = 0
  for (let i = 0; i < envelope.length; i++) mean += envelope[i]
  mean /= envelope.length
  let variance = 0
  for (let i = 0; i < envelope.length; i++) {
    const d = envelope[i] - mean
    variance += d * d
  }
  const std = Math.sqrt(variance / envelope.length)
  const threshold = mean + 0.5 * std
  if (threshold <= 0) return []
  const minGapWindows = Math.max(1, Math.round(0.25 / windowSeconds))
  const onsets: number[] = []
  let lastPicked = -minGapWindows
  for (let i = 1; i < envelope.length - 1; i++) {
    if (
      envelope[i] > threshold &&
      envelope[i] >= envelope[i - 1] &&
      envelope[i] >= envelope[i + 1] &&
      i - lastPicked >= minGapWindows
    ) {
      onsets.push(i * windowSeconds)
      lastPicked = i
    }
  }
  return onsets
}

/**
 * Detect beats in an audio/video file. Decodes, builds an onset
 * envelope (~10 ms windows), picks peaks with an adaptive threshold,
 * estimates BPM from inter-onset intervals (60–180), and returns beat
 * times in seconds from the file start. Only grid points with a real
 * onset within 0.1 s are returned — never invented beats.
 * Throws a plain Error on unreadable files.
 */
export async function detectBeats(file: File): Promise<BeatResult> {
  let mono: { samples: Float32Array; sampleRate: number }
  try {
    mono = await decodeFileToMono(file)
  } catch {
    throw new Error('Could not read audio from this file.')
  }
  const duration = mono.samples.length / mono.sampleRate
  if (duration <= 0 || mono.samples.length === 0) {
    return { bpm: 0, beats: [], confidence: 0 }
  }
  const { envelope, windowSeconds } = onsetEnvelope(mono.samples, mono.sampleRate)
  const onsets = pickOnsets(envelope, windowSeconds)
  if (onsets.length < 4) {
    return { bpm: 0, beats: [], confidence: 0 }
  }
  // BPM histogram over inter-onset intervals in [1/3, 1] s (60–180 BPM).
  const bins = new Map<number, number>()
  for (let i = 1; i < onsets.length; i++) {
    const interval = onsets[i] - onsets[i - 1]
    if (interval < 1 / 3 || interval > 1) continue
    const bpm = Math.round(60 / interval / 2) * 2
    bins.set(bpm, (bins.get(bpm) ?? 0) + 1)
  }
  if (bins.size === 0) {
    return { bpm: 0, beats: [], confidence: 0 }
  }
  let bestBpm = 0
  let bestCount = 0
  bins.forEach((count, bpm) => {
    if (count > bestCount) {
      bestCount = count
      bestBpm = bpm
    }
  })
  const period = 60 / bestBpm
  // Beat grid from the first onset; keep only points with a real onset nearby.
  const beats: number[] = []
  let expected = 0
  for (let t = onsets[0]; t <= duration; t += period) {
    let nearest: number | null = null
    let nearestDist = 0.1
    for (const o of onsets) {
      const d = Math.abs(o - t)
      if (d < nearestDist) {
        nearestDist = d
        nearest = o
      }
    }
    if (nearest !== null) beats.push(Math.round(nearest * 100) / 100)
    expected += 1
  }
  const confidence = expected > 0 ? Math.min(1, beats.length / expected) : 0
  if (beats.length < 2) {
    return { bpm: 0, beats: [], confidence: 0 }
  }
  return { bpm: bestBpm, beats, confidence: Math.round(confidence * 100) / 100 }
}

/**
 * Find silent regions: RMS per ~50 ms window below -45 dBFS, lasting
 * at least `minDurationSeconds` (default 0.5 s), merged when closer
 * than 0.2 s. `[]` when none.
 */
export async function findSilences(
  file: File,
  minDurationSeconds = 0.5,
): Promise<SilenceRegion[]> {
  let mono: { samples: Float32Array; sampleRate: number }
  try {
    mono = await decodeFileToMono(file)
  } catch {
    throw new Error('Could not read audio from this file.')
  }
  const { samples, sampleRate } = mono
  const windowSize = Math.max(1, Math.round(sampleRate * 0.05))
  const threshold = Math.pow(10, -45 / 20) // -45 dBFS amplitude
  const regions: SilenceRegion[] = []
  let start: number | null = null
  const windowCount = Math.floor(samples.length / windowSize)
  for (let i = 0; i < windowCount; i++) {
    let sum = 0
    const off = i * windowSize
    for (let j = 0; j < windowSize; j++) {
      const v = samples[off + j]
      sum += v * v
    }
    const rms = Math.sqrt(sum / windowSize)
    const silent = rms < threshold
    const t = i * (windowSize / sampleRate)
    if (silent && start === null) start = t
    if (!silent && start !== null) {
      const end = t
      if (end - start >= minDurationSeconds) {
        regions.push({ start: Math.round(start * 100) / 100, end: Math.round(end * 100) / 100 })
      }
      start = null
    }
  }
  if (start !== null) {
    const end = samples.length / sampleRate
    if (end - start >= minDurationSeconds) {
      regions.push({ start: Math.round(start * 100) / 100, end: Math.round(end * 100) / 100 })
    }
  }
  // Merge regions closer than 0.2 s.
  const merged: SilenceRegion[] = []
  for (const r of regions) {
    const last = merged[merged.length - 1]
    if (last && r.start - last.end < 0.2) {
      last.end = r.end
    } else {
      merged.push({ ...r })
    }
  }
  return merged
}

/** Snap a time to the nearest beat (round 4, item 47); unchanged when no beats. */
export function snapToNearestBeat(time: number, beats: number[]): number {
  if (!beats || beats.length === 0) return time
  let best = beats[0]
  let bestDist = Math.abs(beats[0] - time)
  for (const b of beats) {
    const d = Math.abs(b - time)
    if (d < bestDist) {
      bestDist = d
      best = b
    }
  }
  return best
}

/**
 * Silence highlight for the timeline (round 5, item 39): the same
 * `findSilences` detection, returned as display ranges with a label.
 * `[]` when there is no silence — never invented ranges.
 */
export async function silenceHighlights(
  file: File,
  minDurationSeconds = 0.5,
): Promise<{ start: number; end: number; label: string }[]> {
  const regions = await findSilences(file, minDurationSeconds)
  return regions.map((r) => ({
    start: r.start,
    end: r.end,
    label: `Silence ${(r.end - r.start).toFixed(1)}s`,
  }))
}
// ---------------------------------------------------------------------------
// Scene detection (round 4, item 18): histogram difference between
// frames sampled at ~4 fps. A cut is a luminance-histogram jump above
// `threshold` (0..1, default 0.45) with at least `minGapSeconds`
// since the previous cut. Purely threshold-based — the caller shows
// the cuts for review, never auto-applies them silently.
// ---------------------------------------------------------------------------

function loadVideoForAnalysis(file: File): Promise<HTMLVideoElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file)
    const video = document.createElement('video')
    video.preload = 'auto'
    video.muted = true
    video.playsInline = true
    const onLoaded = () => {
      video.removeEventListener('loadedmetadata', onLoaded)
      video.removeEventListener('error', onError)
      resolve(video)
    }
    const onError = () => {
      video.removeEventListener('loadedmetadata', onLoaded)
      video.removeEventListener('error', onError)
      URL.revokeObjectURL(url)
      reject(new Error('Could not load this video for scene detection.'))
    }
    video.addEventListener('loadedmetadata', onLoaded)
    video.addEventListener('error', onError)
    video.src = url
  })
}

function seekVideo(video: HTMLVideoElement, t: number): Promise<void> {
  return new Promise((resolve) => {
    let done = false
    const finish = () => {
      if (done) return
      done = true
      video.removeEventListener('seeked', finish)
      resolve()
    }
    video.addEventListener('seeked', finish)
    video.currentTime = Math.min(t, Math.max(0, (video.duration || 1) - 0.05))
    // A seek that never settles must not hang the analysis.
    setTimeout(finish, 2000)
  })
}

function luminanceHistogram(canvas: HTMLCanvasElement, ctx: CanvasRenderingContext2D): Float32Array {
  const w = canvas.width
  const h = canvas.height
  const image = ctx.getImageData(0, 0, w, h)
  const data = image.data
  const hist = new Float32Array(16)
  const total = data.length / 4
  for (let i = 0; i < data.length; i += 4) {
    const lum = 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]
    hist[Math.min(15, Math.floor(lum / 16))] += 1
  }
  for (let i = 0; i < 16; i++) hist[i] /= total
  return hist
}

function histogramDiff(a: Float32Array, b: Float32Array): number {
  let sum = 0
  for (let i = 0; i < 16; i++) sum += Math.abs(a[i] - b[i])
  return sum / 2
}

export async function detectSceneCuts(
  file: File,
  options?: { threshold?: number; minGapSeconds?: number; sampleFps?: number },
): Promise<SceneCutResult> {
  const threshold = options?.threshold ?? 0.45
  const minGap = options?.minGapSeconds ?? 0.5
  const sampleFps = options?.sampleFps ?? 4
  const video = await loadVideoForAnalysis(file)
  const duration = video.duration
  if (!Number.isFinite(duration) || duration <= 0) {
    return { cuts: [], duration: 0 }
  }
  const canvas = document.createElement('canvas')
  canvas.width = 96
  canvas.height = 54
  const ctx = canvas.getContext('2d')
  if (!ctx) return { cuts: [], duration }
  const step = 1 / sampleFps
  const cuts: number[] = []
  let prevHist: Float32Array | null = null
  let lastCut = -minGap
  for (let t = 0; t < duration; t += step) {
    await seekVideo(video, t)
    if (video.readyState < 2 || video.videoWidth < 1) continue
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height)
    const hist = luminanceHistogram(canvas, ctx)
    if (prevHist) {
      const diff = histogramDiff(prevHist, hist)
      if (diff > threshold && t - lastCut >= minGap) {
        cuts.push(Math.round(t * 100) / 100)
        lastCut = t
      }
    }
    prevHist = hist
  }
  return { cuts, duration }
}
