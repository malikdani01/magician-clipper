/**
 * Studio Editor — velocity / Bezier speed curves (round 5, item 2).
 *
 * A custom speed ramp is a list of control points {t, speed} where t is
 * 0..1 of the segment's timeline length and speed is a multiplier on the
 * segment's base speed (0.1..10). The curve through the points is a
 * Catmull-Rom spline (smooth, passes through every point), integrated
 * numerically so timeline time <-> source time stay exact inverses.
 *
 * When a segment has no velocityCurve the round-2 named speed curves
 * (constant / ramp-in / ramp-out / slow-mo) apply instead — this module
 * never changes their behaviour.
 */

export interface VelocityPoint {
  /** 0..1 of the segment's timeline length. */
  t: number
  /** Multiplier on the segment's base speed, 0.1..10. */
  speed: number
}

export interface BezierVelocityCurve {
  points: VelocityPoint[]
}

export const VELOCITY_SPEED_MIN = 0.1
export const VELOCITY_SPEED_MAX = 10

/** One flat 1x point — the identity curve (same as 'constant'). */
export const DEFAULT_VELOCITY_CURVE: BezierVelocityCurve = {
  points: [
    { t: 0, speed: 1 },
    { t: 1, speed: 1 },
  ],
}

/** Clamp + sort control points; at least two points, t in [0,1]. */
export function normaliseVelocityCurve(curve: BezierVelocityCurve | null | undefined): BezierVelocityCurve | null {
  if (!curve || !Array.isArray(curve.points) || curve.points.length < 2) return null
  const points = curve.points
    .filter((p) => p && Number.isFinite(p.t) && Number.isFinite(p.speed))
    .map((p) => ({
      t: Math.max(0, Math.min(1, p.t)),
      speed: Math.max(VELOCITY_SPEED_MIN, Math.min(VELOCITY_SPEED_MAX, p.speed)),
    }))
    .sort((a, b) => a.t - b.t)
  if (points.length < 2) return null
  // De-duplicate identical t values (keep the last).
  const deduped: VelocityPoint[] = []
  for (const p of points) {
    const last = deduped[deduped.length - 1]
    if (last && last.t === p.t) deduped[deduped.length - 1] = p
    else deduped.push(p)
  }
  if (deduped.length < 2) return null
  return { points: deduped }
}

/**
 * Speed multiplier at normalised timeline position t01, via a
 * Catmull-Rom spline through the control points. Outside the first /
 * last point the end values hold.
 */
export function velocityMultiplierAt(curve: BezierVelocityCurve, t01: number): number {
  const norm = normaliseVelocityCurve(curve)
  if (!norm) return 1
  const pts = norm.points
  const t = Math.max(0, Math.min(1, t01))
  if (t <= pts[0].t) return pts[0].speed
  if (t >= pts[pts.length - 1].t) return pts[pts.length - 1].speed
  let i = 0
  while (i < pts.length - 2 && t > pts[i + 1].t) i++
  const p0 = pts[Math.max(0, i - 1)]
  const p1 = pts[i]
  const p2 = pts[i + 1]
  const p3 = pts[Math.min(pts.length - 1, i + 2)]
  const span = p2.t - p1.t
  const u = span > 0 ? (t - p1.t) / span : 0
  const u2 = u * u
  const u3 = u2 * u
  // Catmull-Rom (uniform) interpolation of the speed values.
  const value =
    0.5 *
    (2 * p1.speed +
      (-p0.speed + p2.speed) * u +
      (2 * p0.speed - 5 * p1.speed + 4 * p2.speed - p3.speed) * u2 +
      (-p0.speed + 3 * p1.speed - 3 * p2.speed + p3.speed) * u3)
  return Math.max(VELOCITY_SPEED_MIN, Math.min(VELOCITY_SPEED_MAX, value))
}

const INTEGRATION_STEPS = 128

/** Sampled multipliers, one per integration step (shared by the helpers below). */
function sampledMultipliers(curve: BezierVelocityCurve): number[] {
  const out: number[] = []
  for (let i = 0; i <= INTEGRATION_STEPS; i++) {
    out.push(velocityMultiplierAt(curve, i / INTEGRATION_STEPS))
  }
  return out
}

/**
 * Mean speed multiplier over the whole segment (trapezoid integral).
 * Timeline length = sourceSpan / (baseSpeed * this).
 */
export function velocityAverageMultiplier(curve: BezierVelocityCurve): number {
  const samples = sampledMultipliers(curve)
  let sum = 0
  for (let i = 0; i < INTEGRATION_STEPS; i++) {
    sum += (samples[i] + samples[i + 1]) / 2
  }
  return sum / INTEGRATION_STEPS
}

/**
 * Source offset (seconds from sourceStart) at timeline position
 * `posInSeg` inside a segment of timeline length `segLen` whose source
 * span is `sourceSpan` and whose base speed is `baseSpeed`.
 */
export function velocitySourceOffset(
  curve: BezierVelocityCurve,
  baseSpeed: number,
  sourceSpan: number,
  posInSeg: number,
  segLen: number,
): number {
  if (segLen <= 0 || sourceSpan <= 0 || baseSpeed <= 0) return 0
  const norm = normaliseVelocityCurve(curve)
  if (!norm) return posInSeg * baseSpeed
  const u = Math.max(0, Math.min(1, posInSeg / segLen))
  const samples = sampledMultipliers(norm)
  const avg = velocityAverageMultiplier(norm)
  if (avg <= 0) return 0
  // Cumulative integral up to u (trapezoid), as a fraction of the total.
  const upto = u * INTEGRATION_STEPS
  const whole = Math.floor(upto)
  let cum = 0
  for (let i = 0; i < Math.min(whole, INTEGRATION_STEPS); i++) {
    cum += (samples[i] + samples[i + 1]) / 2
  }
  const frac = upto - whole
  if (whole < INTEGRATION_STEPS && frac > 0) {
    const a = samples[whole]
    const b = samples[whole + 1]
    cum += ((a + (a + (b - a) * frac)) / 2) * frac
  }
  const total = avg * INTEGRATION_STEPS
  return sourceSpan * (cum / total)
}

/**
 * Inverse of velocitySourceOffset: timeline position inside the segment
 * for a source offset from sourceStart. Bisection on the cumulative
 * integral (monotone because multipliers are positive).
 */
export function velocityPosFromSource(
  curve: BezierVelocityCurve,
  baseSpeed: number,
  sourceSpan: number,
  sourceOffset: number,
  segLen: number,
): number {
  if (segLen <= 0 || sourceSpan <= 0 || baseSpeed <= 0) return 0
  const target = Math.max(0, Math.min(sourceSpan, sourceOffset))
  let lo = 0
  let hi = segLen
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2
    const off = velocitySourceOffset(curve, baseSpeed, sourceSpan, mid, segLen)
    if (off < target) lo = mid
    else hi = mid
    if (hi - lo < 0.001) break
  }
  return (lo + hi) / 2
}
