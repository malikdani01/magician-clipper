/**
 * Studio Editor — motion tracking (round 5, item 1).
 *
 * Limited browser form, stated honestly: template matching (sum of
 * absolute differences) on a downscaled proxy (160 px wide), sampled
 * at ~4 fps, pre-computed ONCE and stored as position keyframes on the
 * overlay. It tracks a small patch around the point the user picks;
 * it WILL drift on fast motion, occlusions and scale changes — the
 * result carries a `quality` + `trackingNote` so the UI can say so
 * ("proxy tracking, may drift on fast motion").
 *
 * Nothing here runs during export: the export/preview apply the stored
 * keyframes through the shared overlay-keyframe path.
 */

import type { VideoSegment } from './editor-model'
import { segmentSourceAt, segmentTimelineLength } from './editor-model'

export interface TrackingKeyframe {
  /** Timeline seconds inside the segment. */
  t: number
  /** 0..1 of the frame width/height. */
  x: number
  y: number
}

export interface TrackingResult {
  keyframes: TrackingKeyframe[]
  /** 'good' | 'drift-risk' | 'lost' */
  quality: 'good' | 'drift-risk' | 'lost'
  /** Human-readable note for the UI (includes the honest limitation). */
  trackingNote: string
  sampledFps: number
}

export interface TrackingOptions {
  /** Frames per second to sample (default 4). */
  sampleFps?: number
  /** Proxy width in px (default 160). */
  proxyWidth?: number
  /** Template patch size in px at proxy scale (default 16). */
  templateSize?: number
}

export const TRACKING_HONEST_NOTE =
  'Proxy tracking — template matching on a downscaled frame. May drift on fast motion, occlusions or scale changes.'

function loadVideoElement(file: File): Promise<HTMLVideoElement> {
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
      reject(new Error('Could not load this video for motion tracking.'))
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
    setTimeout(finish, 2000)
  })
}

interface GrayProxy {
  data: Uint8Array
  w: number
  h: number
}

function toGrayProxy(
  canvas: HTMLCanvasElement,
  ctx: CanvasRenderingContext2D,
): GrayProxy {
  const image = ctx.getImageData(0, 0, canvas.width, canvas.height)
  const px = image.data
  const gray = new Uint8Array(canvas.width * canvas.height)
  for (let i = 0, j = 0; i < px.length; i += 4, j++) {
    gray[j] = Math.round(0.2126 * px[i] + 0.7152 * px[i + 1] + 0.0722 * px[i + 2])
  }
  return { data: gray, w: canvas.width, h: canvas.height }
}

/** Mean absolute difference between a template patch and a frame patch. */
function patchSad(
  frame: GrayProxy,
  template: Uint8Array,
  tplSize: number,
  ox: number,
  oy: number,
): number {
  let sum = 0
  for (let y = 0; y < tplSize; y++) {
    const fy = oy + y
    const ty = y * tplSize
    const fRow = fy * frame.w + ox
    for (let x = 0; x < tplSize; x++) {
      sum += Math.abs(frame.data[fRow + x] - template[ty + x])
    }
  }
  return sum / (tplSize * tplSize)
}

/**
 * Track a point through one segment. `startX`/`startY` are 0..1 of the
 * frame at the segment's start. Returns position keyframes (timeline
 * seconds inside the segment) plus a quality verdict. Throws a plain
 * Error when the video cannot be loaded.
 */
export async function trackPointInVideo(
  file: File,
  seg: VideoSegment,
  startX: number,
  startY: number,
  options?: TrackingOptions,
): Promise<TrackingResult> {
  const sampleFps = options?.sampleFps ?? 4
  const proxyWidth = options?.proxyWidth ?? 160
  const tplSize = options?.templateSize ?? 16
  const segLen = segmentTimelineLength(seg)
  if (segLen <= 0) {
    return {
      keyframes: [],
      quality: 'lost',
      trackingNote: 'Segment is too short to track.',
      sampledFps: sampleFps,
    }
  }
  const video = await loadVideoElement(file)
  const duration = video.duration
  if (!Number.isFinite(duration) || duration <= 0) {
    throw new Error('Could not read this video.')
  }
  const proxyH = Math.max(2, Math.round(proxyWidth * (video.videoHeight / Math.max(1, video.videoWidth))))
  const canvas = document.createElement('canvas')
  canvas.width = proxyWidth
  canvas.height = proxyH
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Could not create the tracking canvas.')
  const step = 1 / Math.max(1, sampleFps)
  const times: number[] = []
  for (let pos = 0; pos <= segLen + 0.001; pos += step) times.push(pos)
  if (times[times.length - 1] < segLen - 0.01) times.push(segLen)

  let template: Uint8Array | null = null
  let px = Math.round(startX * proxyWidth)
  let py = Math.round(startY * proxyH)
  const keyframes: TrackingKeyframe[] = []
  const sads: number[] = []
  const searchRadius = 24
  const searchStep = 2
  for (const pos of times) {
    const sourceTime = segmentSourceAt(seg, pos)
    await seekVideo(video, sourceTime)
    if (video.readyState < 2 || video.videoWidth < 1) continue
    ctx.drawImage(video, 0, 0, proxyWidth, proxyH)
    const frame = toGrayProxy(canvas, ctx)
    const half = Math.floor(tplSize / 2)
    if (!template) {
      // First frame: the template is the patch around the picked point.
      const ox = Math.max(0, Math.min(proxyWidth - tplSize, px - half))
      const oy = Math.max(0, Math.min(proxyH - tplSize, py - half))
      template = new Uint8Array(tplSize * tplSize)
      for (let y = 0; y < tplSize; y++) {
        for (let x = 0; x < tplSize; x++) {
          template[y * tplSize + x] = frame.data[(oy + y) * frame.w + ox + x]
        }
      }
      px = ox + half
      py = oy + half
      keyframes.push({ t: Math.round(pos * 100) / 100, x: px / proxyWidth, y: py / proxyH })
      continue
    }
    // Search around the last position for the best-matching patch.
    let bestSad = Infinity
    let bestX = px
    let bestY = py
    for (let dy = -searchRadius; dy <= searchRadius; dy += searchStep) {
      for (let dx = -searchRadius; dx <= searchRadius; dx += searchStep) {
        const ox = px + dx - half
        const oy = py + dy - half
        if (ox < 0 || oy < 0 || ox + tplSize > proxyWidth || oy + tplSize > proxyH) continue
        const sad = patchSad(frame, template, tplSize, ox, oy)
        if (sad < bestSad) {
          bestSad = sad
          bestX = ox + half
          bestY = oy + half
        }
      }
    }
    sads.push(bestSad)
    px = bestX
    py = bestY
    keyframes.push({ t: Math.round(pos * 100) / 100, x: px / proxyWidth, y: py / proxyH })
  }
  if (keyframes.length < 2) {
    return {
      keyframes,
      quality: 'lost',
      trackingNote: 'Tracking lost the point — too few frames could be sampled.',
      sampledFps: sampleFps,
    }
  }
  const meanSad = sads.length > 0 ? sads.reduce((s, v) => s + v, 0) / sads.length : 0
  const maxSad = sads.length > 0 ? Math.max(...sads) : 0
  // SAD is mean grey-level difference 0..255. Below ~12 the patch
  // matches well; above ~30 it is mostly guessing.
  const quality: TrackingResult['quality'] =
    meanSad < 12 && maxSad < 30 ? 'good' : meanSad < 30 ? 'drift-risk' : 'lost'
  const trackingNote =
    quality === 'good'
      ? `Tracked ${keyframes.length} positions. ${TRACKING_HONEST_NOTE}`
      : quality === 'drift-risk'
        ? `Tracking may have drifted (mean patch error ${Math.round(meanSad)}). ${TRACKING_HONEST_NOTE}`
        : `Tracking lost the point (mean patch error ${Math.round(meanSad)}). ${TRACKING_HONEST_NOTE}`
  return { keyframes, quality, trackingNote, sampledFps: sampleFps }
}

/** Interpolated tracked position at timeline seconds inside the segment. */
export function trackingPositionAt(
  keyframes: TrackingKeyframe[],
  t: number,
): { x: number; y: number } | null {
  if (keyframes.length === 0) return null
  const sorted = [...keyframes].sort((a, b) => a.t - b.t)
  if (t <= sorted[0].t) return { x: sorted[0].x, y: sorted[0].y }
  const last = sorted[sorted.length - 1]
  if (t >= last.t) return { x: last.x, y: last.y }
  for (let i = 0; i < sorted.length - 1; i++) {
    const a = sorted[i]
    const b = sorted[i + 1]
    if (t <= b.t) {
      const f = b.t <= a.t ? 1 : (t - a.t) / (b.t - a.t)
      return { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f }
    }
  }
  return { x: last.x, y: last.y }
}

/**
 * Convert tracking keyframes (timeline seconds in the segment) into
 * overlay keyframes (t 0..1 of the overlay's duration) so the tracked
 * motion can be stored on a text/sticker overlay directly.
 */
export function trackingToOverlayKeyframes(
  tracking: TrackingKeyframe[],
  overlayDuration: number,
  overlayStartInSegment = 0,
): { t: number; x: number; y: number; scale: number; opacity: number }[] {
  const dur = Math.max(0.1, overlayDuration)
  return tracking
    .filter((k) => k.t >= overlayStartInSegment)
    .map((k) => ({
      t: Math.max(0, Math.min(1, (k.t - overlayStartInSegment) / dur)),
      x: k.x,
      y: k.y,
      scale: 1,
      opacity: 1,
    }))
}
