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
  EXPORT_BITRATES,
  applyChromaKey,
  blendComposite,
  camAngleAt,
  captureVideoFrame,
  composedCanvasFilter,
  crossfadeFactor,
  duckFactorAt,
  filterCanvasFilter,
  flattenEdit,
  interpolateKeyframes,
  isFrozenSegment,
  musicVolumeAt,
  outputSize,
  pipVisualState,
  safeAreaFor,
  segmentAt,
  segmentPosFromSource,
  segmentSourceAt,
  segmentSpeedAt,
  segmentTimelineLength,
  segmentTimelineStart,
  segmentVisualState,
  sfxPlaybackRate,
  stickerVisualState,
  textFontFamily,
  textVisualState,
  voiceEffectRate,
  type AdjustmentLayer,
  type CanvasBackground,
  type EditorEdit,
  type ExportFps,
  type ExportQuality,
  type FrameTransition,
  type MaskId,
  type PipOverlay,
  type SafeAreaPlatform,
  type ShapeOverlay,
  type StickerOverlay,
  type TextOverlay,
  type VideoSegment,
} from './editor-model'
import { decodeFileToAudioBuffer, normalizeGainFactor } from './editor-beats'
import { isSegmenterLoaded, loadSegmenter, segmentPersonFrame } from './editor-segmentation'
import { applyAdvancedMask } from './editor-masks'
import { applyColourGrade, type ColourGradeResult } from './editor-luts'
import { gradeIsIdentity } from './editor-curves'
import {
  createMasteringChain,
  estimateMixLoudness,
  masteringGainDb,
  measureFileLoudness,
  type LoudnessMeasurement,
  type MasteringChain,
} from './editor-mastering'
import { encodeGif } from './editor-gif'

// Re-exported so the preview (Editor.tsx) can import the frame
// snapshot helper and its type from this module too.
export { captureVideoFrame }
export type { FrameTransition }

export interface EditorExportInputs {
  sourceFile: File
  edit: EditorEdit
  /**
   * Long edge in px (720 or 1080) — LEGACY numeric form. When a number
   * is passed it is the resolution; prefer `resolution` + the string
   * `quality` below. Kept so the current Editor.tsx keeps compiling
   * until the UI agent switches to the new fields.
   */
  quality: number | ExportQuality
  /** Long edge in px (360/480/720/1080); overrides a numeric `quality`. */
  resolution?: number
  /** Export frame rate, 24 or 30 (default 30). */
  fps?: ExportFps
  /** Record only the audio stream (default false). */
  audioOnly?: boolean
  /** Record video with no audio at all (default false). */
  withoutAudio?: boolean
  /** Canvas background image (used when edit.canvasBg.mode === 'image'). */
  bgImageFile?: File | null
  /**
   * Stabilization data per segment id (from computeStabilization).
   * Only applied for segments with `stabilize: true`; a segment with
   * no entry renders unstabilized (never faked).
   */
  stabilization?: Map<string, { dx: number[]; dy: number[]; times: number[] }>
  /** music track id -> audio file (in-memory, from the editor). */
  musicFiles: Map<string, File>
  /** pip overlay id -> video file (in-memory, from the editor). */
  pipFiles: Map<string, File>
  /** Second overlay track: pips2 overlay id -> video file. */
  pip2Files?: Map<string, File>
  /** Segment bgImageId -> image file (round 5, item 8). */
  bgImageFiles?: Map<string, File>
  /** Multi-cam angle B file id -> video file (round 5, item 12). */
  camFiles?: Map<string, File>
  onProgress: (elapsedSeconds: number, totalSeconds: number) => void
  isCancelled: () => boolean
}

export type EditorExportOutcome =
  | { ok: true; blob: Blob; mimeType: string; container: 'mp4' | 'webm'; seconds: number; grade?: ColourGradeResult | null; flattenedNested?: boolean }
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

/** Deterministic monochrome noise tile (128×128), built once, for film grain. */
let noiseCanvas: HTMLCanvasElement | null = null
function getNoiseCanvas(): HTMLCanvasElement {
  if (noiseCanvas) return noiseCanvas
  const c = document.createElement('canvas')
  c.width = 128
  c.height = 128
  const ctx = c.getContext('2d')
  if (ctx) {
    const image = ctx.createImageData(128, 128)
    const data = image.data
    for (let i = 0; i < data.length; i += 4) {
      const v = Math.floor(hash01(i / 4) * 255)
      data[i] = v
      data[i + 1] = v
      data[i + 2] = v
      data[i + 3] = 255
    }
    ctx.putImageData(image, 0, 0)
  }
  noiseCanvas = c
  return c
}

/** 1 px dark line every 4 px, for the VHS scanlines. */
let scanlinePattern: CanvasPattern | null = null
let scanlinePatternCtx: CanvasRenderingContext2D | null = null
function getScanlinePattern(ctx: CanvasRenderingContext2D): CanvasPattern | null {
  if (scanlinePattern && scanlinePatternCtx === ctx) return scanlinePattern
  const tile = document.createElement('canvas')
  tile.width = 1
  tile.height = 4
  const tctx = tile.getContext('2d')
  if (!tctx) return null
  tctx.fillStyle = 'rgba(0,0,0,0.12)'
  tctx.fillRect(0, 0, 1, 1)
  scanlinePattern = ctx.createPattern(tile, 'repeat')
  scanlinePatternCtx = ctx
  return scanlinePattern
}

/** Vignette + grain overlays, drawn after the frame (round 4, item 30). */
function applyVignetteGrain(
  ctx: CanvasRenderingContext2D,
  seg: VideoSegment,
  posInSegSeconds: number,
  width: number,
  height: number,
): void {
  const vignette = seg.vignette ?? 0
  if (vignette > 0) {
    const grad = ctx.createRadialGradient(
      width / 2, height / 2, Math.min(width, height) * 0.35,
      width / 2, height / 2, Math.max(width, height) * 0.75,
    )
    grad.addColorStop(0, 'rgba(0,0,0,0)')
    grad.addColorStop(1, `rgba(0,0,0,${(vignette * 0.55).toFixed(3)})`)
    ctx.save()
    ctx.fillStyle = grad
    ctx.fillRect(0, 0, width, height)
    ctx.restore()
  }
  const grain = seg.grain ?? 0
  if (grain > 0) {
    const frameIndex = Math.floor(posInSegSeconds * 30)
    const noise = getNoiseCanvas()
    const ox = (frameIndex * 7) % 128
    const oy = (frameIndex * 13) % 128
    ctx.save()
    ctx.globalAlpha = grain * 0.12
    for (let x = -ox; x < width; x += 128) {
      for (let y = -oy; y < height; y += 128) {
        ctx.drawImage(noise, x, y)
      }
    }
    ctx.restore()
  }
}

/** Options for drawVideoFrame (round 3, §8; round 4 adds canvasBg/bgImage/stabilizeOffset). */
export interface DrawFrameOptions {
  /** Person-segmentation mask (white = person, black = background), or null. */
  bgMask?: HTMLCanvasElement | null
  /** 'off' | 'cutout' | 'color', default 'off' */
  bgMode?: 'off' | 'cutout' | 'color'
  /** Background replacement colour for 'color' mode, default '#000000' */
  bgColor?: string
  /** Canvas background (round 4, §3); default black fill. */
  canvasBg?: CanvasBackground
  /** Canvas background image (used when canvasBg.mode === 'image'). */
  bgImage?: HTMLImageElement | HTMLCanvasElement | null
  /**
   * Stabilization counter-translate for this frame, 0..1 of frame size
   * (round 4, §4). Applied with an extra 1.1x scale (10% crop margin).
   */
  stabilizeOffset?: { dx: number; dy: number }
  /** Background-replacement image for the cutout path (round 5, item 8):
   * drawn behind the cutout person instead of black. */
  cutoutBgImage?: HTMLImageElement | HTMLCanvasElement | null
}

/**
 * Draw an overlay with a mask (round 3, §4). `draw` receives the context
 * to draw into: the main context for 'none'/'circle'/'rect' (clipped),
 * and a translated offscreen context for 'gradient' (the helper applies
 * the vertical fade and composites the result). A plain `() => void`
 * closure that draws on the passed-in `ctx` also works — the helper
 * always passes a context, so callers that ignore the argument draw
 * exactly as before.
 */
export function withOverlayMask(
  ctx: CanvasRenderingContext2D,
  mask: MaskId,
  x: number,
  y: number,
  w: number,
  h: number,
  draw: (targetCtx: CanvasRenderingContext2D) => void,
): void {
  const m: MaskId = mask ?? 'none'
  if (m === 'none' || w <= 0 || h <= 0) {
    draw(ctx)
    return
  }
  if (m === 'circle') {
    ctx.save()
    ctx.beginPath()
    ctx.ellipse(x + w / 2, y + h / 2, w / 2, h / 2, 0, 0, Math.PI * 2)
    ctx.clip()
    draw(ctx)
    ctx.restore()
    return
  }
  if (m === 'rect') {
    const ix = x + w * 0.08
    const iy = y + h * 0.08
    const iw = w * 0.84
    const ih = h * 0.84
    ctx.save()
    ctx.beginPath()
    const rr = (
      ctx as unknown as {
        roundRect?: (x: number, y: number, w: number, h: number, r: number) => void
      }
    ).roundRect
    if (rr) rr.call(ctx, ix, iy, iw, ih, 12)
    else ctx.rect(ix, iy, iw, ih)
    ctx.clip()
    draw(ctx)
    ctx.restore()
    return
  }
  // 'gradient': draw to an offscreen canvas the size of the box, fade
  // the bottom out with a destination-in vertical gradient, composite.
  const off = document.createElement('canvas')
  off.width = Math.max(1, Math.round(w))
  off.height = Math.max(1, Math.round(h))
  const octx = off.getContext('2d')
  if (!octx) {
    draw(ctx)
    return
  }
  octx.save()
  octx.translate(-x, -y)
  draw(octx)
  octx.restore()
  const grad = octx.createLinearGradient(0, 0, 0, off.height)
  grad.addColorStop(0, 'rgba(0,0,0,1)')
  grad.addColorStop(0.6, 'rgba(0,0,0,1)')
  grad.addColorStop(1, 'rgba(0,0,0,0)')
  octx.globalCompositeOperation = 'destination-in'
  octx.fillStyle = grad
  octx.fillRect(0, 0, off.width, off.height)
  ctx.drawImage(off, x, y, w, h)
}

/**
 * Glitch slice strips: two thin horizontal strips of `source` offset a
 * few px with 'screen' composite. `strength` 1 = full effect, 0 = none.
 * Seeded per frame time so the strips jump between frames.
 */
function drawGlitchStrips(
  ctx: CanvasRenderingContext2D,
  source: HTMLVideoElement | HTMLCanvasElement,
  sw: number,
  sh: number,
  dw: number,
  dh: number,
  seed: number,
  strength: number,
): void {
  if (strength <= 0) return
  for (let i = 0; i < 2; i += 1) {
    const stripH = dh * 0.04
    const sy = (hash01(seed * 2 + i) - 0.5) * dh * 0.6
    const dx = (hash01(seed * 2 + i + 100) - 0.5) * 24 * strength
    const srcY = Math.max(0, Math.min(sh - (stripH / dh) * sh, ((sy + dh / 2) / dh) * sh))
    const srcH = (stripH / dh) * sh
    if (srcH <= 0) continue
    ctx.save()
    ctx.globalCompositeOperation = 'screen'
    ctx.globalAlpha = 0.5 * strength
    ctx.drawImage(source, 0, srcY, sw, srcH, -dw / 2 + dx, sy - stripH / 2, dw, stripH)
    ctx.restore()
  }
}

export interface RenderTransformedSourceExtra {
  /** Contain (fit) instead of cover-fit — used for non-black canvas backgrounds. */
  fit?: boolean
  /** Stabilization counter-translate for this frame, 0..1 of frame size. */
  stabilizeOffset?: { dx: number; dy: number }
}

/**
 * Draw `source` cover-fitting (or containing, with `extra.fit`) the
 * output box with the segment's crop / rotate / fine rotate / flip /
 * filter / effect / fade / motion / keyframes / Ken Burns / transition
 * applied. Caller handles the black fill, the previous-frame underlay
 * and any wipe/iris clip; this function owns the transform stack.
 *
 * Filter intensity: when `seg.filterIntensity` < 1 the look filter is
 * crossfaded — the unfiltered frame is drawn, then the filtered frame
 * (same transform, offscreen) is composited over it at
 * alpha = filterIntensity. At intensity 1 it is a single filtered pass.
 */
function renderTransformedSource(
  ctx: CanvasRenderingContext2D,
  source: HTMLVideoElement | HTMLCanvasElement,
  sw: number,
  sh: number,
  seg: VideoSegment,
  posInSegSeconds: number,
  segLenSeconds: number,
  width: number,
  height: number,
  trans: FrameTransition,
  filterStr: string,
  extra?: RenderTransformedSourceExtra,
): void {
  const progress = clamp01(trans.progress)
  const intensity = seg.effectIntensity ?? 1
  const crop = seg.crop ?? { x: 0, y: 0, w: 1, h: 1 }
  // Crop applies BEFORE rotate/flip: the source rect is the crop window.
  const sx = crop.x * sw
  const sy = crop.y * sh
  const swCrop = Math.max(1, crop.w * sw)
  const shCrop = Math.max(1, crop.h * sh)
  const rot = seg.rotate + (seg.fineRotate ?? 0)
  const swap = seg.rotate === 90 || seg.rotate === 270
  const boxW = swap ? height : width
  const boxH = swap ? width : height
  const segLen = segLenSeconds > 0 ? segLenSeconds : 1

  // Video keyframes + Ken Burns (round 4, items 17/29).
  const vs = segmentVisualState(seg, posInSegSeconds, segLenSeconds)

  // Motion offsets (deterministic per frame time).
  let shakeX = 0
  let shakeY = 0
  if (seg.effect === 'shake' && intensity > 0) {
    const n = Math.floor(posInSegSeconds * 24)
    shakeX = (hash01(n) - 0.5) * 2 * 0.01 * width * intensity
    shakeY = (hash01(n + 7) - 0.5) * 2 * 0.01 * height * intensity
  }
  // VHS vertical jitter, seeded per frame.
  let vhsY = 0
  if (seg.effect === 'vhs' && intensity > 0) {
    vhsY = (hash01(Math.floor(posInSegSeconds * 12)) - 0.5) * 2 * intensity
  }
  // Transition: slide / push-in from the right (only with a previous
  // frame; without one they fall back to a fade-in, handled via alpha).
  let slideX = 0
  if (trans.type === 'slide' && trans.prevFrame) slideX = (1 - progress) * width
  if (trans.type === 'push' && trans.prevFrame) slideX = (1 - progress) * width

  // Scale: cover (or contain) the cropped source, then the effect /
  // transition / keyframe / Ken Burns / stabilization scales.
  let extraScale = 1
  if (seg.effect === 'zoom-in') {
    extraScale *= 1.12 - 0.12 * clamp01(posInSegSeconds / segLen)
  }
  if (trans.type === 'zoom') extraScale *= 1.15 - 0.15 * progress
  if (trans.type === 'zoom-out') extraScale *= 0.85 + 0.15 * progress
  if (trans.type === 'spin') extraScale *= 0.7 + 0.3 * progress
  if (trans.type === 'cross-zoom') extraScale *= 1.3 - 0.3 * progress
  extraScale *= vs.scale
  const stab = seg.stabilize && extra?.stabilizeOffset ? extra.stabilizeOffset : null
  if (stab) extraScale *= 1.1 // 10% crop margin for the counter-translate
  const baseScale = extra?.fit
    ? Math.min(boxW / swCrop, boxH / shCrop)
    : Math.max(boxW / swCrop, boxH / shCrop)
  const scale = baseScale * extraScale
  const dw = swCrop * scale
  const dh = shCrop * scale

  // Fade alpha from the temporal effect (+ old-film flicker).
  let alpha = 1
  const fadeSpan = 0.8
  if (seg.effect === 'fade-in' || seg.effect === 'fade-in-out') {
    alpha = Math.min(alpha, posInSegSeconds / fadeSpan)
  }
  if (seg.effect === 'fade-out' || seg.effect === 'fade-in-out') {
    alpha = Math.min(alpha, Math.max(0, (segLenSeconds - posInSegSeconds) / fadeSpan))
  }
  if (seg.effect === 'old-film' && intensity > 0) {
    alpha *= 0.92 + 0.08 * hash01(Math.floor(posInSegSeconds * 24)) * intensity
  }
  // Transition alpha: fade is alpha 0->1 over black; dissolve/slide/
  // wipe/push/iris with no snapshot fall back to a fade-in; cross-zoom
  // fades in from the previous frame's snapshot.
  if (trans.type === 'fade') alpha *= progress
  else if (
    (trans.type === 'dissolve' || trans.type === 'slide' || trans.type === 'wipe' ||
      trans.type === 'push' || trans.type === 'iris') &&
    !trans.prevFrame
  ) {
    alpha *= progress
  } else if (trans.type === 'cross-zoom' && trans.prevFrame) {
    alpha *= progress
  }
  alpha *= vs.opacity
  alpha = clamp01(alpha)

  // Effect filter suffixes (appended to the look filter in each pass).
  let effectSuffix = ''
  if (seg.effect === 'blur-soft' && intensity > 0) {
    effectSuffix += ` blur(${(6 * intensity).toFixed(1)}px)`
  }
  if (seg.effect === 'old-film' && intensity > 0) {
    effectSuffix += ' sepia(0.5) contrast(0.95) brightness(1.02)'
  }
  const lookFilter = filterStr === 'none' ? '' : filterStr

  const cx = width / 2 + shakeX + slideX + vs.x * width + (stab ? -stab.dx * width : 0)
  const cy = height / 2 + shakeY + vhsY + vs.y * height + (stab ? -stab.dy * height : 0)
  const rotation = (rot * Math.PI) / 180 + (vs.rotate * Math.PI) / 180
    + (trans.type === 'spin' ? (1 - progress) * Math.PI : 0)

  /** One transformed draw of the (cropped) source into `target`. */
  const drawPass = (
    target: CanvasRenderingContext2D,
    filter: string,
    offX = 0,
    offY = 0,
    alphaMul = 1,
  ): void => {
    target.save()
    target.translate(cx + offX, cy + offY)
    target.rotate(rotation)
    target.scale(seg.flip ? -1 : 1, 1)
    target.globalAlpha = clamp01(alpha * alphaMul)
    target.filter = filter === '' ? 'none' : filter
    if (seg.effect === 'pixelate' && intensity > 0) {
      // Pixelate: downscale to width/24 (scaled by intensity), then
      // upscale with smoothing off.
      const divisor = Math.max(2, Math.round(24 * intensity))
      const tw = Math.max(2, Math.round(swCrop / divisor))
      const th = Math.max(2, Math.round(shCrop / divisor))
      const tiny = document.createElement('canvas')
      tiny.width = tw
      tiny.height = th
      const tctx = tiny.getContext('2d')
      if (tctx) {
        tctx.drawImage(source, sx, sy, swCrop, shCrop, 0, 0, tw, th)
        target.imageSmoothingEnabled = false
        target.drawImage(tiny, -dw / 2, -dh / 2, dw, dh)
        target.imageSmoothingEnabled = true
      } else {
        target.drawImage(source, sx, sy, swCrop, shCrop, -dw / 2, -dh / 2, dw, dh)
      }
    } else {
      target.drawImage(source, sx, sy, swCrop, shCrop, -dw / 2, -dh / 2, dw, dh)
    }
    target.filter = 'none'
    target.globalAlpha = 1
    target.restore()
  }

  const filterIntensity = seg.filterIntensity ?? 1
  if (lookFilter !== '' && filterIntensity < 1) {
    // Crossfade: unfiltered pass, then the filtered pass composited
    // over it at alpha = filterIntensity.
    drawPass(ctx, effectSuffix.trim() === '' ? 'none' : effectSuffix.trim())
    const off = document.createElement('canvas')
    off.width = Math.max(1, width)
    off.height = Math.max(1, height)
    const octx = off.getContext('2d')
    if (octx) {
      drawPass(octx, `${lookFilter}${effectSuffix}`)
      ctx.save()
      ctx.globalAlpha = filterIntensity
      ctx.drawImage(off, 0, 0)
      ctx.restore()
    }
  } else {
    drawPass(ctx, `${lookFilter}${effectSuffix}`.trim() === '' ? 'none' : `${lookFilter}${effectSuffix}`.trim())
  }

  // Motion: glitch effect strips (strength scaled by intensity).
  if (seg.effect === 'glitch' && intensity > 0) {
    drawGlitchStrips(ctx, source, sw, sh, dw, dh, Math.floor(posInSegSeconds * 12), intensity)
  }
  // Transition: glitch — same strips, strength (1 - progress).
  if (trans.type === 'glitch') {
    drawGlitchStrips(ctx, source, sw, sh, dw, dh, Math.floor(posInSegSeconds * 12), 1 - progress)
  }
  // VHS: red-shifted re-draw (screen, low alpha, +2 px) + scanlines.
  if (seg.effect === 'vhs' && intensity > 0) {
    ctx.save()
    ctx.globalCompositeOperation = 'screen'
    drawPass(ctx, 'sepia(1) hue-rotate(-50deg) saturate(3)', 2, 0, 0.12 * intensity)
    ctx.restore()
    const pattern = getScanlinePattern(ctx)
    if (pattern) {
      ctx.save()
      ctx.globalAlpha = 0.12 * intensity
      ctx.fillStyle = pattern
      ctx.fillRect(0, 0, width, height)
      ctx.restore()
    }
  }
  // Light leak: warm radial gradient, top-left, screen composite.
  if (seg.effect === 'light-leak' && intensity > 0) {
    const grad = ctx.createRadialGradient(0, 0, 0, 0, 0, Math.max(width, height) * 0.8)
    grad.addColorStop(0, `rgba(255, 160, 60, ${(0.35 * intensity).toFixed(3)})`)
    grad.addColorStop(1, 'rgba(255, 160, 60, 0)')
    ctx.save()
    ctx.globalCompositeOperation = 'screen'
    ctx.fillStyle = grad
    ctx.fillRect(0, 0, width, height)
    ctx.restore()
  }
  // Old film: deterministic scratch lines.
  if (seg.effect === 'old-film' && intensity > 0) {
    const seed = Math.floor(posInSegSeconds * 8)
    ctx.save()
    ctx.globalAlpha = 0.15 * intensity
    ctx.strokeStyle = '#ffffff'
    ctx.lineWidth = 1
    for (let i = 0; i < 2; i++) {
      const x = hash01(seed * 3 + i * 17) * width
      ctx.beginPath()
      ctx.moveTo(x, 0)
      ctx.lineTo(x + (hash01(seed + i) - 0.5) * 8, height)
      ctx.stroke()
    }
    ctx.restore()
  }
}

/**
 * Normalise a person-segmentation mask to an alpha mask: white (person)
 * -> opaque, black (background) -> transparent. `destination-in` reads
 * the ALPHA channel, not luminance, so a mask painted with opaque black
 * would keep the background — converting luminance to alpha makes the
 * contract's "white = person, black = background" semantics hold no
 * matter how the segmenter painted the mask.
 */
function toAlphaMask(mask: HTMLCanvasElement, width: number, height: number): HTMLCanvasElement {
  const out = document.createElement('canvas')
  out.width = width
  out.height = height
  const octx = out.getContext('2d')
  if (!octx) return mask
  octx.drawImage(mask, 0, 0, width, height)
  const image = octx.getImageData(0, 0, width, height)
  const data = image.data
  for (let i = 0; i < data.length; i += 4) {
    data[i + 3] = Math.round((data[i] + data[i + 1] + data[i + 2]) / 3)
  }
  octx.putImageData(image, 0, 0)
  return out
}

/**
 * Draw one video frame into a canvas with the segment's crop / rotate /
 * fine rotate / flip / filter / colour adjustment / effect / fade /
 * motion / keyframes / Ken Burns / vignette / grain / transition
 * applied, cover-fitting (or containing, for non-black canvas
 * backgrounds) the output box. Shared by the live preview and the
 * export render, so what you see is what exports.
 *
 * Order: canvas background (black / colour / blurred frame / image),
 * previous-frame underlay for transitions, look filter + colour adjust
 * (seg.filter, seg.color, crossfaded by seg.filterIntensity), fade
 * alpha (seg.effect), motion (seg.effect zoom-in/shake/glitch/vhs/…),
 * then transition compositing, then vignette/grain. With no transition
 * argument (or type 'none') the output is identical to the previous
 * behaviour for a segment with filter 'none' and a neutral colour
 * adjustment.
 *
 * `opts` (round 3, §8): when a person-segmentation mask is supplied and
 * the effective background mode is not 'off', the frame is drawn to an
 * offscreen canvas with the filters applied, masked, then drawn with
 * the segment's transforms. When no mask is supplied, the frame is
 * drawn normally — never a crash, never a blank frame.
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
  opts?: DrawFrameOptions,
): void {
  ctx.save()
  const trans: FrameTransition = transition ?? { type: 'none', progress: 0, prevFrame: null }
  const progress = clamp01(trans.progress)
  const canvasBg: CanvasBackground = opts?.canvasBg ?? { mode: 'black', color: '#000000' }
  const videoReady = video.readyState >= 2 && video.videoWidth > 0
  // Canvas background (round 4, §3), BEFORE the video is drawn. When
  // the mode is not black and the aspects differ, the video is drawn
  // CONTAINED (fit) over the background; when they match, cover == fit.
  let fit = false
  if (canvasBg.mode === 'color') {
    ctx.fillStyle = canvasBg.color
    ctx.fillRect(0, 0, width, height)
  } else if (canvasBg.mode === 'blur' && videoReady) {
    const bScale = Math.max(width / video.videoWidth, height / video.videoHeight)
    const bdw = video.videoWidth * bScale
    const bdh = video.videoHeight * bScale
    ctx.save()
    ctx.filter = 'blur(24px) brightness(0.7)'
    ctx.drawImage(video, (width - bdw) / 2, (height - bdh) / 2, bdw, bdh)
    ctx.restore()
  } else if (canvasBg.mode === 'image' && opts?.bgImage) {
    const img = opts.bgImage
    const iw = img instanceof HTMLImageElement ? img.naturalWidth || img.width : img.width
    const ih = img instanceof HTMLImageElement ? img.naturalHeight || img.height : img.height
    if (iw > 0 && ih > 0) {
      const iScale = Math.max(width / iw, height / ih)
      const idw = iw * iScale
      const idh = ih * iScale
      ctx.drawImage(img, (width - idw) / 2, (height - idh) / 2, idw, idh)
    } else {
      ctx.fillStyle = '#000'
      ctx.fillRect(0, 0, width, height)
    }
  } else {
    ctx.fillStyle = '#000'
    ctx.fillRect(0, 0, width, height)
  }
  if (canvasBg.mode !== 'black' && videoReady) {
    const sourceAspect = video.videoWidth / video.videoHeight
    const outAspect = width / height
    fit = Math.abs(sourceAspect - outAspect) > 0.01
  }
  const extra = { fit, stabilizeOffset: opts?.stabilizeOffset }
  // Previous segment's last frame underneath, for dissolve / slide /
  // wipe / spin / push / iris / cross-zoom. Push shoves the previous
  // frame left as the current one slides in from the right.
  const prevTypes: FrameTransition['type'][] = [
    'dissolve', 'slide', 'wipe', 'spin', 'push', 'iris', 'cross-zoom',
  ]
  if (prevTypes.includes(trans.type) && trans.prevFrame) {
    const pf = trans.prevFrame
    const pScale = Math.max(width / pf.width, height / pf.height)
    const pdw = pf.width * pScale
    const pdh = pf.height * pScale
    const px = trans.type === 'push' ? (width - pdw) / 2 - progress * width : (width - pdw) / 2
    ctx.drawImage(pf, px, (height - pdh) / 2, pdw, pdh)
  }
  // Round 5, item 3: an advanced (polygon) mask wraps the whole
  // video draw, so preview and export mask identically.
  const drawVideoContent = (): void => {
    if (videoReady) {
      const composed = composedCanvasFilter(seg.filter ?? 'none', seg.color)
      // Background-removal path: mask supplied + effective mode not 'off'.
      const segMode = seg.removeBackground ? (seg.bgMode ?? 'off') : 'off'
      const effectiveMode = opts?.bgMode ?? segMode
      const bgColor = opts?.bgColor ?? seg.bgColor ?? '#000000'
      const drawMain = (): void => {
        if (trans.type === 'wipe' && trans.prevFrame) {
          // Wipe: current frame revealed left-to-right over the previous one.
          ctx.save()
          ctx.beginPath()
          ctx.rect(0, 0, width * progress, height)
          ctx.clip()
          renderTransformedSource(ctx, video, video.videoWidth, video.videoHeight, seg, posInSegSeconds, segLenSeconds, width, height, trans, composed, extra)
          ctx.restore()
        } else if (trans.type === 'iris' && trans.prevFrame) {
          // Iris: current frame revealed by a circle growing from the centre.
          const diagonal = Math.sqrt(width * width + height * height)
          ctx.save()
          ctx.beginPath()
          ctx.arc(width / 2, height / 2, (progress * diagonal) / 2, 0, Math.PI * 2)
          ctx.clip()
          renderTransformedSource(ctx, video, video.videoWidth, video.videoHeight, seg, posInSegSeconds, segLenSeconds, width, height, trans, composed, extra)
          ctx.restore()
        } else {
          renderTransformedSource(ctx, video, video.videoWidth, video.videoHeight, seg, posInSegSeconds, segLenSeconds, width, height, trans, composed, extra)
        }
        // Flash: white overlay fading out over the current frame.
        if (trans.type === 'flash') {
          ctx.save()
          ctx.globalAlpha = 1 - progress
          ctx.fillStyle = '#ffffff'
          ctx.fillRect(0, 0, width, height)
          ctx.restore()
        }
      }
      if (opts?.bgMask && effectiveMode !== 'off') {
        const off = document.createElement('canvas')
        off.width = width
        off.height = height
        const octx = off.getContext('2d')
        if (octx) {
          const vw = video.videoWidth
          const vh = video.videoHeight
          const scale = fit
            ? Math.min(width / vw, height / vh)
            : Math.max(width / vw, height / vh)
          const dw = vw * scale
          const dh = vh * scale
          octx.filter = composed
          octx.drawImage(video, (width - dw) / 2, (height - dh) / 2, dw, dh)
          octx.filter = 'none'
          // destination-in reads alpha, so normalise the mask first.
          const alphaMask = toAlphaMask(opts.bgMask, width, height)
          if (effectiveMode === 'cutout') {
            octx.globalCompositeOperation = 'destination-in'
            octx.drawImage(alphaMask, 0, 0, width, height)
            octx.globalCompositeOperation = 'source-over'
          } else {
            // 'color': keep the masked person, fill the rest with bgColor.
            const person = document.createElement('canvas')
            person.width = width
            person.height = height
            const pctx = person.getContext('2d')
            if (pctx) {
              pctx.drawImage(off, 0, 0)
              pctx.globalCompositeOperation = 'destination-in'
              pctx.drawImage(alphaMask, 0, 0, width, height)
              octx.globalCompositeOperation = 'source-over'
              octx.fillStyle = bgColor
              octx.fillRect(0, 0, width, height)
              octx.drawImage(person, 0, 0)
            }
          }
          // Background replacement image (round 5, item 8): when the
          // mode is 'cutout' and an image was supplied, draw it
          // behind the cutout person (cover-fit) instead of leaving
          // the background transparent.
          if (effectiveMode === 'cutout' && opts?.cutoutBgImage) {
            const behind = document.createElement('canvas')
            behind.width = width
            behind.height = height
            const bctx = behind.getContext('2d')
            if (bctx) {
              const img = opts.cutoutBgImage
              const iw = img instanceof HTMLImageElement ? img.naturalWidth || img.width : img.width
              const ih = img instanceof HTMLImageElement ? img.naturalHeight || img.height : img.height
              if (iw > 0 && ih > 0) {
                const iScale = Math.max(width / iw, height / ih)
                const idw = iw * iScale
                const idh = ih * iScale
                bctx.drawImage(img, (width - idw) / 2, (height - idh) / 2, idw, idh)
              }
              bctx.drawImage(off, 0, 0)
              octx.clearRect(0, 0, width, height)
              octx.drawImage(behind, 0, 0)
            }
          }
          // Draw the masked frame with the segment's transforms; the
          // filter is already baked into the offscreen canvas.
          if (trans.type === 'wipe' && trans.prevFrame) {
            ctx.save()
            ctx.beginPath()
            ctx.rect(0, 0, width * progress, height)
            ctx.clip()
            renderTransformedSource(ctx, off, width, height, seg, posInSegSeconds, segLenSeconds, width, height, trans, 'none', extra)
            ctx.restore()
          } else if (trans.type === 'iris' && trans.prevFrame) {
            const diagonal = Math.sqrt(width * width + height * height)
            ctx.save()
            ctx.beginPath()
            ctx.arc(width / 2, height / 2, (progress * diagonal) / 2, 0, Math.PI * 2)
            ctx.clip()
            renderTransformedSource(ctx, off, width, height, seg, posInSegSeconds, segLenSeconds, width, height, trans, 'none', extra)
            ctx.restore()
          } else {
            renderTransformedSource(ctx, off, width, height, seg, posInSegSeconds, segLenSeconds, width, height, trans, 'none', extra)
          }
          if (trans.type === 'flash') {
            ctx.save()
            ctx.globalAlpha = 1 - progress
            ctx.fillStyle = '#ffffff'
            ctx.fillRect(0, 0, width, height)
            ctx.restore()
          }
        }
      } else {
        drawMain()
      }
    }
  }
  if (seg.advancedMask) {
    applyAdvancedMask(
      ctx,
      seg.advancedMask,
      width,
      height,
      drawVideoContent,
      posInSegSeconds / Math.max(0.1, segLenSeconds),
    )
  } else {
    drawVideoContent()
  }
  applyVignetteGrain(ctx, seg, posInSegSeconds, width, height)
  ctx.restore()
}

/**
 * Draw one shape overlay (round 4, item 49), shared by export and the
 * preview. x/y = top-left 0..1, w/h = 0..1 of the canvas. Keyframes
 * interpolate x/y/scale/opacity; rect = filled rounded rect + stroke,
 * circle = ellipse, line = stroked line from (x,y) to (x+w, y+h),
 * arrow = line + arrowhead at the end.
 */
export function drawShapeOverlay(
  ctx: CanvasRenderingContext2D,
  shape: ShapeOverlay,
  width: number,
  height: number,
  localSeconds: number,
): void {
  const dur = Math.max(0.1, shape.duration)
  const t01 = Math.max(0, Math.min(1, localSeconds / dur))
  const vs = interpolateKeyframes(shape.keyframes ?? [], t01, {
    x: shape.x,
    y: shape.y,
    scale: 1,
    opacity: shape.opacity ?? 1,
  })
  if (vs.opacity <= 0) return
  const x = vs.x * width
  const y = vs.y * height
  const w = shape.w * width * vs.scale
  const h = shape.h * height * vs.scale
  const strokePx = Math.max(1, (shape.strokeWidth ?? 0) * (height / 720))
  ctx.save()
  ctx.globalAlpha = vs.opacity
  ctx.globalCompositeOperation = blendComposite(shape.blend ?? 'normal')
  withOverlayMask(ctx, shape.mask ?? 'none', x, y, Math.max(1, w), Math.max(1, h), (c) => {
    c.save()
    c.globalAlpha = vs.opacity
    c.globalCompositeOperation = blendComposite(shape.blend ?? 'normal')
    c.fillStyle = shape.fill
    c.strokeStyle = shape.stroke
    c.lineWidth = strokePx
    c.lineCap = 'round'
    c.lineJoin = 'round'
    if (shape.kind === 'rect') {
      const roundRect = (
        c as unknown as {
          roundRect?: (x: number, y: number, w: number, h: number, r: number) => void
        }
      ).roundRect
      c.beginPath()
      if (roundRect) roundRect.call(c, x, y, w, h, Math.min(w, h) * 0.1)
      else c.rect(x, y, w, h)
      c.fill()
      if (strokePx > 0 && shape.stroke) c.stroke()
    } else if (shape.kind === 'circle') {
      c.beginPath()
      c.ellipse(x + w / 2, y + h / 2, w / 2, h / 2, 0, 0, Math.PI * 2)
      c.fill()
      if (strokePx > 0 && shape.stroke) c.stroke()
    } else {
      // line / arrow: from (x, y) to (x+w, y+h).
      const x2 = x + w
      const y2 = y + h
      c.beginPath()
      c.moveTo(x, y)
      c.lineTo(x2, y2)
      c.stroke()
      if (shape.kind === 'arrow') {
        const angle = Math.atan2(y2 - y, x2 - x)
        const head = Math.max(8, Math.min(24, Math.hypot(w, h) * 0.15))
        c.beginPath()
        c.moveTo(x2, y2)
        c.lineTo(x2 - head * Math.cos(angle - 0.45), y2 - head * Math.sin(angle - 0.45))
        c.moveTo(x2, y2)
        c.lineTo(x2 - head * Math.cos(angle + 0.45), y2 - head * Math.sin(angle + 0.45))
        c.stroke()
        c.beginPath()
        c.arc(x2, y2, strokePx / 2, 0, Math.PI * 2)
        c.fill()
      }
    }
    c.restore()
  })
  ctx.restore()
}

// Cached half-frame canvases for split-screen (reused across frames).
let splitHalfA: HTMLCanvasElement | null = null
let splitHalfB: HTMLCanvasElement | null = null

/**
 * Split-screen (round 4, item 28): draws segment[0] and segment[1]
 * side by side ('side') or stacked ('top') for the timeline region
 * they overlap. Each half is rendered through the shared
 * `drawVideoFrame` path (same crop/filters/effects as a normal frame).
 * Both halves share the `video` element's current frame unless
 * `opts.secondVideo` is given — the export passes a second element
 * seeking to segment[1]'s source time; the preview may do the same,
 * or accept the same-frame fallback. No-op (draws nothing) unless the
 * edit has exactly two segments and splitScreen is on.
 */
export function drawSplitScreen(
  ctx: CanvasRenderingContext2D,
  video: HTMLVideoElement,
  edit: EditorEdit,
  timelinePos: number,
  size: { width: number; height: number },
  opts?: { secondVideo?: HTMLVideoElement },
): void {
  if ((edit.splitScreen ?? 'none') === 'none') return
  if (edit.segments.length !== 2) return
  const [seg0, seg1] = edit.segments
  const len0 = segmentTimelineLength(seg0)
  const len1 = segmentTimelineLength(seg1)
  const pos0 = Math.max(0, Math.min(len0, timelinePos))
  const pos1 = Math.max(0, Math.min(len1, timelinePos))
  const side = edit.splitScreen === 'side'
  const halfW = side ? Math.floor(size.width / 2) : size.width
  const halfH = side ? size.height : Math.floor(size.height / 2)
  const drawHalf = (
    half: HTMLCanvasElement | null,
    srcVideo: HTMLVideoElement,
    seg: VideoSegment,
    pos: number,
    len: number,
  ): HTMLCanvasElement | null => {
    if (!half || half.width !== halfW || half.height !== halfH) {
      half = document.createElement('canvas')
      half.width = Math.max(2, halfW)
      half.height = Math.max(2, halfH)
    }
    const hctx = half.getContext('2d')
    if (!hctx) return half
    drawVideoFrame(hctx, srcVideo, seg, pos, len, half.width, half.height)
    return half
  }
  splitHalfA = drawHalf(splitHalfA, video, seg0, pos0, len0)
  splitHalfB = drawHalf(splitHalfB, opts?.secondVideo ?? video, seg1, pos1, len1)
  ctx.save()
  ctx.fillStyle = '#000'
  ctx.fillRect(0, 0, size.width, size.height)
  if (splitHalfA) ctx.drawImage(splitHalfA, 0, 0, halfW, halfH)
  if (splitHalfB) ctx.drawImage(splitHalfB, side ? halfW : 0, side ? 0 : halfH, halfW, halfH)
  ctx.restore()
}

/**
 * Draw one text overlay (round 4, items 33–38), shared by export and
 * the preview. Handles multi-line text (`\n`, stacked with
 * `lineHeight`), alignment, letter-spacing, shadow, stroke width,
 * background shapes (rounded bar / badge pill / underline), arc curve,
 * and karaoke word highlight (`overlay.words` — the word sounding at
 * the local time is drawn in yellow; ignored for typewriter animation
 * or multi-line text).
 */
export function drawTextOverlay(
  ctx: CanvasRenderingContext2D,
  text: TextOverlay,
  timelinePos: number,
  width: number,
  height: number,
): void {
  const local = timelinePos - text.start
  if (local < 0 || local >= text.duration) return
  const vs = textVisualState(text, local)
  if (vs.alpha <= 0 || vs.text.length === 0) return
  const fontPx = Math.max(10, text.size * height) * vs.scale
  const fontFamily = textFontFamily(text.font, text.customFontFamily)
  const fontStr = `${text.bold ? '700' : '400'} ${fontPx}px ${fontFamily}`
  const align = text.align ?? 'center'
  const lineHeightPx = fontPx * (text.lineHeight ?? 1.15)
  const lines = vs.text.split('\n')
  const strokeW = Math.max(0, fontPx * (text.strokeWidth ?? 0.08))
  const shadowStrength = text.shadow ?? 0
  const letterSpacingEm = text.letterSpacing ?? 0

  ctx.save()
  ctx.font = fontStr
  if (letterSpacingEm !== 0) {
    try {
      ;(ctx as CanvasRenderingContext2D & { letterSpacing?: string }).letterSpacing =
        `${letterSpacingEm}em`
    } catch {
      // Older browsers ignore letterSpacing — plain text still draws.
    }
  }
  const lineWidths = lines.map((line) => ctx.measureText(line).width)
  const maxW = Math.max(...lineWidths, 1)
  const totalH = lines.length * lineHeightPx
  const cx = vs.x * width
  const cy = vs.y * height
  const padX = fontPx * 0.3
  const padY = fontPx * 0.25
  // Effective background: explicit bgShape wins; otherwise the legacy
  // bar/highlight styles keep their bar (old drafts have bgShape 'none').
  const bgShape =
    (text.bgShape ?? 'none') !== 'none'
      ? (text.bgShape as 'rounded' | 'badge' | 'underline')
      : text.style === 'bar' || text.style === 'highlight'
        ? 'rounded'
        : 'none'
  const hasBg = bgShape === 'rounded' || bgShape === 'badge'
  const bw = hasBg ? maxW + padX * 2 : maxW
  const bh = hasBg ? totalH + padY * 2 : totalH
  const bx = cx - bw / 2
  const by = cy - bh / 2
  const contentLeft = hasBg ? bx + padX : cx - maxW / 2
  const contentRight = hasBg ? bx + bw - padX : cx + maxW / 2
  const lineX = (): number => {
    if (align === 'left') return contentLeft
    if (align === 'right') return contentRight
    return cx
  }
  const firstLineTop = hasBg ? by + padY + lineHeightPx / 2 : cy - totalH / 2 + lineHeightPx / 2
  const badgeText = bgShape === 'badge'
  const textFill = badgeText ? '#111827' : text.color

  // Mask box: pad by the stroke + glyph overhang so a circle mask
  // never clips the first/last glyph (the preview masks the padded
  // HTML element, so the export must match it).
  const mbx = bx - padX
  const mby = by - padY
  const mbw = bw + padX * 2
  const mbh = bh + padY * 2
  withOverlayMask(ctx, text.mask ?? 'none', mbx, mby, mbw, mbh, (c) => {
    c.save()
    c.globalAlpha = vs.alpha
    c.globalCompositeOperation = blendComposite(text.blend ?? 'normal')
    c.font = fontStr
    if (letterSpacingEm !== 0) {
      try {
        ;(c as CanvasRenderingContext2D & { letterSpacing?: string }).letterSpacing =
          `${letterSpacingEm}em`
      } catch {
        // Ignore.
      }
    }
    c.textAlign = align
    c.textBaseline = 'middle'
    c.lineWidth = strokeW
    if (shadowStrength > 0) {
      c.shadowColor = 'rgba(0,0,0,0.6)'
      c.shadowBlur = fontPx * 0.2 * shadowStrength
      c.shadowOffsetY = fontPx * 0.05 * shadowStrength
    }
    if (hasBg) {
      const roundRect = (
        c as unknown as {
          roundRect?: (x: number, y: number, w: number, h: number, r: number) => void
        }
      ).roundRect
      c.fillStyle =
        bgShape === 'badge'
          ? text.color
          : text.style === 'highlight' && (text.bgShape ?? 'none') === 'none'
            ? '#facc15'
            : 'rgba(0,0,0,0.55)'
      const radius = bgShape === 'badge' ? bh / 2 : fontPx * 0.25
      if (roundRect) {
        c.beginPath()
        roundRect.call(c, bx, by, bw, bh, radius)
        c.fill()
      } else {
        c.fillRect(bx, by, bw, bh)
      }
    }
    const effect = text.textEffect ?? 'none'
    const extrude = Math.max(0, Math.min(24, text.extrudeDepth ?? 4))
    const paint = (str: string, x: number, y: number): void => {
      const top = y - fontPx / 2
      const bottom = y + fontPx / 2
      // Long shadow: repeated down-right offsets, fading out.
      if (effect === 'long-shadow') {
        const steps = 12
        for (let i = steps; i >= 1; i--) {
          c.save()
          c.globalAlpha = vs.alpha * (0.05 + 0.25 * (1 - i / steps))
          c.fillStyle = '#000000'
          c.fillText(str, x + i * 2, y + i * 2)
          c.restore()
        }
      }
      // 3D extrusion: dark copies stacked down-right, then the face.
      if (effect === '3d') {
        c.save()
        c.fillStyle = 'rgba(0,0,0,0.85)'
        for (let i = extrude; i >= 1; i--) {
          c.fillText(str, x + i, y + i)
        }
        c.restore()
      }
      // Neon glow: coloured shadow + double stroke in the text colour.
      if (effect === 'neon') {
        c.save()
        c.shadowColor = text.color
        c.shadowBlur = fontPx * 0.5
        c.strokeStyle = text.color
        c.lineWidth = Math.max(1, strokeW)
        c.strokeText(str, x, y)
        c.strokeText(str, x, y)
        c.restore()
      }
      if (text.style === 'outline') {
        // Outline gradient (round 5, item 9): gradient stroke when set.
        if (text.outlineGradient) {
          const grad = c.createLinearGradient(0, top, 0, bottom)
          grad.addColorStop(0, text.outlineGradient.from)
          grad.addColorStop(1, text.outlineGradient.to)
          c.strokeStyle = grad
        } else {
          c.strokeStyle = badgeText ? '#111827' : text.color
        }
        c.strokeText(str, x, y)
      } else {
        if (strokeW > 0) {
          c.strokeStyle = 'rgba(0,0,0,0.75)'
          c.strokeText(str, x, y)
        }
        if (effect === 'gradient-fill') {
          const grad = c.createLinearGradient(0, top, 0, bottom)
          grad.addColorStop(0, text.color)
          grad.addColorStop(1, text.outlineGradient?.to ?? '#ffffff')
          c.fillStyle = grad
        } else {
          c.fillStyle = textFill
        }
        c.fillText(str, x, y)
      }
    }
    const useWords =
      !!text.words && text.words.length > 0 && lines.length === 1 && text.animation !== 'typewriter'
    if (text.curve === 'arc' && lines.length === 1 && !useWords) {
      // Arc: bend the line along a circle of radius 3 * fontPx, the
      // text centred on top of the arc.
      const line = lines[0]
      const radius = 3 * fontPx
      const chars = [...line]
      const charWidths = chars.map((ch) => c.measureText(ch).width)
      const totalW = charWidths.reduce((s, w) => s + w, 0)
      const totalAngle = totalW / radius
      let cursor = -totalAngle / 2
      const cyArc = firstLineTop
      for (let i = 0; i < chars.length; i++) {
        const halfAngle = charWidths[i] / 2 / radius
        const angle = cursor + halfAngle
        const px = cx + radius * Math.sin(angle)
        const py = cyArc + radius - radius * Math.cos(angle)
        c.save()
        c.translate(px, py)
        c.rotate(angle)
        c.textAlign = 'center'
        paint(chars[i], 0, 0)
        c.restore()
        cursor += charWidths[i] / radius
      }
    } else if (useWords) {
      // Karaoke: word-by-word on one line; the sounding word is yellow.
      const words = text.words ?? []
      const spaceW = c.measureText(' ').width
      const wordWidths = words.map((w) => c.measureText(w.text).width)
      const totalW = wordWidths.reduce((s, w) => s + w, 0) + spaceW * Math.max(0, words.length - 1)
      let cursor = align === 'left' ? contentLeft : align === 'right' ? contentRight - totalW : cx - totalW / 2
      const y = firstLineTop
      const prevAlign = c.textAlign
      c.textAlign = 'left'
      for (let i = 0; i < words.length; i++) {
        const w = words[i]
        const isCurrent = local >= w.start && local < w.end
        if (text.style === 'outline') {
          c.strokeStyle = isCurrent ? '#facc15' : badgeText ? '#111827' : text.color
          c.strokeText(w.text, cursor, y)
        } else {
          if (strokeW > 0) {
            c.strokeStyle = 'rgba(0,0,0,0.75)'
            c.strokeText(w.text, cursor, y)
          }
          c.fillStyle = isCurrent ? '#facc15' : textFill
          c.fillText(w.text, cursor, y)
        }
        cursor += wordWidths[i] + spaceW
      }
      c.textAlign = prevAlign
    } else {
      for (let i = 0; i < lines.length; i++) {
        paint(lines[i], lineX(), firstLineTop + i * lineHeightPx)
      }
    }
    if (bgShape === 'underline') {
      // Thick underline bar in the overlay colour, under the last line.
      const lastY = firstLineTop + (lines.length - 1) * lineHeightPx
      const barH = Math.max(2, fontPx * 0.14)
      c.shadowColor = 'transparent'
      c.shadowBlur = 0
      c.shadowOffsetY = 0
      c.fillStyle = text.color
      c.fillRect(contentLeft, lastY + fontPx * 0.55, maxW, barH)
    }
    c.restore()
  })
  ctx.restore()
}

/**
 * Draw one sticker overlay (round 5, item 34 follow-text + item 3
 * advanced mask), shared by export and the preview — the preview
 * calls this instead of duplicating the math. `followTextId`: when
 * set and the text is found in `texts`, the sticker sits at the
 * text's live position + the sticker's own x/y offset.
 */
export function drawStickerOverlay(
  ctx: CanvasRenderingContext2D,
  sticker: StickerOverlay,
  timelinePos: number,
  width: number,
  height: number,
  texts?: TextOverlay[],
): void {
  if (timelinePos < sticker.start || timelinePos >= sticker.start + sticker.duration) return
  const vs = stickerVisualState(sticker, timelinePos - sticker.start)
  if (vs.opacity <= 0) return
  let cx = vs.x * width
  let cy = vs.y * height
  if (sticker.followTextId && texts) {
    const text = texts.find((t) => t.id === sticker.followTextId)
    if (text && timelinePos >= text.start && timelinePos < text.start + text.duration) {
      const tvs = textVisualState(text, timelinePos - text.start)
      cx = tvs.x * width + vs.x * width - 0.5 * width
      cy = tvs.y * height + vs.y * height - 0.5 * height
    }
  }
  const fontPx = Math.max(12, 0.14 * height * vs.scale)
  // Mask box: pad ~15% so a circle mask never clips a glyph that
  // overhangs its em box.
  const mPad = fontPx * 0.15
  const drawGlyph = (c: CanvasRenderingContext2D): void => {
    c.save()
    c.globalAlpha = vs.opacity
    c.globalCompositeOperation = blendComposite(sticker.blend ?? 'normal')
    if (vs.rotation) {
      c.translate(cx, cy)
      c.rotate((vs.rotation * Math.PI) / 180)
      c.translate(-cx, -cy)
    }
    c.font = `${fontPx}px system-ui, sans-serif`
    c.textAlign = 'center'
    c.textBaseline = 'middle'
    c.fillText(sticker.glyph, cx, cy)
    c.restore()
  }
  if (sticker.advancedMask) {
    const local = timelinePos - sticker.start
    const t01 = Math.max(0, Math.min(1, local / Math.max(0.1, sticker.duration)))
    applyAdvancedMask(ctx, sticker.advancedMask, width, height, drawGlyph, t01)
  } else {
    withOverlayMask(ctx, sticker.mask ?? 'none', cx - fontPx / 2 - mPad, cy - fontPx / 2 - mPad, fontPx + mPad * 2, fontPx + mPad * 2, drawGlyph)
  }
}

/**
 * Draw one PIP overlay from an already-loaded video element
 * (round 5, items 3 + 55), shared by export and the preview. Handles
 * chroma key, masks, borders and shadows. The caller owns seeking /
 * play-pause of `el` (the export loop does it per frame).
 */
export function drawPipOverlay(
  ctx: CanvasRenderingContext2D,
  el: HTMLVideoElement,
  pip: PipOverlay,
  timelinePos: number,
  width: number,
  height: number,
): void {
  if (timelinePos < pip.start || timelinePos >= pip.start + pip.duration) return
  if (el.readyState < 2 || el.videoWidth < 1) return
  // Round 5, item 1: motion-tracking keyframes move the PIP; keyframed
  // positions are centres (the tracked point), the base x/y is the
  // top-left corner — same rule as the preview (pipVisualState).
  const local = timelinePos - pip.start
  const vs = pipVisualState(pip, local)
  const pw = pip.w * width
  const ph = (pw * el.videoHeight) / Math.max(1, el.videoWidth)
  const px = vs.centered ? vs.x * width - pw / 2 : vs.x * width
  const py = vs.centered ? vs.y * height - ph / 2 : vs.y * height
  let source: HTMLVideoElement | HTMLCanvasElement = el
  if (pip.chroma?.enabled && el.videoWidth > 0) {
    const off = document.createElement('canvas')
    off.width = el.videoWidth
    off.height = el.videoHeight
    const octx = off.getContext('2d')
    if (octx) {
      octx.drawImage(el, 0, 0)
      source = applyChromaKey(off, pip.chroma)
    }
  }
  const drawPip = (c: CanvasRenderingContext2D): void => {
    c.save()
    c.globalAlpha = vs.opacity
    c.globalCompositeOperation = blendComposite(pip.blend ?? 'normal')
    const shadow = pip.shadow ?? 0
    if (shadow > 0) {
      c.shadowColor = 'rgba(0,0,0,0.6)'
      c.shadowBlur = 24 * shadow
      c.shadowOffsetY = 8 * shadow
    }
    c.drawImage(source, px, py, pw, ph)
    const borderWidth = pip.borderWidth ?? 0
    if (borderWidth > 0) {
      c.shadowColor = 'transparent'
      c.shadowBlur = 0
      c.shadowOffsetY = 0
      c.strokeStyle = pip.borderColor ?? '#ffffff'
      c.lineWidth = borderWidth
      c.strokeRect(px, py, pw, ph)
    }
    c.restore()
  }
  if (pip.advancedMask) {
    const local = timelinePos - pip.start
    const t01 = Math.max(0, Math.min(1, local / Math.max(0.1, pip.duration)))
    applyAdvancedMask(ctx, pip.advancedMask, width, height, drawPip, t01)
  } else {
    withOverlayMask(ctx, pip.mask ?? 'none', px, py, pw, ph, drawPip)
  }
}

/**
 * Draw safe-area guides for a platform (round 5, item 56) — preview
 * only, never part of the export. The UI calls this after drawing the
 * frame.
 */
export function drawSafeAreaGuides(
  ctx: CanvasRenderingContext2D,
  platform: SafeAreaPlatform,
  width: number,
  height: number,
): void {
  const area = safeAreaFor(platform)
  const x = area.left * width
  const y = area.top * height
  const w = width * (1 - area.left - area.right)
  const h = height * (1 - area.top - area.bottom)
  ctx.save()
  ctx.strokeStyle = 'rgba(255,255,255,0.8)'
  ctx.lineWidth = 1
  ctx.setLineDash([6, 4])
  ctx.strokeRect(x, y, w, h)
  ctx.restore()
}

/**
 * Colour grade + adjustment-layer pass for one composed frame
 * (round 5, items 4–5, 18–19). Call AFTER drawing the frame and all
 * overlays, on the canvas itself: the project grade (LUT + curves +
 * HSL, one WebGL pass) first, then the active adjustment layer's
 * filter (+ its LUT). Returns the grade result (or null when the
 * grade is identity and no layer is active) so the caller can report
 * the backend / LUT-skipped flag.
 */
export function applyFrameGradeToCanvas(
  canvas: HTMLCanvasElement,
  edit: EditorEdit,
  timelinePos: number,
): ColourGradeResult | null {
  let result: ColourGradeResult | null = null
  if (!gradeIsIdentity(edit.grade)) {
    result = applyColourGrade(canvas, edit.grade, edit.customLuts ?? [])
  }
  const layer: AdjustmentLayer | undefined = (edit.adjustmentLayers ?? []).find(
    (l) => timelinePos >= l.start && timelinePos < l.end,
  )
  if (layer) {
    // Adjustment-layer LUT: a second grade pass with only the layer's LUT.
    if (layer.lutId) {
      const layerResult = applyColourGrade(canvas, { lutId: layer.lutId }, edit.customLuts ?? [])
      result = layerResult.applied ? layerResult : result
    }
    if (layer.filter && layer.filter !== 'none') {
      const filterStr = filterCanvasFilter(layer.filter)
      if (filterStr !== 'none') {
        const temp = document.createElement('canvas')
        temp.width = canvas.width
        temp.height = canvas.height
        const tctx = temp.getContext('2d')
        const ctx = canvas.getContext('2d')
        if (tctx && ctx) {
          tctx.drawImage(canvas, 0, 0)
          ctx.save()
          ctx.filter = filterStr
          ctx.clearRect(0, 0, canvas.width, canvas.height)
          ctx.drawImage(temp, 0, 0)
          ctx.restore()
          if (!result) {
            result = { applied: true, backend: 'cpu', lutSkipped: false, curvesApplied: false }
          } else {
            result = { ...result, applied: true }
          }
        }
      }
    }
  }
  return result
}

/**
 * Snapshot the preview/export canvas as a PNG blob (round 5,
 * item 49). Null when the canvas cannot be read.
 */
export function canvasSnapshotBlob(canvas: HTMLCanvasElement): Promise<Blob | null> {
  return new Promise((resolve) => {
    try {
      canvas.toBlob((blob) => resolve(blob), 'image/png')
    } catch {
      resolve(null)
    }
  })
}

/** Download the canvas as a PNG file (round 5, item 49). */
export async function downloadCanvasSnapshot(
  canvas: HTMLCanvasElement,
  filename = 'snapshot.png',
): Promise<boolean> {
  const blob = await canvasSnapshotBlob(canvas)
  if (!blob) return false
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
  return true
}

/** Video probe result (round 5, item 46). */
export interface VideoProbe {
  width: number
  height: number
  /** Seconds, or null when unreadable. */
  durationSeconds: number | null
  /** e.g. 'video/mp4' from the file type, or null when unknown. */
  codec: string | null
  /** Frames per second, measured by counting frames over ~1 s of
   * muted playback; null when it could not be measured. The browser
   * cannot read fps from the container, so this is a real measurement,
   * not metadata. */
  fps: number | null
  fileSizeBytes: number
  fileName: string
}

/**
 * Probe a video file: resolution, duration, codec (from the file
 * type), file size, and fps measured by counting
 * requestVideoFrameCallback frames during up to 1.5 s of muted
 * playback. Never throws — an unreadable file returns zeros/nulls.
 */
export async function probeVideo(file: File): Promise<VideoProbe> {
  const base: VideoProbe = {
    width: 0,
    height: 0,
    durationSeconds: null,
    codec: file.type || null,
    fps: null,
    fileSizeBytes: file.size,
    fileName: file.name,
  }
  const url = URL.createObjectURL(file)
  try {
    const video = document.createElement('video')
    video.preload = 'auto'
    video.muted = true
    video.playsInline = true
    await new Promise<void>((resolve) => {
      let done = false
      const finish = () => {
        if (done) return
        done = true
        video.removeEventListener('loadedmetadata', finish)
        video.removeEventListener('error', finish)
        resolve()
      }
      video.addEventListener('loadedmetadata', finish)
      video.addEventListener('error', finish)
      video.src = url
      setTimeout(finish, 5000)
    })
    if (video.videoWidth < 1) return base
    base.width = video.videoWidth
    base.height = video.videoHeight
    base.durationSeconds = Number.isFinite(video.duration) ? Math.round(video.duration * 100) / 100 : null
    // Measure fps: count requestVideoFrameCallback frames while the
    // muted video plays for up to 1.5 s.
    const rVFC = (
      video as unknown as {
        requestVideoFrameCallback?: (cb: (now: number) => void) => number
      }
    ).requestVideoFrameCallback
    if (typeof rVFC === 'function') {
      const fps = await new Promise<number | null>((resolve) => {
        let frames = 0
        let start: number | null = null
        let settled = false
        const finish = (value: number | null) => {
          if (settled) return
          settled = true
          resolve(value)
        }
        const tick = (now: number): void => {
          if (start === null) start = now
          frames++
          if (now - start >= 1000) {
            void video.pause()
            finish(Math.round((frames / (now - start)) * 1000))
            return
          }
          rVFC.call(video, tick)
        }
        rVFC.call(video, tick)
        setTimeout(() => {
          void video.pause()
          if (start !== null && frames > 5) {
            finish(Math.round((frames / (performance.now() - start)) * 1000))
          } else {
            finish(null)
          }
        }, 1500)
        video.currentTime = 0
        void video.play().catch(() => finish(null))
      })
      base.fps = fps
    }
    return base
  } catch {
    return base
  } finally {
    URL.revokeObjectURL(url)
  }
}

function pickAudioMimeType(): string {
  const candidates = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/mp4',
    'audio/ogg;codecs=opus',
  ]
  for (const mimeType of candidates) {
    try {
      if (typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(mimeType)) {
        return mimeType
      }
    } catch {
      // Ignore and try the next one.
    }
  }
  return ''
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
  const {
    sourceFile, quality, musicFiles, pipFiles, pip2Files, onProgress, isCancelled,
  } = inputs
  // Round 5, item 11: nested sequences flatten before the render
  // (max depth 1); the outcome reports whether anything flattened.
  const flat = flattenEdit(inputs.edit)
  const edit = flat.edit
  let lastGradeResult: ColourGradeResult | null = null
  const total = edit.segments.reduce((sum, s) => sum + segmentTimelineLength(s), 0)
  if (total <= 0) return { ok: false, cancelled: false, error: 'Nothing to export — the timeline is empty.' }
  if (typeof MediaRecorder === 'undefined') {
    return { ok: false, cancelled: false, error: 'This browser cannot record video (MediaRecorder is unavailable).' }
  }
  // Round 4, §1/§3: fps + bitrate tier + resolution. `quality` is the
  // tier ('lower' | 'recommended' | 'higher') or, for the pre-round-4
  // caller, the legacy long-edge number (then it IS the resolution).
  const exportFps: ExportFps = inputs.fps ?? 30
  const qualityTier: ExportQuality = typeof quality === 'string' ? quality : 'recommended'
  const videoBitsPerSecond = EXPORT_BITRATES[qualityTier]
  const longEdge = inputs.resolution ?? (typeof quality === 'number' ? quality : 720)
  const audioOnly = inputs.audioOnly ?? false
  const withoutAudio = inputs.withoutAudio ?? false

  const sourceUrl = URL.createObjectURL(sourceFile)
  const ownedUrls: string[] = [sourceUrl]
  let audioCtx: AudioContext | null = null
  let raf = 0
  let recorder: MediaRecorder | null = null

  try {
    const video = (await loadMedia(sourceUrl, 'video')) as HTMLVideoElement
    video.playsInline = true
    const size = outputSize(edit.ratio, longEdge, video.videoWidth, video.videoHeight)
    const canvas = document.createElement('canvas')
    canvas.width = size.width
    canvas.height = size.height
    const ctx = canvas.getContext('2d')
    if (!ctx) return { ok: false, cancelled: false, error: 'This browser could not create the export canvas.' }

    // Canvas background image (round 4, item 56): loaded once here,
    // passed to drawVideoFrame as an element.
    let bgImage: HTMLImageElement | null = null
    if ((edit.canvasBg?.mode ?? 'black') === 'image' && inputs.bgImageFile) {
      const bgUrl = URL.createObjectURL(inputs.bgImageFile)
      ownedUrls.push(bgUrl)
      try {
        bgImage = await new Promise<HTMLImageElement>((resolve, reject) => {
          const img = new Image()
          img.onload = () => resolve(img)
          img.onerror = () => reject(new Error('Could not load the canvas background image.'))
          img.src = bgUrl
        })
      } catch {
        // A background image the user picked must not silently
        // export as black — fail honestly instead.
        return { ok: false, cancelled: false, error: 'Could not load the canvas background image.' }
      }
    }

    // --- background removal: the segmenter must be loaded before the
    // export starts, so the export matches the preview. The editor
    // toggle only enables after a successful load, so this is a safety
    // net — if it fails here, fail honestly rather than exporting a
    // video that silently drops the effect.
    const needsBgRemoval = edit.segments.some(
      (s) => s.removeBackground && (s.bgMode ?? 'off') !== 'off',
    )
    if (needsBgRemoval && !isSegmenterLoaded()) {
      try {
        await loadSegmenter()
      } catch {
        return {
          ok: false,
          cancelled: false,
          error:
            'Background removal could not load — check your connection and try again, or turn it off for the affected pieces.',
        }
      }
    }

    // --- audio graph: video audio + music tracks -> recorder + speakers
    // `withoutAudio` skips the graph entirely (video-only export).
    let streamDest: MediaStreamAudioDestinationNode | null = null
    let videoGain: GainNode | null = null
    const musicNodes: {
      el: HTMLAudioElement
      gain: GainNode
      trackId: string
      rate: number
      normalizeFactor: number
      currentDuck: number
    }[] = []
    try {
      if (withoutAudio) throw new Error('without-audio export — skip the audio graph')
      audioCtx = new AudioContext()
      streamDest = audioCtx.createMediaStreamDestination()
      // Round 5, item 6 — mastering: measure the mix (best-effort)
      // and build the gain + limiter chain. Sources connect to the
      // chain input; the chain output feeds the recorder + speakers.
      // When mastering is off (or unmeasurable) sources connect
      // directly, exactly as before.
      let masterChain: MasteringChain | null = null
      if (edit.mastering?.enabled) {
        try {
          const measurements: LoudnessMeasurement[] = []
          measurements.push(await measureFileLoudness(sourceFile))
          for (const track of edit.music) {
            const f = track.kind === 'detached' ? sourceFile : musicFiles.get(track.id)
            if (f) {
              try {
                measurements.push(await measureFileLoudness(f))
              } catch {
                // One undecodable track must not block the export.
              }
            }
          }
          const mixLufs = estimateMixLoudness(measurements)
          const gainDb = masteringGainDb(mixLufs, edit.mastering.targetLufs ?? -14)
          masterChain = createMasteringChain(audioCtx, gainDb)
          masterChain.output.connect(streamDest)
          masterChain.output.connect(audioCtx.destination)
        } catch {
          masterChain = null
        }
      }
      /** Route one source node to the recorder + speakers (via the mastering chain when on). */
      const routeToOutput = (node: AudioNode): void => {
        if (masterChain) {
          node.connect(masterChain.input)
        } else if (streamDest && audioCtx) {
          node.connect(streamDest)
          node.connect(audioCtx.destination)
        }
      }
      const videoSource = audioCtx.createMediaElementSource(video)
      videoGain = audioCtx.createGain()
      videoSource.connect(videoGain)
      routeToOutput(videoGain)
      for (const track of edit.music) {
        let url: string | null = null
        let trackFile: File | null = null
        if (track.kind === 'detached') {
          // Detached audio comes from the project video file itself.
          url = sourceUrl
          trackFile = sourceFile
        } else {
          // 'music', 'voiceover' and 'sfx' are backed by a File in musicFiles.
          const file = musicFiles.get(track.id)
          if (!file) continue
          trackFile = file
          url = URL.createObjectURL(file)
          ownedUrls.push(url)
        }
        const el = (await loadMedia(url, 'audio')) as HTMLAudioElement
        // Voice effect (§12) + audio speed (round 4, item 42) + SFX
        // pitch/speed (round 5, item 41): playbackRate is the
        // combined rate; the sync math seeks to sourceOffset +
        // elapsed * combinedRate.
        const rate =
          track.kind === 'sfx'
            ? sfxPlaybackRate(track)
            : (track.speed ?? 1) * voiceEffectRate(track.voiceEffect)
        el.playbackRate = rate
        el.preservesPitch = false
        const source = audioCtx.createMediaElementSource(el)
        const gain = audioCtx.createGain()
        gain.gain.value = track.volume
        // Noise reduction (§12): high-pass 120 Hz + compressor between
        // the media source and the gain node.
        if (track.noiseReduction) {
          const highPass = audioCtx.createBiquadFilter()
          highPass.type = 'highpass'
          highPass.frequency.value = 120
          const compressor = audioCtx.createDynamicsCompressor()
          source.connect(highPass)
          highPass.connect(compressor)
          compressor.connect(gain)
        } else {
          source.connect(gain)
        }
        routeToOutput(gain)
        // Normalization (round 4, item 41): measure the peak once at
        // load and scale by 1/peak (max boost 6 dB, factor <= 2).
        // Best-effort — a decode failure leaves the factor at 1.
        let normalizeFactor = 1
        if (track.normalize && trackFile) {
          try {
            const buffer = await decodeFileToAudioBuffer(trackFile)
            normalizeFactor = normalizeGainFactor(buffer)
          } catch {
            normalizeFactor = 1
          }
        }
        musicNodes.push({ el, gain, trackId: track.id, rate, normalizeFactor, currentDuck: 1 })
      }
      await audioCtx.resume()
    } catch {
      // Audio graph failed (e.g. no audio hardware) — fall back to
      // video-only export rather than failing the whole render.
      // (withoutAudio lands here on purpose, by the throw above.)
      audioCtx = null
      streamDest = null
      videoGain = null
      musicNodes.length = 0
    }

    // --- picture-in-picture elements (muted; only the picture is used)
    // PIP nodes are keyed by overlay id, so the two tracks never collide.
    const pipNodes: { el: HTMLVideoElement; overlayId: string }[] = []
    const loadPipTrack = async (pips: PipOverlay[], files: Map<string, File>): Promise<void> => {
      for (const pip of pips) {
        const file = files.get(pip.id)
        if (!file) continue
        const url = URL.createObjectURL(file)
        ownedUrls.push(url)
        const el = (await loadMedia(url, 'video')) as HTMLVideoElement
        el.muted = true
        el.playsInline = true
        pipNodes.push({ el, overlayId: pip.id })
      }
    }
    await loadPipTrack(edit.pips, pipFiles)
    await loadPipTrack(edit.pips2 ?? [], pip2Files ?? new Map())

    // Pre-roll overlay videos so they are buffered when the export
    // starts (otherwise the first ~0.5–1 s of the export has no
    // overlays while they warm up). Best-effort: never fail the
    // export if an overlay never becomes ready.
    const preRollPip = (el: HTMLVideoElement): Promise<void> =>
      new Promise((resolve) => {
        if (el.readyState >= 3) {
          resolve()
          return
        }
        let done = false
        const finish = () => {
          if (done) return
          done = true
          el.removeEventListener('canplay', finish)
          resolve()
        }
        el.addEventListener('canplay', finish)
        setTimeout(finish, 5000)
      })
    await Promise.all(pipNodes.map((n) => preRollPip(n.el)))

    // --- split-screen (round 4, item 28): a second video element for
    // segment[1]'s half. Only when the edit has exactly two normal
    // (non-frozen, non-reversed) segments; otherwise the export falls
    // back to the normal sequential render.
    let splitActive =
      (edit.splitScreen ?? 'none') !== 'none' &&
      edit.segments.length === 2 &&
      !isFrozenSegment(edit.segments[0]) &&
      !edit.segments[0].reversed &&
      !isFrozenSegment(edit.segments[1]) &&
      !edit.segments[1].reversed
    let splitVideo: HTMLVideoElement | null = null
    if (splitActive) {
      try {
        splitVideo = (await loadMedia(sourceUrl, 'video')) as HTMLVideoElement
        splitVideo.muted = true
        splitVideo.playsInline = true
      } catch {
        // No second element — fall back to the normal render.
        splitActive = false
        splitVideo = null
      }
    }

    // --- multi-cam angle B (round 5, item 12): a second video
    // element for the B file. The picture switches at the switch
    // times; the AUDIO always comes from angle A (the main source),
    // and the timeline clock stays on A. B is seek-driven (paused).
    let camVideoB: HTMLVideoElement | null = null
    const camBFile = edit.camAngles?.bFileId ? inputs.camFiles?.get(edit.camAngles.bFileId) : undefined
    if (camBFile) {
      try {
        const camUrl = URL.createObjectURL(camBFile)
        ownedUrls.push(camUrl)
        camVideoB = (await loadMedia(camUrl, 'video')) as HTMLVideoElement
        camVideoB.muted = true
        camVideoB.playsInline = true
      } catch {
        camVideoB = null
      }
    }

    // --- background-replacement images (round 5, item 8): one image
    // element per segment id. A segment whose image cannot load fails
    // honestly rather than exporting with a black background.
    const bgImageElements = new Map<string, HTMLImageElement>()
    for (const seg of edit.segments) {
      const id = seg.bgImageId
      const file = id ? inputs.bgImageFiles?.get(id) : undefined
      if (!file) continue
      const imgUrl = URL.createObjectURL(file)
      ownedUrls.push(imgUrl)
      try {
        const img = await new Promise<HTMLImageElement>((resolve, reject) => {
          const im = new Image()
          im.onload = () => resolve(im)
          im.onerror = () => reject(new Error('Could not load the background replacement image.'))
          im.src = imgUrl
        })
        bgImageElements.set(seg.id, img)
      } catch {
        return {
          ok: false,
          cancelled: false,
          error: 'Could not load a background replacement image for one of the pieces.',
        }
      }
    }

    /** Stabilization counter-translate for a segment at a timeline position (round 4, §4). */
    const stabilizationOffsetFor = (
      s: VideoSegment,
      posInSeg: number,
    ): { dx: number; dy: number } | undefined => {
      if (!s.stabilize) return undefined
      const data = inputs.stabilization?.get(s.id)
      if (!data || data.times.length === 0) return undefined
      let idx = 0
      for (let i = 0; i < data.times.length; i++) {
        if (data.times[i] <= posInSeg) idx = i
        else break
      }
      return { dx: data.dx[idx] ?? 0, dy: data.dy[idx] ?? 0 }
    }

    /**
     * Music sync (gain updated EVERY tick): volume keyframes + fades
     * (musicVolumeAt), ducking with smoothing (duckFactorAt, lerped
     * 0.2/tick so the gain never pumps), normalization, mute/solo.
     * Shared by the video export and the audio-only export.
     */
    const syncMusic = (timelinePos: number): void => {
      const anySolo = edit.music.some((m) => m.solo)
      for (const node of musicNodes) {
        const track = edit.music.find((m) => m.id === node.trackId)
        if (!track) continue
        const local = timelinePos - track.start
        const targetDuck = duckFactorAt(edit, timelinePos, track.id)
        node.currentDuck += (targetDuck - node.currentDuck) * 0.2
        const soloGain = anySolo && !track.solo ? 0 : 1
        node.gain.gain.value =
          musicVolumeAt(track, local) *
          crossfadeFactor(track, edit, local) *
          node.currentDuck *
          node.normalizeFactor *
          soloGain
        const inside = timelinePos >= track.start && timelinePos < track.start + track.duration
        if (inside && soloGain > 0) {
          // Combined rate (audio speed × voice effect): the element
          // advances rate× faster, so seek to sourceOffset + elapsed * rate.
          const want = track.sourceOffset + local * node.rate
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
    }

    const { mimeType, container } = pickMimeType()
    // Audio-only export (round 4, item 46): record the audio stream
    // only — no canvas, no video track. The outcome blob is audio
    // (mimeType from the recorder, container reported honestly).
    if (audioOnly) {
      if (!streamDest || streamDest.stream.getAudioTracks().length === 0) {
        return {
          ok: false,
          cancelled: false,
          error: 'Audio-only export needs audio — the timeline has no audible track.',
        }
      }
      const audioMime = pickAudioMimeType()
      recorder = audioMime
        ? new MediaRecorder(streamDest.stream, { mimeType: audioMime, audioBitsPerSecond: 128_000 })
        : new MediaRecorder(streamDest.stream, { audioBitsPerSecond: 128_000 })
      const audioChunks: Blob[] = []
      const audioStopped = new Promise<void>((resolve) => {
        recorder?.addEventListener('stop', () => resolve())
      })
      recorder.addEventListener('dataavailable', (e) => {
        if (e.data.size > 0) audioChunks.push(e.data)
      })
      recorder.start(250)
      // Drive the timeline with a wall clock: there is no canvas, so
      // the music sync below is the only clock. The video element is
      // played (through the graph, so its own audio is recorded) and
      // re-seeked each tick to the current segment's source time, so
      // splits/speeds stay in sync with the wall clock.
      const audioStartedAt = performance.now()
      const audioDeadline = audioStartedAt + (total + 60) * 1000
      void video.play().catch(() => undefined)
      const audioOutcome = await new Promise<EditorExportOutcome>((resolve) => {
        const tick = () => {
          if (isCancelled()) {
            resolve({ ok: false, cancelled: true })
            return
          }
          if (performance.now() > audioDeadline) {
            resolve({ ok: false, cancelled: false, error: 'Export timed out.' })
            return
          }
          const timelinePos = Math.min(total, (performance.now() - audioStartedAt) / 1000)
          const at = segmentAt(edit, timelinePos)
          if (at) {
            const posInSeg = Math.max(0, timelinePos - segmentTimelineStart(edit, at.index))
            if (videoGain) videoGain.gain.value = at.segment.reversed ? 0 : at.segment.volume
            if (isFrozenSegment(at.segment)) {
              void video.pause()
            } else if (!at.segment.reversed) {
              video.playbackRate = segmentSpeedAt(at.segment, posInSeg)
              const want = segmentSourceAt(at.segment, posInSeg)
              if (!video.seeking && Math.abs(video.currentTime - want) > 0.15) {
                video.currentTime = want
              }
              if (video.paused) void video.play().catch(() => undefined)
            } else {
              void video.pause()
            }
          }
          syncMusic(timelinePos)
          onProgress(timelinePos, total)
          if (timelinePos >= total - 0.02) {
            resolve({ ok: true, blob: new Blob([], { type: audioMime || 'audio/webm' }), mimeType: audioMime || 'audio/webm', container, seconds: total })
            return
          }
          raf = requestAnimationFrame(tick)
        }
        raf = requestAnimationFrame(tick)
      })
      if (recorder.state !== 'inactive') {
        recorder.stop()
        await audioStopped
      }
      cancelAnimationFrame(raf)
      for (const node of musicNodes) node.el.pause()
      if (audioCtx) void audioCtx.close()
      if (!audioOutcome.ok) return audioOutcome
      const audioBlob = new Blob(audioChunks, { type: audioMime || 'audio/webm' })
      if (audioBlob.size === 0) {
        return { ok: false, cancelled: false, error: 'Export finished but the recording was empty.' }
      }
      return { ok: true, blob: audioBlob, mimeType: audioBlob.type, container, seconds: total, grade: null, flattenedNested: flat.flattened }
    }

    const canvasStream = canvas.captureStream(exportFps)
    const combined = new MediaStream([
      ...canvasStream.getVideoTracks(),
      ...(streamDest ? streamDest.stream.getAudioTracks() : []),
    ])
    recorder = mimeType
      ? new MediaRecorder(combined, { mimeType, videoBitsPerSecond })
      : new MediaRecorder(combined, { videoBitsPerSecond })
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
    /** Wall-clock entry time of the active reversed segment, if any. */
    let reversedEnteredAt: number | null = null
    /** Transition snapshot of the previous segment's last frame. */
    let transitionSnapshot: HTMLCanvasElement | null = null
    /** Segment index the snapshot belongs to (the incoming segment). */
    let transitionSnapshotForIndex = -1

    /** Last fully composed export frame, re-drawn while a reversed
     * segment is seeking so the video track stays full-length. */
    let lastFrameCanvas: HTMLCanvasElement | null = null

    /** Background-removal mask cache. The module's mask canvas is reused
     * across calls, so we keep our own copy (drawn synchronously when a
     * segmentation resolves) and never hold its reference. Masks are
     * requested at most ~10/s, keyed by the video clock — the export
     * draws the latest mask while a newer one is in flight, exactly
     * like the preview does. */
    let bgMaskCanvas: HTMLCanvasElement | null = null
    let bgMaskKey = -1
    let bgMaskPending = false
    const updateBgMask = (s: VideoSegment, v: HTMLVideoElement): DrawFrameOptions | undefined => {
      if (!s.removeBackground || (s.bgMode ?? 'off') === 'off') return undefined
      const key = Math.round(v.currentTime * 10)
      if (key !== bgMaskKey && !bgMaskPending) {
        bgMaskPending = true
        void segmentPersonFrame(v, size.width, size.height)
          .then((mask) => {
            bgMaskPending = false
            if (!mask) return
            if (!bgMaskCanvas) {
              bgMaskCanvas = document.createElement('canvas')
              bgMaskCanvas.width = size.width
              bgMaskCanvas.height = size.height
            }
            const mctx = bgMaskCanvas.getContext('2d')
            if (!mctx) return
            mctx.clearRect(0, 0, size.width, size.height)
            mctx.drawImage(mask, 0, 0, size.width, size.height)
            bgMaskKey = key
          })
          .catch(() => {
            bgMaskPending = false
          })
      }
      if (!bgMaskCanvas || bgMaskKey < 0) return undefined
      return { bgMask: bgMaskCanvas, bgMode: s.bgMode, bgColor: s.bgColor }
    }

    const finish = (outcome: EditorExportOutcome): EditorExportOutcome => {
      finished = true
      return outcome
    }

    /** Clamp a seek target just inside the file. Seeking to exactly
     * `video.duration` never settles in some Chromium builds, and a
     * reversed segment's entry seek targets sourceEnd — which IS the
     * file duration when the last piece is reversed — so the whole
     * reversed tail would come out as one held frame. */
    const clampSeekTarget = (t: number): number => {
      if (Number.isFinite(video.duration) && video.duration > 0.1) {
        return Math.min(t, video.duration - 0.05)
      }
      return t
    }

    /** Start (or restart) segment `index`: seek + play, hold a freeze, or step a reversed segment backwards. */
    const enterSegment = (index: number): void => {
      activeSegmentIndex = index
      const s = edit.segments[index]
      // Reversed segments are muted: audio reversal is not supported
      // in this browser export (round 3, §7).
      if (videoGain) videoGain.gain.value = s.reversed ? 0 : s.volume
      if (isFrozenSegment(s)) {
        freezeEnteredAt = performance.now()
        reversedEnteredAt = null
        void video.pause()
        if (Math.abs(video.currentTime - s.sourceStart) > 0.05) {
          video.currentTime = s.sourceStart
        }
      } else if (s.reversed) {
        reversedEnteredAt = performance.now()
        freezeEnteredAt = null
        void video.pause()
        const startSrc = clampSeekTarget(segmentSourceAt(s, 0))
        if (Math.abs(video.currentTime - startSrc) > 0.05) {
          video.currentTime = startSrc
        }
      } else {
        freezeEnteredAt = null
        reversedEnteredAt = null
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
        // Start the first segment (unless split-screen drives the clock).
        if (activeSegmentIndex < 0 && !splitActive) enterSegment(0)
        let seg = edit.segments[Math.max(0, activeSegmentIndex)]
        let segStart = segmentTimelineStart(edit, Math.max(0, activeSegmentIndex))
        let segLen = segmentTimelineLength(seg)
        let timelinePos: number
        if (splitActive) {
          // Split-screen: wall-clock timeline; both halves are
          // seek-driven from their own video elements (paused).
          if (activeSegmentIndex < 0) {
            activeSegmentIndex = 0
            if (videoGain) videoGain.gain.value = edit.segments[0].volume
            void video.pause()
            if (splitVideo) void splitVideo.pause()
          }
          seg = edit.segments[0]
          segStart = 0
          segLen = segmentTimelineLength(seg)
          timelinePos = Math.min(total, (now - startedAt) / 1000)
          const pos0 = Math.max(0, Math.min(segLen, timelinePos))
          const want0 = segmentSourceAt(seg, pos0)
          if (!video.seeking && Math.abs(video.currentTime - want0) > 0.08) {
            video.currentTime = want0
          }
          if (splitVideo) {
            const seg1 = edit.segments[1]
            const len1 = segmentTimelineLength(seg1)
            const pos1 = Math.max(0, Math.min(len1, timelinePos))
            const want1 = segmentSourceAt(seg1, pos1)
            if (!splitVideo.seeking && Math.abs(splitVideo.currentTime - want1) > 0.08) {
              splitVideo.currentTime = want1
            }
          }
        } else if (seg.reversed) {
          // Reversed: driven by the VIDEO clock, not the wall clock.
          // The entry seek to the segment's far end (sourceEnd) can
          // take longer than the segment's wall-clock life on
          // software decode — a single-keyframe VP9 file re-decodes
          // from the start on every seek — and a wall-clock deadline
          // drops the whole segment as one frozen frame (the Bug-1
          // re-verification proved it: 35 identical frames, source
          // stuck at 1.40 s, no reversed frame ever drawn). Driving
          // by the clock makes the export wait for the picture
          // instead: the timeline only advances as reversed frames
          // settle, so the reversed motion is real and the duration
          // stays correct. The export runs slower in that case; the
          // deadline (total + 60 s) still caps it.
          if (reversedEnteredAt === null) {
            reversedEnteredAt = now
            void video.pause()
            const startSrc = clampSeekTarget(segmentSourceAt(seg, 0))
            if (Math.abs(video.currentTime - startSrc) > 0.05) {
              video.currentTime = startSrc
            }
          }
          const videoTime = video.currentTime
          // Before the entry seek settles, the clock still shows the
          // previous segment's position (below sourceStart) — the
          // mirror math would map that to the segment END and end the
          // export early. Hold at the segment start until the entry
          // seek lands.
          const entered = videoTime >= seg.sourceStart - 0.05
          timelinePos = entered
            ? segStart + segmentPosFromSource(seg, Math.max(0, videoTime - seg.sourceStart))
            : segStart
          if (entered && !video.seeking && (videoTime <= seg.sourceStart + 0.03 || timelinePos >= segStart + segLen)) {
            if (activeSegmentIndex + 1 < edit.segments.length) {
              transitionSnapshot = captureVideoFrame(video, seg)
              transitionSnapshotForIndex = activeSegmentIndex + 1
              enterSegment(activeSegmentIndex + 1)
              seg = edit.segments[activeSegmentIndex]
              segStart = segmentTimelineStart(edit, activeSegmentIndex)
              segLen = segmentTimelineLength(seg)
              timelinePos = segStart
            } else {
              timelinePos = total
            }
          }
          // NOTE: the next backwards step-seek is issued AFTER the
          // draw (end of the tick), so the freshly settled frame is
          // actually shown before we seek away from it.
        } else if (isFrozenSegment(seg)) {
          // Wall-clock driven: frozen holds sourceStart while the
          // playhead advances by wall-clock time.
          let enteredAt = freezeEnteredAt
          if (enteredAt === null) {
            enteredAt = now
            freezeEnteredAt = now
            void video.pause()
            if (Math.abs(video.currentTime - seg.sourceStart) > 0.05) {
              video.currentTime = seg.sourceStart
            }
          }
          const elapsed = (now - enteredAt) / 1000
          if (elapsed >= seg.freezeSeconds) {
            if (activeSegmentIndex + 1 < edit.segments.length) {
              transitionSnapshot = captureVideoFrame(video, seg)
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
              transitionSnapshot = captureVideoFrame(video, seg)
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
        if (!splitActive && video.paused && !isFrozenSegment(seg) && !seg.reversed && timelinePos < total - 0.01) {
          void video.play().catch(() => undefined)
        }
        const posInSeg = Math.max(0, timelinePos - segStart)

        // Playback rate follows the speed curve, per frame.
        // Frozen and reversed segments stay paused (wall-clock driven).
        if (!isFrozenSegment(seg) && !seg.reversed) {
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
        // Split-screen renders both halves through drawSplitScreen;
        // otherwise the single segment goes through drawVideoFrame.
        if (splitActive) {
          drawSplitScreen(ctx, video, edit, timelinePos, { width: size.width, height: size.height }, {
            secondVideo: splitVideo ?? undefined,
          })
        } else if (seg.reversed && video.seeking) {
          // Reversed segments: while a seek is in flight, re-draw the
          // last composed frame instead of skipping the tick —
          // captureStream only emits a frame when the canvas is
          // painted, so skipping ticks would leave the exported video
          // track shorter than the audio.
          if (lastFrameCanvas) ctx.drawImage(lastFrameCanvas, 0, 0)
          else {
            ctx.fillStyle = '#000'
            ctx.fillRect(0, 0, size.width, size.height)
          }
        } else {
          // Background removal for this frame (throttled mask, cached —
          // the first frames of a segment draw unmasked until the first
          // mask resolves, then every frame uses the latest mask).
          // Canvas background + stabilization ride the same options.
          // Round 5, item 12: when the B angle is active the B element
          // is the picture (seek-driven, paused); the clock stays on A.
          let drawVideo = video
          if (camVideoB && camAngleAt(edit, timelinePos) === 'b') {
            drawVideo = camVideoB
            const wantSrc = segmentSourceAt(seg, posInSeg)
            if (!drawVideo.seeking && Math.abs(drawVideo.currentTime - wantSrc) > 0.08) {
              drawVideo.currentTime = wantSrc
            }
          }
          const frameOpts: DrawFrameOptions = {
            ...(updateBgMask(seg, drawVideo) ?? {}),
            canvasBg: edit.canvasBg ?? { mode: 'black', color: '#000000' },
            bgImage: bgImage ?? null,
            stabilizeOffset: stabilizationOffsetFor(seg, posInSeg),
            cutoutBgImage: bgImageElements.get(seg.id) ?? null,
          }
          drawVideoFrame(ctx, drawVideo, seg, posInSeg, segLen, size.width, size.height, frameTransition, frameOpts)
        }

        // --- text overlays (shared helper — same math as the preview)
        for (const text of edit.texts) {
          drawTextOverlay(ctx, text, timelinePos, size.width, size.height)
        }
        // --- stickers (shared helper — same math as the preview)
        for (const sticker of edit.stickers) {
          drawStickerOverlay(ctx, sticker, timelinePos, size.width, size.height, edit.texts)
        }
        // --- shape overlays (round 4, item 49)
        for (const shape of edit.shapes ?? []) {
          if (timelinePos < shape.start || timelinePos >= shape.start + shape.duration) continue
          drawShapeOverlay(ctx, shape, size.width, size.height, timelinePos - shape.start)
        }
        // --- picture-in-picture (both overlay tracks, same rules)
        const drawPipTrack = (pips: PipOverlay[]): void => {
          for (const pip of pips) {
            if (timelinePos < pip.start || timelinePos >= pip.start + pip.duration) continue
            const node = pipNodes.find((n) => n.overlayId === pip.id)
            if (!node || node.el.readyState < 2) continue
            const el = node.el
            const want = timelinePos - pip.start
            if (el.paused) void el.play().catch(() => undefined)
            else if (Math.abs(el.currentTime - want) > 0.4) el.currentTime = want
            drawPipOverlay(ctx, el, pip, timelinePos, size.width, size.height)
          }
        }
        drawPipTrack(edit.pips)
        drawPipTrack(edit.pips2 ?? [])
        // --- round 5: colour grade + adjustment layers on the composed
        // frame (LUT + curves + HSL in one pass, then the layer).
        const gradeResult = applyFrameGradeToCanvas(canvas, edit, timelinePos)
        if (gradeResult) lastGradeResult = gradeResult
        // Snapshot the composed frame (video + overlays) so a reversed
        // seek can re-draw it while the video element settles — see
        // the reversed branch above.
        if (!lastFrameCanvas) {
          lastFrameCanvas = document.createElement('canvas')
          lastFrameCanvas.width = size.width
          lastFrameCanvas.height = size.height
        }
        const lctx = lastFrameCanvas.getContext('2d')
        if (lctx) lctx.drawImage(canvas, 0, 0)
        // --- music sync (gain updated EVERY frame; shared helper)
        syncMusic(timelinePos)

        onProgress(Math.min(total, timelinePos), total)

        // --- end of timeline? Timeline-based, so frozen segments end
        // correctly; the video-clock fallback only applies to the last
        // non-frozen segment if its clock stops just short of the end.
        const ended =
          // A reversed last segment must not end while its entry
          // seek is still in flight: before the seek lands, the
          // clock can already sit at/above sourceStart (notably when
          // sourceStart is ~0), and the mirror math would map that
          // to the segment END and end the export before any reversed
          // frame is drawn.
          (timelinePos >= total - 0.02 && !(seg.reversed && video.seeking)) ||
          (activeSegmentIndex === edit.segments.length - 1 &&
            !isFrozenSegment(seg) &&
            !seg.reversed &&
            video.currentTime >= (seg?.sourceEnd ?? 0) - 0.05)
        if (ended) {
          void video.pause()
          if (splitVideo) void splitVideo.pause()
          if (camVideoB) void camVideoB.pause()
          for (const node of musicNodes) node.el.pause()
          for (const node of pipNodes) node.el.pause()
          resolve(finish({ ok: true, blob: new Blob([], { type: mimeType }), mimeType, container, seconds: total, grade: lastGradeResult, flattenedNested: flat.flattened }))
          return
        }
        // Reversed step-seek (AFTER the draw): step the video
        // backwards by one output frame's worth of timeline, so the
        // next settled frame is the next reversed frame. Issuing it
        // here — after the freshly settled frame was drawn — is what
        // makes the tail show real reversed motion instead of one
        // held frame: a seek issued before the draw leaves the video
        // `seeking` on every tick and drawVideoFrame never runs.
        if (seg.reversed && !video.seeking && timelinePos < total - 0.01) {
          const posInSeg = Math.max(0, timelinePos - segStart)
          const nextSrc = clampSeekTarget(segmentSourceAt(seg, Math.min(segLen, posInSeg + 1 / exportFps)))
          if (Math.abs(video.currentTime - nextSrc) > 0.01) {
            video.currentTime = nextSrc
          }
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
    return { ok: true, blob, mimeType: blob.type, container, seconds: total, grade: lastGradeResult, flattenedNested: flat.flattened }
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



/**
 * Batch export (round 5, item 51): export every piece as a separate
 * file by running the normal export loop once per segment. Sequential
 * (one render at a time). A failed piece is reported, not fatal —
 * the rest still export.
 */
export interface BatchExportPieceResult {
  index: number
  ok: boolean
  blob?: Blob
  mimeType?: string
  error?: string
}

export async function batchExportPieces(
  inputs: EditorExportInputs,
  onPiece?: (index: number, total: number) => void,
): Promise<BatchExportPieceResult[]> {
  const results: BatchExportPieceResult[] = []
  const count = inputs.edit.segments.length
  for (let i = 0; i < count; i++) {
    onPiece?.(i, count)
    const pieceEdit: EditorEdit = {
      ...inputs.edit,
      segments: [inputs.edit.segments[i]],
    }
    const result = await renderEditorExport({ ...inputs, edit: pieceEdit })
    if (result.ok) {
      results.push({ index: i, ok: true, blob: result.blob, mimeType: result.mimeType })
    } else if (result.cancelled) {
      results.push({ index: i, ok: false, error: 'Cancelled.' })
    } else {
      results.push({ index: i, ok: false, error: result.error })
    }
  }
  return results
}

export interface GifExportOptions {
  /** Frames per second (default 10 — the GIF honest limit). */
  fps?: number
  /** Max output width in px (default 320). */
  maxWidth?: number
  /** Max total duration in seconds (default 10). */
  maxSeconds?: number
}

export type GifExportOutcome =
  | { ok: true; blob: Blob }
  | { ok: false; error: string }

/**
 * GIF export (round 5, item 50): a seek-driven frame loop over one
 * segment that reuses the shared draw helpers (drawVideoFrame +
 * text/sticker/shape overlays + the grade pass), so the GIF shows the
 * same frame as the preview. No audio. Honest limits: low fps, small
 * size, short clips (see `gifEncodeLimits`).
 */
export async function exportSegmentAsGif(
  inputs: EditorExportInputs,
  segmentIndex: number,
  options?: GifExportOptions,
): Promise<GifExportOutcome> {
  const flat = flattenEdit(inputs.edit)
  const edit = flat.edit
  const seg = edit.segments[segmentIndex]
  if (!seg) return { ok: false, error: 'No such piece.' }
  const fps = Math.max(1, Math.min(10, options?.fps ?? 10))
  const maxSeconds = options?.maxSeconds ?? 10
  const segLen = segmentTimelineLength(seg)
  if (segLen <= 0) return { ok: false, error: 'That piece is empty.' }
  if (segLen > maxSeconds) {
    return { ok: false, error: `GIF export is limited to ${maxSeconds}s — this piece is ${segLen.toFixed(1)}s.` }
  }
  const sourceUrl = URL.createObjectURL(inputs.sourceFile)
  try {
    const video = (await loadMedia(sourceUrl, 'video')) as HTMLVideoElement
    video.playsInline = true
    const size = outputSize(
      edit.ratio,
      inputs.resolution ?? (typeof inputs.quality === 'number' ? inputs.quality : 720),
      video.videoWidth,
      video.videoHeight,
    )
    const canvas = document.createElement('canvas')
    canvas.width = size.width
    canvas.height = size.height
    const ctx = canvas.getContext('2d')
    if (!ctx) return { ok: false, error: 'Could not create the GIF canvas.' }
    const frameCount = Math.max(1, Math.floor(segLen * fps))
    const frames: { canvas: HTMLCanvasElement; delayMs: number }[] = []
    const seekTo = (t: number): Promise<void> =>
      new Promise((resolve) => {
        let done = false
        const finish = () => {
          if (done) return
          done = true
          video.removeEventListener('seeked', finish)
          resolve()
        }
        video.addEventListener('seeked', finish)
        video.currentTime = Math.max(0, Math.min((video.duration || 1) - 0.05, t))
        setTimeout(finish, 2000)
      })
    for (let f = 0; f < frameCount; f++) {
      if (inputs.isCancelled()) return { ok: false, error: 'Cancelled.' }
      const posInSeg = f / fps
      const timelinePos = segmentTimelineStart(edit, segmentIndex) + posInSeg
      await seekTo(segmentSourceAt(seg, posInSeg))
      if (video.readyState < 2) continue
      drawVideoFrame(ctx, video, seg, posInSeg, segLen, size.width, size.height, undefined, {
        canvasBg: edit.canvasBg ?? { mode: 'black', color: '#000000' },
      })
      for (const text of edit.texts) {
        drawTextOverlay(ctx, text, timelinePos, size.width, size.height)
      }
      for (const sticker of edit.stickers) {
        drawStickerOverlay(ctx, sticker, timelinePos, size.width, size.height, edit.texts)
      }
      for (const shape of edit.shapes ?? []) {
        if (timelinePos < shape.start || timelinePos >= shape.start + shape.duration) continue
        drawShapeOverlay(ctx, shape, size.width, size.height, timelinePos - shape.start)
      }
      applyFrameGradeToCanvas(canvas, edit, timelinePos)
      const snap = document.createElement('canvas')
      snap.width = size.width
      snap.height = size.height
      const sctx = snap.getContext('2d')
      if (!sctx) return { ok: false, error: 'Could not capture a GIF frame.' }
      sctx.drawImage(canvas, 0, 0)
      frames.push({ canvas: snap, delayMs: 1000 / fps })
      inputs.onProgress(posInSeg, segLen)
    }
    if (frames.length === 0) return { ok: false, error: 'No frames could be rendered for the GIF.' }
    const blob = encodeGif(frames, {
      maxWidth: options?.maxWidth,
      maxFps: fps,
      maxSeconds,
    })
    return { ok: true, blob }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'GIF export failed.' }
  } finally {
    URL.revokeObjectURL(sourceUrl)
  }
}



/**
 * Poster frame (round 4, item 60): capture one frame of `file` at
 * `timeSeconds` as a JPEG blob (long edge `maxEdge`, default 720).
 * Returns null when the file cannot be loaded or the seek never
 * settles — the caller shows an honest error, never a black image
 * passed off as a poster.
 */
export async function capturePosterFrame(
  file: File,
  timeSeconds: number,
  maxEdge = 720,
): Promise<Blob | null> {
  const url = URL.createObjectURL(file)
  try {
    const video = (await loadMedia(url, 'video')) as HTMLVideoElement
    const duration = video.duration
    const t = Number.isFinite(duration) && duration > 0
      ? Math.max(0, Math.min(duration - 0.05, timeSeconds))
      : Math.max(0, timeSeconds)
    await new Promise<void>((resolve) => {
      let done = false
      const finish = () => {
        if (done) return
        done = true
        video.removeEventListener('seeked', finish)
        resolve()
      }
      video.addEventListener('seeked', finish)
      video.currentTime = t
      setTimeout(finish, 3000)
    })
    if (video.readyState < 2 || video.videoWidth < 1) return null
    const scale = Math.min(1, maxEdge / Math.max(video.videoWidth, video.videoHeight))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(2, Math.round((video.videoWidth * scale) / 2) * 2)
    canvas.height = Math.max(2, Math.round((video.videoHeight * scale) / 2) * 2)
    const ctx = canvas.getContext('2d')
    if (!ctx) return null
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height)
    return await new Promise<Blob | null>((resolve) => {
      canvas.toBlob((blob) => resolve(blob), 'image/jpeg', 0.9)
    })
  } catch {
    return null
  } finally {
    URL.revokeObjectURL(url)
  }
}
