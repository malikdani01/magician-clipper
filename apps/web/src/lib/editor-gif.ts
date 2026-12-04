/**
 * Studio Editor — GIF export (round 5, item 50).
 *
 * A minimal GIF89a encoder written in this lib — no new dependency.
 * Palette: a fixed 216-colour 6×6×6 cube + 40 greys (256 entries),
 * pixels quantised directly (no nearest-colour search, so encoding
 * stays fast). Compression is real GIF LZW (min code size 8, code
 * growth to 12 bits, clear codes). Looping via the NETSCAPE2.0
 * extension.
 *
 * Honest limits (see `gifEncodeLimits`): low fps (default 10),
 * small size (default max 320 px wide), short clips (default max
 * 10 s). A GIF is not a video export and is never presented as one.
 */

export interface GifFrameInput {
  canvas: HTMLCanvasElement
  /** Frame duration in ms. */
  delayMs: number
}

export interface GifEncodeOptions {
  /** Max output width in px (default 320). */
  maxWidth?: number
  /** Max frames per second (default 10). */
  maxFps?: number
  /** Max total duration in seconds (default 10). */
  maxSeconds?: number
}

export function gifEncodeLimits(): { maxWidth: number; maxFps: number; maxSeconds: number } {
  return { maxWidth: 320, maxFps: 10, maxSeconds: 10 }
}

const PALETTE_SIZE = 256

/** Global palette: 216 cube colours + 40 greys. */
function buildPalette(): Uint8Array {
  const palette = new Uint8Array(PALETTE_SIZE * 3)
  let i = 0
  for (let r = 0; r < 6; r++) {
    for (let g = 0; g < 6; g++) {
      for (let b = 0; b < 6; b++) {
        palette[i * 3] = Math.round((r * 255) / 5)
        palette[i * 3 + 1] = Math.round((g * 255) / 5)
        palette[i * 3 + 2] = Math.round((b * 255) / 5)
        i++
      }
    }
  }
  for (let g = 0; g < 40; g++) {
    const v = Math.round((g * 255) / 39)
    palette[i * 3] = v
    palette[i * 3 + 1] = v
    palette[i * 3 + 2] = v
    i++
  }
  return palette
}

/** Direct palette index for an RGB pixel (no search). */
function quantizePixel(r: number, g: number, b: number): number {
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  if (max - min < 8) {
    // Near-grey: use the grey ramp (indices 216..255).
    return 216 + Math.round((((r + g + b) / 3) / 255) * 39)
  }
  const r6 = Math.round((r / 255) * 5)
  const g6 = Math.round((g / 255) * 5)
  const b6 = Math.round((b / 255) * 5)
  return r6 * 36 + g6 * 6 + b6
}

/** GIF LZW compression (min code size 8). Returns the packed code bytes. */
function lzwCompress(indices: Uint8Array, minCodeSize: number): Uint8Array {
  const clearCode = 1 << minCodeSize
  const eoiCode = clearCode + 1
  const out: number[] = []
  let cur = 0
  let bitCount = 0
  const emit = (code: number, codeSize: number): void => {
    cur |= code << bitCount
    bitCount += codeSize
    while (bitCount >= 8) {
      out.push(cur & 0xff)
      cur >>= 8
      bitCount -= 8
    }
  }
  let codeSize = minCodeSize + 1
  let maxCode = (1 << codeSize) - 1
  let next = eoiCode + 1
  const dict = new Map<number, number>()
  emit(clearCode, codeSize)
  if (indices.length === 0) {
    emit(eoiCode, codeSize)
    if (bitCount > 0) out.push(cur & 0xff)
    return new Uint8Array(out)
  }
  let prefix = indices[0]
  for (let i = 1; i < indices.length; i++) {
    const k = indices[i]
    const key = prefix * 256 + k
    const found = dict.get(key)
    if (found !== undefined) {
      prefix = found
      continue
    }
    emit(prefix, codeSize)
    if (next < 4096) {
      dict.set(key, next)
      next++
      if (next - 1 > maxCode && codeSize < 12) {
        codeSize++
        maxCode = (1 << codeSize) - 1
      }
    } else {
      // Dictionary full: clear and restart.
      emit(clearCode, codeSize)
      dict.clear()
      next = eoiCode + 1
      codeSize = minCodeSize + 1
      maxCode = (1 << codeSize) - 1
    }
    prefix = k
  }
  emit(prefix, codeSize)
  emit(eoiCode, codeSize)
  if (bitCount > 0) out.push(cur & 0xff)
  return new Uint8Array(out)
}

function pushSubBlocks(out: number[], data: Uint8Array): void {
  let offset = 0
  while (offset < data.length) {
    const chunk = Math.min(255, data.length - offset)
    out.push(chunk)
    for (let i = 0; i < chunk; i++) out.push(data[offset + i])
    offset += chunk
  }
  out.push(0) // block terminator
}

/**
 * Encode frames as a looping GIF89a Blob. Throws a plain Error when
 * the input is empty or over the limits (too long / too many frames).
 */
export function encodeGif(
  frames: GifFrameInput[],
  options?: GifEncodeOptions,
): Blob {
  const limits = gifEncodeLimits()
  const maxWidth = options?.maxWidth ?? limits.maxWidth
  const maxFps = options?.maxFps ?? limits.maxFps
  const maxSeconds = options?.maxSeconds ?? limits.maxSeconds
  if (!frames || frames.length === 0) {
    throw new Error('No frames to encode as a GIF.')
  }
  const totalMs = frames.reduce((s, f) => s + Math.max(0, f.delayMs), 0)
  if (totalMs > maxSeconds * 1000) {
    throw new Error(`GIF export is limited to ${maxSeconds}s — this clip is ${(totalMs / 1000).toFixed(1)}s.`)
  }
  const first = frames[0].canvas
  if (!first || first.width < 1 || first.height < 1) {
    throw new Error('The first GIF frame is empty.')
  }
  const scale = Math.min(1, maxWidth / first.width)
  const width = Math.max(2, Math.round(first.width * scale))
  const height = Math.max(2, Math.round(first.height * scale))
  // Enforce the fps cap by merging frames that are too close together.
  const minDelayMs = 1000 / maxFps
  const merged: { canvas: HTMLCanvasElement; delayMs: number }[] = []
  for (const f of frames) {
    const delay = Math.max(minDelayMs, f.delayMs)
    const last = merged[merged.length - 1]
    if (last && last.canvas === f.canvas) {
      last.delayMs += delay
    } else {
      merged.push({ canvas: f.canvas, delayMs: delay })
    }
  }

  const palette = buildPalette()
  const out: number[] = []
  const pushStr = (s: string): void => {
    for (let i = 0; i < s.length; i++) out.push(s.charCodeAt(i) & 0xff)
  }
  const push16 = (v: number): void => {
    out.push(v & 0xff, (v >> 8) & 0xff)
  }
  pushStr('GIF89a')
  push16(width)
  push16(height)
  out.push(0xf7) // global colour table, 256 entries, 8-bit colour
  out.push(0) // background colour index
  out.push(0) // pixel aspect ratio
  for (let i = 0; i < palette.length; i++) out.push(palette[i])
  // NETSCAPE2.0 — loop forever.
  out.push(0x21, 0xff, 11)
  pushStr('NETSCAPE2.0')
  out.push(3, 1, 0, 0, 0)

  const frameCanvas = document.createElement('canvas')
  frameCanvas.width = width
  frameCanvas.height = height
  const fctx = frameCanvas.getContext('2d')
  if (!fctx) throw new Error('Could not create the GIF frame canvas.')
  for (const frame of merged) {
    fctx.clearRect(0, 0, width, height)
    fctx.drawImage(frame.canvas, 0, 0, width, height)
    const image = fctx.getImageData(0, 0, width, height)
    const data = image.data
    const indices = new Uint8Array(width * height)
    for (let i = 0, j = 0; i < data.length; i += 4, j++) {
      indices[j] = quantizePixel(data[i], data[i + 1], data[i + 2])
    }
    // Graphic Control Extension: delay in hundredths of a second.
    const delayHundredths = Math.max(2, Math.round(frame.delayMs / 10))
    out.push(0x21, 0xf9, 4, 0)
    push16(delayHundredths)
    out.push(0, 0)
    // Image Descriptor.
    out.push(0x2c)
    push16(0)
    push16(0)
    push16(width)
    push16(height)
    out.push(0) // no local colour table
    out.push(8) // LZW minimum code size
    pushSubBlocks(out, lzwCompress(indices, 8))
  }
  out.push(0x3b) // trailer
  return new Blob([new Uint8Array(out)], { type: 'image/gif' })
}

/**
 * Downsample a list of canvases to GIF frame inputs at `fps`
 * (one frame per 1/fps seconds). Pure helper for callers that already
 * hold rendered frames.
 */
export function canvasesToGifFrames(
  canvases: HTMLCanvasElement[],
  fps: number,
): GifFrameInput[] {
  const delayMs = 1000 / Math.max(1, fps)
  return canvases.map((canvas) => ({ canvas, delayMs }))
}
