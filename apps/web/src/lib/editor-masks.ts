/**
 * Studio Editor — advanced masks (round 5, item 3).
 *
 * A freeform polygon mask (points in 0..1 of the frame), with feather
 * (soft edge, px at the output size), invert, and position keyframes
 * (the polygon itself moves — each keyframe carries the full point
 * list, so the point count must stay the same across keyframes).
 *
 * `applyAdvancedMask(ctx, mask, w, h, draw, t01)` is the shared
 * helper: preview and export call it with the same arguments, so the
 * masked frame is identical in both. Feather == 0 uses a canvas clip
 * path (cheap, per-frame); feather > 0 renders to an offscreen canvas
 * and composites through a blurred mask (slower, only when asked for).
 */

export interface MaskPoint {
  /** 0..1 of the frame width. */
  x: number
  /** 0..1 of the frame height. */
  y: number
}

export interface MaskKeyframe {
  /** 0..1 of the masked item's own duration. */
  t: number
  points: MaskPoint[]
}

export interface AdvancedMask {
  kind: 'polygon'
  /** Polygon points, 0..1 of the frame. At least 3 for a real mask. */
  points: MaskPoint[]
  /** Feather in px at the output size, 0..40. */
  feather: number
  /** Invert: mask everything OUTSIDE the polygon instead. */
  invert: boolean
  /** Position keyframes (same point count as `points`). */
  keyframes?: MaskKeyframe[]
}

export const DEFAULT_ADVANCED_MASK: AdvancedMask = {
  kind: 'polygon',
  points: [
    { x: 0.2, y: 0.2 },
    { x: 0.8, y: 0.2 },
    { x: 0.8, y: 0.8 },
    { x: 0.2, y: 0.8 },
  ],
  feather: 0,
  invert: false,
  keyframes: [],
}

function clampPoint(p: MaskPoint): MaskPoint {
  return {
    x: Math.max(0, Math.min(1, p.x)),
    y: Math.max(0, Math.min(1, p.y)),
  }
}

/** Sanitise a mask (clamped points, feather 0..40); null when unusable. */
export function normaliseAdvancedMask(mask: AdvancedMask | null | undefined): AdvancedMask | null {
  if (!mask || mask.kind !== 'polygon') return null
  if (!Array.isArray(mask.points) || mask.points.length < 3) return null
  const points = mask.points.map(clampPoint)
  const keyframes = (mask.keyframes ?? [])
    .filter(
      (k): k is MaskKeyframe =>
        !!k &&
        typeof k.t === 'number' &&
        Array.isArray(k.points) &&
        k.points.length === points.length,
    )
    .map((k) => ({
      t: Math.max(0, Math.min(1, k.t)),
      points: k.points.map(clampPoint),
    }))
    .sort((a, b) => a.t - b.t)
  return {
    kind: 'polygon',
    points,
    feather: Math.max(0, Math.min(40, mask.feather ?? 0)),
    invert: mask.invert === true,
    keyframes,
  }
}

/**
 * Polygon points at normalised time t01: keyframe interpolation when
 * keyframes exist (same point count, lerped per point), else the base
 * points.
 */
export function maskPointsAt(mask: AdvancedMask, t01: number): MaskPoint[] {
  const norm = normaliseAdvancedMask(mask)
  if (!norm) return []
  const keys = norm.keyframes ?? []
  if (keys.length === 0) return norm.points
  const t = Math.max(0, Math.min(1, t01))
  const first = keys[0]
  if (t <= first.t) {
    if (first.t <= 0) return first.points
    return norm.points.map((p, i) => ({
      x: p.x + ((first.points[i].x - p.x) * t) / first.t,
      y: p.y + ((first.points[i].y - p.y) * t) / first.t,
    }))
  }
  for (let i = 0; i < keys.length - 1; i++) {
    const a = keys[i]
    const b = keys[i + 1]
    if (t <= b.t) {
      const f = b.t <= a.t ? 1 : (t - a.t) / (b.t - a.t)
      return a.points.map((p, j) => ({
        x: p.x + (b.points[j].x - p.x) * f,
        y: p.y + (b.points[j].y - p.y) * f,
      }))
    }
  }
  return keys[keys.length - 1].points
}

/** Build the polygon path on `ctx` (points are 0..1 of w/h). */
export function advancedMaskPath(
  ctx: CanvasRenderingContext2D,
  points: MaskPoint[],
  w: number,
  h: number,
): void {
  if (points.length < 3) return
  ctx.beginPath()
  ctx.moveTo(points[0].x * w, points[0].y * h)
  for (let i = 1; i < points.length; i++) {
    ctx.lineTo(points[i].x * w, points[i].y * h)
  }
  ctx.closePath()
}

/**
 * Draw `draw(targetCtx)` masked by `mask` into `ctx` (w×h).
 * `t01` is the masked item's normalised time (for mask keyframes).
 * No-op (draws unmasked) when the mask is unusable.
 */
export function applyAdvancedMask(
  ctx: CanvasRenderingContext2D,
  mask: AdvancedMask,
  w: number,
  h: number,
  draw: (targetCtx: CanvasRenderingContext2D) => void,
  t01 = 0,
): void {
  const norm = normaliseAdvancedMask(mask)
  if (!norm || w <= 0 || h <= 0) {
    draw(ctx)
    return
  }
  const points = maskPointsAt(norm, t01)
  if (points.length < 3) {
    draw(ctx)
    return
  }
  if (norm.feather <= 0) {
    ctx.save()
    if (norm.invert) {
      // Inverse clip: outer rect + polygon with 'evenodd'.
      ctx.beginPath()
      ctx.rect(0, 0, w, h)
      advancedMaskPath(ctx, points, w, h)
      ctx.clip('evenodd')
    } else {
      advancedMaskPath(ctx, points, w, h)
      ctx.clip()
    }
    draw(ctx)
    ctx.restore()
    return
  }
  // Feathered: render the content offscreen, build a blurred mask
  // canvas, composite with destination-in (or destination-out when
  // inverted), then draw the result back.
  const off = document.createElement('canvas')
  off.width = Math.max(1, Math.round(w))
  off.height = Math.max(1, Math.round(h))
  const octx = off.getContext('2d')
  if (!octx) {
    draw(ctx)
    return
  }
  draw(octx)
  const maskCanvas = document.createElement('canvas')
  maskCanvas.width = off.width
  maskCanvas.height = off.height
  const mctx = maskCanvas.getContext('2d')
  if (!mctx) {
    ctx.drawImage(off, 0, 0, w, h)
    return
  }
  mctx.fillStyle = '#ffffff'
  advancedMaskPath(mctx, points, off.width, off.height)
  mctx.fill()
  if (norm.invert) {
    // Inverted mask: white everywhere, polygon cut out.
    mctx.clearRect(0, 0, off.width, off.height)
    mctx.fillStyle = '#ffffff'
    mctx.fillRect(0, 0, off.width, off.height)
    mctx.globalCompositeOperation = 'destination-out'
    advancedMaskPath(mctx, points, off.width, off.height)
    mctx.fill()
    mctx.globalCompositeOperation = 'source-over'
  }
  // Blur the mask edges for the feather.
  const blurred = document.createElement('canvas')
  blurred.width = off.width
  blurred.height = off.height
  const bctx = blurred.getContext('2d')
  if (!bctx) {
    ctx.drawImage(off, 0, 0, w, h)
    return
  }
  bctx.filter = `blur(${norm.feather.toFixed(1)}px)`
  bctx.drawImage(maskCanvas, 0, 0)
  bctx.filter = 'none'
  octx.globalCompositeOperation = 'destination-in'
  octx.drawImage(blurred, 0, 0)
  octx.globalCompositeOperation = 'source-over'
  ctx.drawImage(off, 0, 0, w, h)
}
