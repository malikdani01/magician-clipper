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
  blendComposite,
  captureVideoFrame,
  filterCanvasFilter,
  isFrozenSegment,
  musicFadeFactor,
  outputSize,
  segmentPosFromSource,
  segmentSpeedAt,
  segmentTimelineLength,
  segmentTimelineStart,
  stickerVisualState,
  textVisualState,
  type EditorEdit,
  type FrameTransition,
  type VideoSegment,
} from './editor-model'

// Re-exported so the preview (Editor.tsx) can import the frame
// snapshot helper and its type from this module too.
export { captureVideoFrame }
export type { FrameTransition }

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

/** Deterministic 0..1 hash of an integer seed (no Math.random). */
function hash01(n: number): number {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453
  return x - Math.floor(x)
}

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v))
}

/**
 * Draw one video frame into a canvas with the segment's rotate / flip /
 * filter / effect / fade / motion / transition applied, cover-fitting
 * the output box. Shared by the live preview and the export render, so
 * what you see is what exports.
 *
 * Order: filter (seg.filter), fade alpha (seg.effect), motion
 * (seg.effect zoom-in/shake/glitch), then transition compositing.
 * With no transition argument (or type 'none') the output is identical
 * to the previous behaviour for a segment with filter 'none'.
 */
export function drawVideoFrame(
  ctx: CanvasRenderingContext2D,
  video: HTMLVideoElement,
  seg: VideoSegment,
  posInSegSeconds: number,
  segLenSeconds: number,
  width: number,
  height: number,
  transition?: FrameTransition,
): void {
  ctx.save()
  ctx.fillStyle = '#000'
  ctx.fillRect(0, 0, width, height)
  const trans: FrameTransition = transition ?? { type: 'none', progress: 0, prevFrame: null }
  const progress = clamp01(trans.progress)
  // Previous segment's last frame underneath, for dissolve / slide.
  if ((trans.type === 'dissolve' || trans.type === 'slide') && trans.prevFrame) {
    const pf = trans.prevFrame
    const pScale = Math.max(width / pf.width, height / pf.height)
    const pdw = pf.width * pScale
    const pdh = pf.height * pScale
    ctx.drawImage(pf, (width - pdw) / 2, (height - pdh) / 2, pdw, pdh)
  }
  if (video.readyState >= 2 && video.videoWidth > 0) {
    const rot = seg.rotate
    const swap = rot === 90 || rot === 270
    const boxW = swap ? height : width
    const boxH = swap ? width : height
    // Motion: shake offset (deterministic per frame time).
    let shakeX = 0
    let shakeY = 0
    if (seg.effect === 'shake') {
      const n = Math.floor(posInSegSeconds * 24)
      shakeX = (hash01(n) - 0.5) * 2 * 0.01 * width
      shakeY = (hash01(n + 7) - 0.5) * 2 * 0.01 * height
    }
    // Transition: slide-in from the right (only with a previous frame;
    // without one it falls back to a fade-in, handled via alpha below).
    let slideX = 0
    if (trans.type === 'slide' && trans.prevFrame) slideX = (1 - progress) * width
    ctx.translate(width / 2 + shakeX + slideX, height / 2 + shakeY)
    ctx.rotate((rot * Math.PI) / 180)
    ctx.scale(seg.flip ? -1 : 1, 1)
    const vw = video.videoWidth
    const vh = video.videoHeight
    // Motion: zoom-in extra scale; transition: zoom scale.
    const segLen = segLenSeconds > 0 ? segLenSeconds : 1
    let extraScale = 1
    if (seg.effect === 'zoom-in') {
      extraScale *= 1.12 - 0.12 * clamp01(posInSegSeconds / segLen)
    }
    if (trans.type === 'zoom') extraScale *= 1.15 - 0.15 * progress
    const scale = Math.max(boxW / vw, boxH / vh) * extraScale
    const dw = vw * scale
    const dh = vh * scale
    // Fade alpha from the temporal effect.
    let alpha = 1
    const fadeSpan = 0.8
    if (seg.effect === 'fade-in' || seg.effect === 'fade-in-out') {
      alpha = Math.min(alpha, posInSegSeconds / fadeSpan)
    }
    if (seg.effect === 'fade-out' || seg.effect === 'fade-in-out') {
      alpha = Math.min(alpha, Math.max(0, (segLenSeconds - posInSegSeconds) / fadeSpan))
    }
    // Transition alpha: fade is alpha 0->1 over black; dissolve/slide
    // with no snapshot fall back to a fade-in.
    if (trans.type === 'fade') alpha *= progress
    else if ((trans.type === 'dissolve' || trans.type === 'slide') && !trans.prevFrame) {
      alpha *= progress
    }
    ctx.globalAlpha = clamp01(alpha)
    ctx.filter = filterCanvasFilter(seg.filter ?? 'none')
    ctx.drawImage(video, -dw / 2, -dh / 2, dw, dh)
    ctx.filter = 'none'
    ctx.globalAlpha = 1
    // Motion: glitch — two thin horizontal slice strips, offset a few
    // px with 'screen' composite at low alpha, seeded per frame time.
    if (seg.effect === 'glitch') {
      const seed = Math.floor(posInSegSeconds * 12)
      for (let i = 0; i < 2; i += 1) {
        const stripH = dh * 0.04
        const sy = (hash01(seed * 2 + i) - 0.5) * dh * 0.6
        const dx = (hash01(seed * 2 + i + 100) - 0.5) * 24
        const srcY = Math.max(0, Math.min(vh - (stripH / dh) * vh, ((sy + dh / 2) / dh) * vh))
        const srcH = (stripH / dh) * vh
        if (srcH <= 0) continue
        ctx.save()
        ctx.globalCompositeOperation = 'screen'
        ctx.globalAlpha = 0.5
        ctx.drawImage(video, 0, srcY, vw, srcH, -dw / 2 + dx, sy - stripH / 2, dw, stripH)
        ctx.restore()
      }
    }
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
        let url: string | null = null
        if (track.kind === 'detached') {
          // Detached audio comes from the project video file itself.
          url = sourceUrl
        } else {
          // 'music' and 'voiceover' are backed by a File in musicFiles.
          const file = musicFiles.get(track.id)
          if (!file) continue
          url = URL.createObjectURL(file)
          ownedUrls.push(url)
        }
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
    /** Wall-clock entry time of the active frozen segment, if any. */
    let freezeEnteredAt: number | null = null
    /** Transition snapshot of the previous segment's last frame. */
    let transitionSnapshot: HTMLCanvasElement | null = null
    /** Segment index the snapshot belongs to (the incoming segment). */
    let transitionSnapshotForIndex = -1

    const finish = (outcome: EditorExportOutcome): EditorExportOutcome => {
      finished = true
      return outcome
    }

    /** Start (or restart) segment `index`: seek + play, or hold a freeze. */
    const enterSegment = (index: number): void => {
      activeSegmentIndex = index
      const s = edit.segments[index]
      if (videoGain) videoGain.gain.value = s.volume
      if (isFrozenSegment(s)) {
        freezeEnteredAt = performance.now()
        void video.pause()
        if (Math.abs(video.currentTime - s.sourceStart) > 0.05) {
          video.currentTime = s.sourceStart
        }
      } else {
        freezeEnteredAt = null
        video.playbackRate = segmentSpeedAt(s, 0)
        video.volume = 1
        if (Math.abs(video.currentTime - s.sourceStart) > 0.05) {
          video.currentTime = s.sourceStart
        }
        void video.play().catch(() => undefined)
      }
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
        const now = performance.now()
        // Start the first segment.
        if (activeSegmentIndex < 0) enterSegment(0)
        let seg = edit.segments[activeSegmentIndex]
        let segStart = segmentTimelineStart(edit, activeSegmentIndex)
        let segLen = segmentTimelineLength(seg)
        let timelinePos: number
        if (isFrozenSegment(seg)) {
          // Frozen: video stays paused at sourceStart; the playhead
          // advances by wall-clock time.
          if (freezeEnteredAt === null) {
            freezeEnteredAt = now
            void video.pause()
            if (Math.abs(video.currentTime - seg.sourceStart) > 0.05) {
              video.currentTime = seg.sourceStart
            }
          }
          const elapsed = (now - freezeEnteredAt) / 1000
          if (elapsed >= seg.freezeSeconds) {
            if (activeSegmentIndex + 1 < edit.segments.length) {
              transitionSnapshot = captureVideoFrame(video)
              transitionSnapshotForIndex = activeSegmentIndex + 1
              enterSegment(activeSegmentIndex + 1)
              seg = edit.segments[activeSegmentIndex]
              segStart = segmentTimelineStart(edit, activeSegmentIndex)
              segLen = segmentTimelineLength(seg)
              timelinePos = segStart
            } else {
              timelinePos = total
            }
          } else {
            timelinePos = segStart + elapsed
          }
        } else {
          const videoTime = video.currentTime
          // Timeline position is driven by the video itself, so the
          // render never drifts from the picture.
          timelinePos = segStart + segmentPosFromSource(seg, Math.max(0, videoTime - seg.sourceStart))
          // Segment finished: move to the next one (unless a seek is
          // still in flight — re-checking during a seek would skip
          // segments, so the seeking guard matters).
          if (!video.seeking && (videoTime >= seg.sourceEnd - 0.03 || timelinePos >= segStart + segLen)) {
            if (activeSegmentIndex + 1 < edit.segments.length) {
              // Capture the outgoing frame BEFORE seeking, for the
              // incoming segment's transition.
              transitionSnapshot = captureVideoFrame(video)
              transitionSnapshotForIndex = activeSegmentIndex + 1
              enterSegment(activeSegmentIndex + 1)
              // Re-read the segment: the frame below and the end check
              // must use the NEW piece, not the one that just ended.
              seg = edit.segments[activeSegmentIndex]
              segStart = segmentTimelineStart(edit, activeSegmentIndex)
              segLen = segmentTimelineLength(seg)
              timelinePos = segStart
            } else {
              timelinePos = total
            }
          }
        }
        if (video.paused && !isFrozenSegment(seg) && timelinePos < total - 0.01) {
          void video.play().catch(() => undefined)
        }
        const posInSeg = Math.max(0, timelinePos - segStart)

        // Playback rate follows the speed curve, per frame.
        if (!isFrozenSegment(seg)) {
          video.playbackRate = segmentSpeedAt(seg, posInSeg)
        }

        // Transition into this segment, during its opening window.
        const trans = seg.transition ?? { type: 'none', duration: 0.5 }
        let frameTransition: FrameTransition | undefined
        if (activeSegmentIndex > 0 && trans.type !== 'none' && posInSeg < trans.duration) {
          frameTransition = {
            type: trans.type,
            progress: clamp01(posInSeg / trans.duration),
            prevFrame: transitionSnapshotForIndex === activeSegmentIndex ? transitionSnapshot : null,
          }
        }

        // --- draw the frame (same helper as the live preview)
        drawVideoFrame(ctx, video, seg, posInSeg, segLen, size.width, size.height, frameTransition)

        // --- text overlays
        for (const text of edit.texts) {
          if (timelinePos < text.start || timelinePos >= text.start + text.duration) continue
          const vs = textVisualState(text, timelinePos - text.start)
          if (vs.alpha <= 0 || vs.text.length === 0) continue
          const fontPx = Math.max(10, text.size * size.height) * vs.scale
          ctx.save()
          ctx.globalAlpha = vs.alpha
          ctx.globalCompositeOperation = blendComposite(text.blend ?? 'normal')
          ctx.font = `${text.bold ? '700' : '400'} ${fontPx}px system-ui, sans-serif`
          ctx.textAlign = 'center'
          ctx.textBaseline = 'middle'
          ctx.lineWidth = Math.max(2, fontPx * 0.08)
          const px = vs.x * size.width
          const py = vs.y * size.height
          if (text.style === 'bar' || text.style === 'highlight') {
            const textW = ctx.measureText(vs.text).width
            const padX = fontPx * 0.3
            const padY = fontPx * 0.25
            const bx = px - textW / 2 - padX
            const by = py - fontPx / 2 - padY
            const bw = textW + padX * 2
            const bh = fontPx + padY * 2
            ctx.fillStyle = text.style === 'bar' ? 'rgba(0,0,0,0.55)' : '#facc15'
            const roundRect = (
              ctx as unknown as {
                roundRect?: (x: number, y: number, w: number, h: number, r: number) => void
              }
            ).roundRect
            if (roundRect) {
              ctx.beginPath()
              roundRect.call(ctx, bx, by, bw, bh, fontPx * 0.25)
              ctx.fill()
            } else {
              ctx.fillRect(bx, by, bw, bh)
            }
          }
          if (text.style === 'outline') {
            ctx.strokeStyle = text.color
            ctx.strokeText(vs.text, px, py)
          } else {
            ctx.strokeStyle = 'rgba(0,0,0,0.75)'
            ctx.fillStyle = text.color
            ctx.strokeText(vs.text, px, py)
            ctx.fillText(vs.text, px, py)
          }
          ctx.restore()
        }
        // --- stickers
        for (const sticker of edit.stickers) {
          if (timelinePos < sticker.start || timelinePos >= sticker.start + sticker.duration) continue
          const vs = stickerVisualState(sticker, timelinePos - sticker.start)
          if (vs.opacity <= 0) continue
          const fontPx = Math.max(12, 0.14 * size.height * vs.scale)
          ctx.save()
          ctx.globalAlpha = vs.opacity
          ctx.globalCompositeOperation = blendComposite(sticker.blend ?? 'normal')
          ctx.font = `${fontPx}px system-ui, sans-serif`
          ctx.textAlign = 'center'
          ctx.textBaseline = 'middle'
          ctx.fillText(sticker.glyph, vs.x * size.width, vs.y * size.height)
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
          ctx.globalAlpha = pip.opacity ?? 1
          ctx.globalCompositeOperation = blendComposite(pip.blend ?? 'normal')
          ctx.drawImage(el, pip.x * size.width, pip.y * size.height, pw, ph)
          ctx.restore()
        }
        // --- music sync (gain updated EVERY frame for fades)
        for (const node of musicNodes) {
          const track = edit.music.find((m) => m.id === node.trackId)
          if (!track) continue
          node.gain.gain.value = track.volume * musicFadeFactor(track, timelinePos - track.start)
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

        // --- end of timeline? Timeline-based, so frozen segments end
        // correctly; the video-clock fallback only applies to the last
        // non-frozen segment if its clock stops just short of the end.
        const ended =
          timelinePos >= total - 0.02 ||
          (activeSegmentIndex === edit.segments.length - 1 &&
            !isFrozenSegment(seg) &&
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
