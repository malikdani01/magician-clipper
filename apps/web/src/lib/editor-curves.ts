/**
 * Studio Editor — colour curves + HSL grading (round 5, items 18–19).
 *
 * Curves are per-channel control points (x = input 0..1, y = output
 * 0..1) compiled to 256-entry lookup tables; HSL is a per-band
 * hue/saturation/lightness adjustment (6 hue bands). Both feed the ONE
 * WebGL colour-grade pass in editor-luts.ts (`applyColourGrade`), so
 * LUT + curves + HSL are a single pass on the composited frame in
 * preview and export alike. The `*FilterString` helpers are the honest
 * CPU fallback used when no WebGL context exists (see editor-luts.ts).
 */

export interface CurvePoint {
  x: number
  y: number
}

export interface RGBCurves {
  r: CurvePoint[]
  g: CurvePoint[]
  b: CurvePoint[]
}

export const IDENTITY_CURVE_POINTS: CurvePoint[] = [
  { x: 0, y: 0 },
  { x: 1, y: 1 },
]

export const DEFAULT_RGB_CURVES: RGBCurves = {
  r: [...IDENTITY_CURVE_POINTS],
  g: [...IDENTITY_CURVE_POINTS],
  b: [...IDENTITY_CURVE_POINTS],
}

/** Clamp + sort curve points; at least the 0 and 1 anchors. */
export function normaliseCurvePoints(points: CurvePoint[] | undefined): CurvePoint[] {
  const raw = (points ?? []).filter(
    (p): p is CurvePoint =>
      !!p && Number.isFinite(p.x) && Number.isFinite(p.y),
  )
  const sorted = raw
    .map((p) => ({ x: Math.max(0, Math.min(1, p.x)), y: Math.max(0, Math.min(1, p.y)) }))
    .sort((a, b) => a.x - b.x)
  const deduped: CurvePoint[] = []
  for (const p of sorted) {
    const last = deduped[deduped.length - 1]
    if (last && last.x === p.x) deduped[deduped.length - 1] = p
    else deduped.push(p)
  }
  if (deduped.length === 0) return [...IDENTITY_CURVE_POINTS]
  if (deduped[0].x > 0) deduped.unshift({ x: 0, y: deduped[0].y })
  if (deduped[deduped.length - 1].x < 1) {
    deduped.push({ x: 1, y: deduped[deduped.length - 1].y })
  }
  return deduped
}

/** Piecewise-linear 256-entry lookup table for one channel's curve. */
export function curveTable(points: CurvePoint[] | undefined): Uint8Array {
  const pts = normaliseCurvePoints(points)
  const table = new Uint8Array(256)
  for (let i = 0; i < 256; i++) {
    const x = i / 255
    let y: number
    if (x <= pts[0].x) y = pts[0].y
    else if (x >= pts[pts.length - 1].x) y = pts[pts.length - 1].y
    else {
      let j = 0
      while (j < pts.length - 2 && x > pts[j + 1].x) j++
      const a = pts[j]
      const b = pts[j + 1]
      const f = b.x <= a.x ? 1 : (x - a.x) / (b.x - a.x)
      y = a.y + (b.y - a.y) * f
    }
    table[i] = Math.max(0, Math.min(255, Math.round(y * 255)))
  }
  return table
}

/** All three channel tables for an RGBCurves value. */
export function curvesTables(curves: RGBCurves | undefined): {
  r: Uint8Array
  g: Uint8Array
  b: Uint8Array
} {
  return {
    r: curveTable(curves?.r),
    g: curveTable(curves?.g),
    b: curveTable(curves?.b),
  }
}

export function curvesAreIdentity(curves: RGBCurves | undefined): boolean {
  if (!curves) return true
  for (const ch of [curves.r, curves.g, curves.b] as const) {
    const t = curveTable(ch)
    for (let i = 0; i < 256; i++) {
      if (t[i] !== i) return false
    }
  }
  return true
}

/**
 * Rough brightness/contrast/saturation deltas implied by the curves,
 * for the CPU fallback filter string. Estimated from the table's
 * midtone lift (brightness), endpoint slope (contrast) and the mean
 * per-channel deviation (saturation is not measurable from 1D curves,
 * so it is left at 1 — the fallback never invents saturation).
 */
export function curveFilterEstimate(curves: RGBCurves | undefined): {
  brightness: number
  contrast: number
} {
  if (!curves || curvesAreIdentity(curves)) return { brightness: 1, contrast: 1 }
  const tables = curvesTables(curves)
  let midSum = 0
  let slopeSum = 0
  for (const t of [tables.r, tables.g, tables.b] as const) {
    midSum += t[128] / 255
    slopeSum += (t[224] - t[32]) / 192
  }
  const mid = midSum / 3
  const slope = slopeSum / 3
  return {
    brightness: Math.max(0.5, Math.min(1.5, mid / 0.5)),
    contrast: Math.max(0.5, Math.min(1.5, slope)),
  }
}

// ---------------------------------------------------------------------------
// HSL (per-band hue / saturation / lightness)
// ---------------------------------------------------------------------------

export type HslBandId = 'red' | 'orange' | 'yellow' | 'green' | 'cyan' | 'blue' | 'magenta'

export const HSL_BANDS: { id: HslBandId; label: string; centerDeg: number }[] = [
  { id: 'red', label: 'Red', centerDeg: 0 },
  { id: 'orange', label: 'Orange', centerDeg: 30 },
  { id: 'yellow', label: 'Yellow', centerDeg: 60 },
  { id: 'green', label: 'Green', centerDeg: 120 },
  { id: 'cyan', label: 'Cyan', centerDeg: 180 },
  { id: 'blue', label: 'Blue', centerDeg: 240 },
  { id: 'magenta', label: 'Magenta', centerDeg: 300 },
]

export interface HslBandAdjust {
  /** Hue shift, -1..1 (±180°). */
  hue: number
  /** Saturation shift, -1..1. */
  saturation: number
  /** Lightness shift, -1..1. */
  lightness: number
}

export type HslAdjust = Record<HslBandId, HslBandAdjust>

const NEUTRAL_BAND: HslBandAdjust = { hue: 0, saturation: 0, lightness: 0 }

export const DEFAULT_HSL_ADJUST: HslAdjust = {
  red: { ...NEUTRAL_BAND },
  orange: { ...NEUTRAL_BAND },
  yellow: { ...NEUTRAL_BAND },
  green: { ...NEUTRAL_BAND },
  cyan: { ...NEUTRAL_BAND },
  blue: { ...NEUTRAL_BAND },
  magenta: { ...NEUTRAL_BAND },
}

export function normaliseHslAdjust(hsl: HslAdjust | undefined): HslAdjust {
  const out = { ...DEFAULT_HSL_ADJUST } as HslAdjust
  if (!hsl) return out
  for (const band of HSL_BANDS) {
    const b = hsl[band.id]
    if (!b) continue
    out[band.id] = {
      hue: Number.isFinite(b.hue) ? Math.max(-1, Math.min(1, b.hue)) : 0,
      saturation: Number.isFinite(b.saturation) ? Math.max(-1, Math.min(1, b.saturation)) : 0,
      lightness: Number.isFinite(b.lightness) ? Math.max(-1, Math.min(1, b.lightness)) : 0,
    }
  }
  return out
}

export function hslIsIdentity(hsl: HslAdjust | undefined): boolean {
  if (!hsl) return true
  return HSL_BANDS.every((band) => {
    const b = hsl[band.id]
    return !b || (b.hue === 0 && b.saturation === 0 && b.lightness === 0)
  })
}

/**
 * Global CSS-filter approximation of the HSL adjustment (CPU fallback
 * only): mean saturation -> saturate(), mean hue -> hue-rotate(),
 * mean lightness -> brightness(). Per-band detail is lost in the
 * fallback — the caller labels it as an approximation.
 */
export function hslFilterString(hsl: HslAdjust | undefined): string {
  if (!hsl || hslIsIdentity(hsl)) return 'none'
  const norm = normaliseHslAdjust(hsl)
  let hue = 0
  let sat = 0
  let light = 0
  for (const band of HSL_BANDS) {
    hue += norm[band.id].hue
    sat += norm[band.id].saturation
    light += norm[band.id].lightness
  }
  const parts: string[] = []
  const meanSat = sat / HSL_BANDS.length
  const meanLight = light / HSL_BANDS.length
  const meanHue = hue / HSL_BANDS.length
  if (meanSat !== 0) parts.push(`saturate(${(1 + meanSat).toFixed(3)})`)
  if (meanHue !== 0) parts.push(`hue-rotate(${(meanHue * 180).toFixed(1)}deg)`)
  if (meanLight !== 0) parts.push(`brightness(${(1 + meanLight * 0.5).toFixed(3)})`)
  return parts.length > 0 ? parts.join(' ') : 'none'
}

/** The whole colour grade: LUT id + curves + HSL (all optional). */
export interface ColourGradeSettings {
  /** Built-in LUT id or a custom LUT id (see editor-luts.ts); null = none. */
  lutId?: string | null
  curves?: RGBCurves
  hsl?: HslAdjust
}

export function gradeIsIdentity(grade: ColourGradeSettings | undefined): boolean {
  if (!grade) return true
  return !grade.lutId && curvesAreIdentity(grade.curves) && hslIsIdentity(grade.hsl)
}
