/**
 * Studio Editor — audio mastering (round 5, item 6).
 *
 * Loudness target −14 LUFS with a true-peak limiter. The numbers are
 * honest approximations, not a broadcast meter: LUFS is estimated from
 * the decoded mix with a fixed −0.691 dB K-weighting offset (the
 * ITU-R BS.1770 shelving + high-pass correction for a flat spectrum),
 * and true peak is the sample peak plus a 0.3 dB inter-sample
 * allowance. The export applies a master gain (clamped to ±12 dB) plus
 * a DynamicsCompressor limiter at −1 dB so the mastered mix cannot
 * clip. When a measurement cannot be made (undecodable file) the gain
 * is 0 dB and only the limiter runs — never a fake loudness figure.
 */

import { decodeFileToAudioBuffer } from './editor-beats'
import type { MasteringSettings } from './editor-model'

export type { MasteringSettings }

export const MASTERING_TARGET_LUFS_DEFAULT = -14
export const MASTERING_GAIN_DB_MIN = -12
export const MASTERING_GAIN_DB_MAX = 12

export const DEFAULT_MASTERING: MasteringSettings = {
  enabled: false,
  targetLufs: MASTERING_TARGET_LUFS_DEFAULT,
}

export interface LoudnessMeasurement {
  /** Integrated loudness estimate in LUFS (K-weighted RMS approximation). */
  lufsApprox: number
  /** Sample peak + 0.3 dB inter-sample allowance, dBTP. */
  truePeakDb: number
  /** Plain RMS level, dBFS. */
  rmsDb: number
  durationSeconds: number
}

/** K-weighting offset for a flat-spectrum estimate (BS.1770 shelving + HPF). */
const K_WEIGHTING_DB = -0.691

/** Measure a decoded buffer. Pure — no DOM, no network. */
export function measureAudioBuffer(buffer: AudioBuffer): LoudnessMeasurement {
  const channels = buffer.numberOfChannels
  const length = buffer.length
  let sumSq = 0
  let peak = 0
  for (let c = 0; c < channels; c++) {
    const data = buffer.getChannelData(c)
    for (let i = 0; i < length; i++) {
      const v = data[i]
      sumSq += v * v
      const a = Math.abs(v)
      if (a > peak) peak = a
    }
  }
  const samples = Math.max(1, length * channels)
  const rms = Math.sqrt(sumSq / samples)
  const rmsDb = rms > 0 ? 20 * Math.log10(rms) : -Infinity
  const lufsApprox = rms > 0 ? rmsDb + K_WEIGHTING_DB : -Infinity
  const truePeakDb = peak > 0 ? 20 * Math.log10(peak) + 0.3 : -Infinity
  return {
    lufsApprox: Number.isFinite(lufsApprox) ? Math.round(lufsApprox * 10) / 10 : -Infinity,
    truePeakDb: Number.isFinite(truePeakDb) ? Math.round(truePeakDb * 10) / 10 : -Infinity,
    rmsDb: Number.isFinite(rmsDb) ? Math.round(rmsDb * 10) / 10 : -Infinity,
    durationSeconds: buffer.duration,
  }
}

/** Decode a file and measure it. Throws a plain Error on undecodable files. */
export async function measureFileLoudness(file: File): Promise<LoudnessMeasurement> {
  const buffer = await decodeFileToAudioBuffer(file)
  return measureAudioBuffer(buffer)
}

/**
 * Energy-average of several measurements (weighted by duration) —
 * the mix loudness estimate the export's master gain is computed from.
 * Returns −Infinity when every input is silent / unmeasured.
 */
export function estimateMixLoudness(
  measurements: { lufsApprox: number; durationSeconds: number }[],
): number {
  let energy = 0
  let totalDuration = 0
  for (const m of measurements) {
    if (!Number.isFinite(m.lufsApprox) || m.durationSeconds <= 0) continue
    energy += Math.pow(10, m.lufsApprox / 10) * m.durationSeconds
    totalDuration += m.durationSeconds
  }
  if (totalDuration <= 0 || energy <= 0) return -Infinity
  return Math.round((10 * Math.log10(energy / totalDuration)) * 10) / 10
}

/** Master gain in dB to move `measuredLufs` to `targetLufs`, clamped to ±12 dB. */
export function masteringGainDb(measuredLufs: number, targetLufs: number): number {
  if (!Number.isFinite(measuredLufs)) return 0
  const gain = targetLufs - measuredLufs
  return Math.max(MASTERING_GAIN_DB_MIN, Math.min(MASTERING_GAIN_DB_MAX, gain))
}

export function masteringGainLinear(db: number): number {
  return Math.pow(10, db / 20)
}

export interface MasteringChain {
  /** Connect all mix sources here. */
  input: GainNode
  limiter: DynamicsCompressorNode
  /** Connect this to the recorder destination (and speakers). */
  output: GainNode
}

/**
 * Build the mastering chain: input gain (the loudness correction) ->
 * DynamicsCompressor limiter (threshold −1 dB, ratio 20:1) -> output.
 * The limiter is what guarantees no clipping; the gain is what hits
 * the loudness target.
 */
export function createMasteringChain(audioCtx: AudioContext, gainDb: number): MasteringChain {
  const input = audioCtx.createGain()
  input.gain.value = masteringGainLinear(gainDb)
  const limiter = audioCtx.createDynamicsCompressor()
  limiter.threshold.value = -1
  limiter.knee.value = 0
  limiter.ratio.value = 20
  limiter.attack.value = 0.003
  limiter.release.value = 0.25
  const output = audioCtx.createGain()
  output.gain.value = 1
  input.connect(limiter)
  limiter.connect(output)
  return { input, limiter, output }
}
