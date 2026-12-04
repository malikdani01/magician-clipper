/**
 * Studio Editor — scopes + peak meters (round 5, items 20 + 40).
 *
 * Pure functions the UI calls per frame: a histogram from a downscaled
 * copy of the preview canvas (`getImageData`, never the full frame),
 * a waveform from an AnalyserNode, and per-track peak meters
 * (one AnalyserNode per track in the preview/export audio graph).
 * Nothing here invents data — an empty canvas histograms to zeros and
 * a silent analyser reads 0.
 */

export interface HistogramData {
  /** 256 bins each, normalised so the tallest bin is 1. */
  r: number[]
  g: number[]
  b: number[]
  luma: number[]
}

/** Downscale `canvas` (max `maxDim` px) and bin its RGB + luma values. */
export function computeHistogram(
  canvas: HTMLCanvasElement,
  maxDim = 160,
): HistogramData {
  const empty: HistogramData = {
    r: new Array<number>(256).fill(0),
    g: new Array<number>(256).fill(0),
    b: new Array<number>(256).fill(0),
    luma: new Array<number>(256).fill(0),
  }
  if (!canvas || canvas.width < 1 || canvas.height < 1) return empty
  const scale = Math.min(1, maxDim / Math.max(canvas.width, canvas.height))
  const w = Math.max(1, Math.round(canvas.width * scale))
  const h = Math.max(1, Math.round(canvas.height * scale))
  const small = document.createElement('canvas')
  small.width = w
  small.height = h
  const sctx = small.getContext('2d')
  if (!sctx) return empty
  sctx.drawImage(canvas, 0, 0, w, h)
  let image: ImageData
  try {
    image = sctx.getImageData(0, 0, w, h)
  } catch {
    return empty
  }
  const data = image.data
  const counts = {
    r: new Array<number>(256).fill(0),
    g: new Array<number>(256).fill(0),
    b: new Array<number>(256).fill(0),
    luma: new Array<number>(256).fill(0),
  }
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i]
    const g = data[i + 1]
    const b = data[i + 2]
    counts.r[r]++
    counts.g[g]++
    counts.b[b]++
    counts.luma[Math.min(255, Math.round(0.2126 * r + 0.7152 * g + 0.0722 * b))]++
  }
  const peak = Math.max(1, ...counts.r, ...counts.g, ...counts.b, ...counts.luma)
  const norm = (arr: number[]): number[] => arr.map((v) => v / peak)
  return { r: norm(counts.r), g: norm(counts.g), b: norm(counts.b), luma: norm(counts.luma) }
}

/**
 * Create an AnalyserNode tapped off `source` (the analyser passes
 * audio through, so insert it between the source and its destination).
 * Returns the analyser; call `readPeakLevel` / `computeWaveform` per frame.
 */
export function attachAnalyser(
  source: AudioNode,
  audioCtx: AudioContext,
  fftSize = 512,
): AnalyserNode {
  const analyser = audioCtx.createAnalyser()
  analyser.fftSize = fftSize
  analyser.smoothingTimeConstant = 0.3
  source.connect(analyser)
  return analyser
}

/** Peak absolute sample in the analyser's current time-domain buffer (0..1). */
export function readPeakLevel(analyser: AnalyserNode): number {
  const buffer = new Float32Array(analyser.fftSize)
  analyser.getFloatTimeDomainData(buffer)
  let peak = 0
  for (let i = 0; i < buffer.length; i++) {
    const v = Math.abs(buffer[i])
    if (v > peak) peak = v
  }
  return peak
}

/** Downsampled waveform (0..1 amplitudes) from an analyser node. */
export function computeWaveform(analyser: AnalyserNode, bins = 128): number[] {
  const buffer = new Float32Array(analyser.fftSize)
  analyser.getFloatTimeDomainData(buffer)
  const out: number[] = []
  const perBin = Math.max(1, Math.floor(buffer.length / bins))
  for (let b = 0; b < bins; b++) {
    let peak = 0
    const start = b * perBin
    for (let i = start; i < Math.min(buffer.length, start + perBin); i++) {
      const v = Math.abs(buffer[i])
      if (v > peak) peak = v
    }
    out.push(peak)
  }
  return out
}

/**
 * A per-track peak meter: an AnalyserNode the caller taps off a track's
 * gain node, plus a `read()` that returns the current peak (0..1) and
 * a `readDb()` in dBFS (-Infinity when silent).
 */
export interface PeakMeter {
  analyser: AnalyserNode
  read: () => number
  readDb: () => number
}

export function createPeakMeter(audioCtx: AudioContext, source: AudioNode): PeakMeter {
  const analyser = attachAnalyser(source, audioCtx)
  return {
    analyser,
    read: () => readPeakLevel(analyser),
    readDb: () => {
      const peak = readPeakLevel(analyser)
      return peak <= 0 ? -Infinity : 20 * Math.log10(peak)
    },
  }
}
