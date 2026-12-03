/**
 * Studio Editor — real export.
 *
 * The edit is rendered in the browser: the composition is drawn
 * frame-by-frame to a canvas (video with rotate / flip / speed, effect
 * filters, fade in/out, text overlays, stickers, picture-in-picture)
 * and the canvas stream is mixed with the audio (video audio + music
 * tracks) and recorded with MediaRecorder into a real video file the
 * user downloads. No fake export, no fake progress.
 *
 * Container depends on the browser: MP4 where the browser supports it
 * (Safari), otherwise WebM (Chrome / Android). Export runs in real
 * time — a 30 s edit takes about 30 s — and the tab must stay visible
 * while it records (requestAnimationFrame stops in a hidden tab).
 */

import {
  effectCanvasFilter,
  outputSize,
  segmentTimelineLength,
  segmentTimelineStart,
  type EditorEdit,
  type VideoSegment,
} from './editor-model'

export interface EditorExportInputs {
  sourceFile: File
  edit: EditorEdit
  /** Long edge in px (720 or 1080). */
  quality: number
  /** music track id -> audio file (in-memory, from the editor). */
  musicFiles: Map<string, File>
  /** pip overlay id -> video file (in-memory, from the editor). */
  pipFiles: Map<string, File>
  onProgress: (elapsedSeconds: number, totalSeconds: number) => void
  isCancelled: () => boolean
}

export type EditorExportOutcome =
  | { ok: true; blob: Blob; mimeType: string; container: 'mp4' | 'webm'; seconds: number }
  | { ok: false; cancelled: true }
  | { ok: false; cancelled: false; error: string }

/**
 * Draw one video frame into a canvas with the segment's rotate / flip /
 * effect / fade applied, cover-fitting the output box. Shared by the
 * live preview and the export render, so what you see is what exports.
 */
export function drawVideoFrame(
  ctx: CanvasRenderingContext2D,
  video: HTMLVideoElement,
  seg: VideoSegment,
  posInSegSeconds: number,
  segLenSeconds: number,
  width: number,
  height: number,
): void {
  ctx.save()
  ctx.fillStyle = '#000'
  ctx.fillRect(0, 0, width, height)
  if (video.readyState >= 2 && video.videoWidth > 0) {
    const rot = seg.rotate
    const swap = rot === 90 || rot === 270
    const boxW = swap ? height : width
    const boxH = swap ? width : height
    ctx.translate(width / 2, height / 2)
    ctx.rotate((rot * Math.PI) / 180)
    ctx.scale(seg.flip ? -1 : 1, 1)
    const vw = video.videoWidth
    const vh = video.videoHeight
    const scale = Math.max(boxW / vw, boxH / vh)
    const dw = vw * scale
    const dh = vh * scale
    let alpha = 1
    const fadeSpan = 0.8
    if (seg.effect === 'fade-in' || seg.effect === 'fade-in-out') {
      alpha = Math.min(alpha, posInSegSeconds / fadeSpan)
    }
    if (seg.effect === 'fade-out' || seg.effect === 'fade-in-out') {
      alpha = Math.min(alpha, Math.max(0, (segLenSeconds - posInSegSeconds) / fadeSpan))
    }
    ctx.globalAlpha = Math.max(0, Math.min(1, alpha))
    ctx.filter = effectCanvasFilter(seg.effect)
    ctx.drawImage(video, -dw / 2, -dh / 2, dw, dh)
    ctx.filter = 'none'
    ctx.globalAlpha = 1
  }
  ctx.restore()
}

function pickMimeType(): { mimeType: string; container: 'mp4' | 'webm' } {
  const candidates: { mimeType: string; container: 'mp4' | 'webm' }[] = [
    { mimeType: 'video/mp4;codecs="avc1.42E01E,mp4a.40.2"', container: 'mp4' },
    { mimeType: 'video/mp4', container: 'mp4' },
    { mimeType: 'video/webm;codecs=vp9,opus', container: 'webm' },
    { mimeType: 'video/webm;codecs=vp8,opus', container: 'webm' },
    { mimeType: 'video/webm', container: 'webm' },
  ]
  for (const c of candidates) {
    try {
      if (typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(c.mimeType)) {
        return c
      }
    } catch {
      // Ignore and try the next one.
    }
  }
  return { mimeType: '', container: 'webm' }
}

function loadMedia(
  url: string,
  kind: 'video' | 'audio',
): Promise<HTMLVideoElement | HTMLAudioElement> {
  return new Promise((resolve, reject) => {
    const el =
      kind === 'video' ? document.createElement('video') : document.createElement('audio')
    el.preload = 'auto'
    el.src = url
    const onLoaded = () => {
      el.removeEventListener('loadedmetadata', onLoaded)
      el.removeEventListener('error', onError)
      resolve(el)
    }
    const onError = () => {
      el.removeEventListener('loadedmetadata', onLoaded)
      el.removeEventListener('error', onError)
      reject(new Error(kind === 'video' ? 'Could not load the source video.' : 'Could not load an audio file.'))
    }
    el.addEventListener('loadedmetadata', onLoaded)
    el.addEventListener('error', onError)
  })
}

export async function renderEditorExport(
  inputs: EditorExportInputs,
): Promise<EditorExportOutcome> {
  const { sourceFile, edit, quality, musicFiles, pipFiles, onProgress, isCancelled } = inputs
  const total = edit.segments.reduce((sum, s) => sum + segmentTimelineLength(s), 0)
  if (total <= 0) return { ok: false, cancelled: false, error: 'Nothing to export — the timeline is empty.' }
  if (typeof MediaRecorder === 'undefined') {
    return { ok: false, cancelled: false, error: 'This browser cannot record video (MediaRecorder is unavailable).' }
  }

  const sourceUrl = URL.createObjectURL(sourceFile)
  const ownedUrls: string[] = [sourceUrl]
  let audioCtx: AudioContext | null = null
  let raf = 0
  let recorder: MediaRecorder | null = null

  try {
    const video = (await loadMedia(sourceUrl, 'video')) as HTMLVideoElement
    video.playsInline = true
    const size = outputSize(edit.ratio, quality, video.videoWidth, video.videoHeight)
    const canvas = document.createElement('canvas')
    canvas.width = size.width
    canvas.height = size.height
    const ctx = canvas.getContext('2d')
    if (!ctx) return { ok: false, cancelled: false, error: 'This browser could not create the export canvas.' }

    // --- audio graph: video audio + music tracks -> recorder + speakers
    let streamDest: MediaStreamAudioDestinationNode | null = null
    let videoGain: GainNode | null = null
    const musicNodes: { el: HTMLAudioElement; gain: GainNode; trackId: string }[] = []
    try {
      audioCtx = new AudioContext()
      streamDest = audioCtx.createMediaStreamDestination()
      const videoSource = audioCtx.createMediaElementSource(video)
      videoGain = audioCtx.createGain()
      videoSource.connect(videoGain)
      videoGain.connect(streamDest)
      videoGain.connect(audioCtx.destination)
      for (const track of edit.music) {
        const file = musicFiles.get(track.id)
        if (!file) continue
        const url = URL.createObjectURL(file)
        ownedUrls.push(url)
        const el = (await loadMedia(url, 'audio')) as HTMLAudioElement
        const source = audioCtx.createMediaElementSource(el)
        const gain = audioCtx.createGain()
        gain.gain.value = track.volume
        source.connect(gain)
        gain.connect(streamDest)
        gain.connect(audioCtx.destination)
        musicNodes.push({ el, gain, trackId: track.id })
      }
      await audioCtx.resume()
    } catch {
      // Audio graph failed (e.g. no audio hardware) — fall back to
      // video-only export rather than failing the whole render.
      audioCtx = null
      streamDest = null
      videoGain = null
    }

    // --- picture-in-picture elements (muted; only the picture is used)
    const pipNodes: { el: HTMLVideoElement; overlayId: string }[] = []
    for (const pip of edit.pips) {
      const file = pipFiles.get(pip.id)
      if (!file) continue
      const url = URL.createObjectURL(file)
      ownedUrls.push(url)
      const el = (await loadMedia(url, 'video')) as HTMLVideoElement
      el.muted = true
      el.playsInline = true
      pipNodes.push({ el, overlayId: pip.id })
    }

    const { mimeType, container } = pickMimeType()
    const canvasStream = canvas.captureStream(30)
    const combined = new MediaStream([
      ...canvasStream.getVideoTracks(),
      ...(streamDest ? streamDest.stream.getAudioTracks() : []),
    ])
    recorder = mimeType
      ? new MediaRecorder(combined, { mimeType, videoBitsPerSecond: 8_000_000 })
      : new MediaRecorder(combined, { videoBitsPerSecond: 8_000_000 })
    const chunks: Blob[] = []
    const stopped = new Promise<void>((resolve) => {
      recorder?.addEventListener('stop', () => resolve())
    })
    recorder.addEventListener('dataavailable', (e) => {
      if (e.data.size > 0) chunks.push(e.data)
    })
    recorder.start(250)

    const startedAt = performance.now()
    const deadline = startedAt + (total + 60) * 1000
    let finished = false
    let activeSegmentIndex = -1

    const finish = (outcome: EditorExportOutcome): EditorExportOutcome => {
      finished = true
      return outcome
    }

    const outcome = await new Promise<EditorExportOutcome>((resolve) => {
      const draw = () => {
        if (finished) return
        if (isCancelled()) {
          void video.pause()
          resolve(finish({ ok: false, cancelled: true }))
          return
        }
        if (performance.now() > deadline) {
          void video.pause()
          resolve(finish({ ok: false, cancelled: false, error: 'Export timed out.' }))
          return
        }
        // Start the first segment.
        if (activeSegmentIndex < 0) {
          activeSegmentIndex = 0
          const first = edit.segments[0]
          video.playbackRate = first.speed
          if (videoGain) videoGain.gain.value = first.volume
          video.volume = 1
          if (Math.abs(video.currentTime - first.sourceStart) > 0.05) {
            video.currentTime = first.sourceStart
          }
          void video.play().catch(() => undefined)
        }
        let seg = edit.segments[activeSegmentIndex]
        let segStart = segmentTimelineStart(edit, activeSegmentIndex)
        let segLen = segmentTimelineLength(seg)
        const videoTime = video.currentTime
        // Timeline position is driven by the video itself, so the
        // render never drifts from the picture.
        let timelinePos = segStart + Math.max(0, videoTime - seg.sourceStart) / seg.speed
        // Segment finished: move to the next one (unless a seek is
        // still in flight — re-checking during a seek would skip
        // segments, so the seeking guard matters).
        if (!video.seeking && (videoTime >= seg.sourceEnd - 0.03 || timelinePos >= segStart + segLen)) {
          if (activeSegmentIndex + 1 < edit.segments.length) {
            activeSegmentIndex += 1
            const next = edit.segments[activeSegmentIndex]
            video.playbackRate = next.speed
            if (videoGain) videoGain.gain.value = next.volume
            video.currentTime = next.sourceStart
            timelinePos = segmentTimelineStart(edit, activeSegmentIndex)
            // Re-read the segment: the frame below and the end check
            // must use the NEW piece, not the one that just ended.
            seg = next
            segStart = timelinePos
            segLen = segmentTimelineLength(next)
          } else {
            timelinePos = total
          }
        }
        if (video.paused && timelinePos < total - 0.01) {
          void video.play().catch(() => undefined)
        }
        const posInSeg = Math.max(0, timelinePos - segStart)

        // --- draw the frame (same helper as the live preview)
        drawVideoFrame(ctx, video, seg, posInSeg, segLen, size.width, size.height)

        // --- text overlays
        for (const text of edit.texts) {
          if (timelinePos < text.start || timelinePos >= text.start + text.duration) continue
          const fontPx = Math.max(10, text.size * size.height)
          ctx.save()
          ctx.font = `${text.bold ? '700' : '400'} ${fontPx}px system-ui, sans-serif`
          ctx.textAlign = 'center'
          ctx.textBaseline = 'middle'
          ctx.lineWidth = Math.max(2, fontPx * 0.08)
          ctx.strokeStyle = 'rgba(0,0,0,0.75)'
          ctx.fillStyle = text.color
          const px = text.x * size.width
          const py = text.y * size.height
          ctx.strokeText(text.text, px, py)
          ctx.fillText(text.text, px, py)
          ctx.restore()
        }
        // --- stickers
        for (const sticker of edit.stickers) {
          if (timelinePos < sticker.start || timelinePos >= sticker.start + sticker.duration) continue
          const fontPx = Math.max(12, 0.14 * size.height * sticker.scale)
          ctx.save()
          ctx.font = `${fontPx}px system-ui, sans-serif`
          ctx.textAlign = 'center'
          ctx.textBaseline = 'middle'
          ctx.fillText(sticker.glyph, sticker.x * size.width, sticker.y * size.height)
          ctx.restore()
        }
        // --- picture-in-picture
        for (const pip of edit.pips) {
          if (timelinePos < pip.start || timelinePos >= pip.start + pip.duration) continue
          const node = pipNodes.find((n) => n.overlayId === pip.id)
          if (!node || node.el.readyState < 2) continue
          const el = node.el
          const want = timelinePos - pip.start
          if (el.paused) void el.play().catch(() => undefined)
          else if (Math.abs(el.currentTime - want) > 0.4) el.currentTime = want
          const pw = pip.w * size.width
          const ph = (pw * el.videoHeight) / Math.max(1, el.videoWidth)
          ctx.save()
          ctx.drawImage(el, pip.x * size.width, pip.y * size.height, pw, ph)
          ctx.restore()
        }
        // --- music sync
        for (const node of musicNodes) {
          const track = edit.music.find((m) => m.id === node.trackId)
          if (!track) continue
          const inside = timelinePos >= track.start && timelinePos < track.start + track.duration
          if (inside) {
            const want = track.sourceOffset + (timelinePos - track.start)
            if (node.el.paused) {
              node.el.currentTime = want
              void node.el.play().catch(() => undefined)
            } else if (Math.abs(node.el.currentTime - want) > 0.4) {
              node.el.currentTime = want
            }
          } else if (!node.el.paused) {
            node.el.pause()
          }
        }

        onProgress(Math.min(total, timelinePos), total)

        // --- end of timeline?
        const ended =
          timelinePos >= total - 0.02 ||
          (activeSegmentIndex === edit.segments.length - 1 &&
            video.currentTime >= (seg?.sourceEnd ?? 0) - 0.05)
        if (ended) {
          void video.pause()
          for (const node of musicNodes) node.el.pause()
          for (const node of pipNodes) node.el.pause()
          resolve(finish({ ok: true, blob: new Blob([], { type: mimeType }), mimeType, container, seconds: total }))
          return
        }
        raf = requestAnimationFrame(draw)
      }
      raf = requestAnimationFrame(draw)
    })

    // Stop the recorder and collect the file (unless cancelled).
    if (recorder.state !== 'inactive') {
      recorder.stop()
      await stopped
    }
    cancelAnimationFrame(raf)
    void video.pause()
    for (const node of musicNodes) node.el.pause()
    for (const node of pipNodes) node.el.pause()
    if (audioCtx) void audioCtx.close()

    if (!outcome.ok) return outcome
    const blob = new Blob(chunks, { type: mimeType || 'video/webm' })
    if (blob.size === 0) {
      return { ok: false, cancelled: false, error: 'Export finished but the recording was empty.' }
    }
    return { ok: true, blob, mimeType: blob.type, container, seconds: total }
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Export failed.'
    return { ok: false, cancelled: false, error: message }
  } finally {
    cancelAnimationFrame(raf)
    if (recorder && recorder.state !== 'inactive') {
      try {
        recorder.stop()
      } catch {
        // Already stopped.
      }
    }
    for (const url of ownedUrls) URL.revokeObjectURL(url)
    if (audioCtx) void audioCtx.close().catch(() => undefined)
  }
}
