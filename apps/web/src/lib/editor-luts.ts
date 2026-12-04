/**
 * Studio Editor — LUT colour grading (round 5, item 5).
 *
 * `.cube` files are parsed for real (TITLE, LUT_3D_SIZE, DOMAIN_MIN /
 * DOMAIN_MAX, data) and applied as a true trilinear 3D LUT in ONE
 * WebGL colour-grade pass together with the RGB curves and HSL from
 * editor-curves.ts. WebGL2 uses a real 3D texture (hardware trilinear
 * filtering); WebGL1 uses the standard tiled-2D layout with manual
 * trilinear sampling in the shader. When no WebGL context exists the
 * pass falls back to a per-channel curve approximation via
 * `ctx.filter` strings — the LUT itself is SKIPPED there and the
 * returned `lutSkipped: true` flag lets the UI label it honestly.
 *
 * The grade pass runs on the COMPOSITED frame (after video + overlays)
 * so preview and export match: callers pass the canvas they just drew
 * into. The function draws the canvas onto itself via a temp copy.
 */

import {
  curveFilterEstimate,
  curvesAreIdentity,
  curvesTables,
  hslFilterString,
  hslIsIdentity,
  normaliseHslAdjust,
  type ColourGradeSettings,
} from './editor-curves'

export interface ParsedCube {
  title?: string
  /** Lattice size (2..64). Data has size^3 RGB triples. */
  size: number
  domainMin: [number, number, number]
  domainMax: [number, number, number]
  /** size^3 * 3 floats, index ((b * size + g) * size + r) * 3. */
  data: Float32Array
}

export interface CustomLut {
  id: string
  name: string
  cubeText: string
}

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v))
}

/**
 * Parse a .cube file. Throws a plain Error naming the problem
 * (bad size, wrong value count, unparseable line). DOMAIN_MIN/MAX
 * default to 0/1.
 */
export function parseCube(text: string): ParsedCube {
  if (typeof text !== 'string' || text.trim().length === 0) {
    throw new Error('Empty .cube file.')
  }
  let size = 0
  let title: string | undefined
  let domainMin: [number, number, number] = [0, 0, 0]
  let domainMax: [number, number, number] = [1, 1, 1]
  const values: number[] = []
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (line.length === 0 || line.startsWith('#')) continue
    if (line.startsWith('TITLE')) {
      const m = /^TITLE\s+"?(.*?)"?$/.exec(line)
      if (m) title = m[1]
      continue
    }
    if (line.startsWith('LUT_3D_SIZE')) {
      const n = parseInt(line.slice('LUT_3D_SIZE'.length).trim(), 10)
      if (!Number.isFinite(n) || n < 2 || n > 64) {
        throw new Error(`Unsupported LUT_3D_SIZE "${line}".`)
      }
      size = n
      continue
    }
    if (line.startsWith('DOMAIN_MIN')) {
      const parts = line.slice('DOMAIN_MIN'.length).trim().split(/\s+/).map(Number)
      if (parts.length === 3 && parts.every(Number.isFinite)) {
        domainMin = [parts[0], parts[1], parts[2]]
      }
      continue
    }
    if (line.startsWith('DOMAIN_MAX')) {
      const parts = line.slice('DOMAIN_MAX'.length).trim().split(/\s+/).map(Number)
      if (parts.length === 3 && parts.every(Number.isFinite)) {
        domainMax = [parts[0], parts[1], parts[2]]
      }
      continue
    }
    const parts = line.split(/\s+/).map(Number)
    if (parts.length !== 3 || !parts.every(Number.isFinite)) {
      throw new Error(`Unparseable .cube line: "${line}".`)
    }
    values.push(parts[0], parts[1], parts[2])
  }
  if (size === 0) throw new Error('Missing LUT_3D_SIZE in .cube file.')
  const expected = size * size * size * 3
  if (values.length !== expected) {
    throw new Error(
      `Expected ${size * size * size} LUT entries (${expected} values), got ${values.length / 3}.`,
    )
  }
  return { title, size, domainMin, domainMax, data: new Float32Array(values) }
}

/**
 * Generate real .cube file text from a transform function (used for
 * the built-in presets below — the text is a genuine .cube file that
 * `parseCube` reads back).
 */
export function buildCubeText(
  size: number,
  title: string,
  fn: (r: number, g: number, b: number) => [number, number, number],
): string {
  const lines: string[] = [`TITLE "${title}"`, `LUT_3D_SIZE ${size}`, 'DOMAIN_MIN 0.0 0.0 0.0', 'DOMAIN_MAX 1.0 1.0 1.0', '']
  for (let bi = 0; bi < size; bi++) {
    for (let gi = 0; gi < size; gi++) {
      for (let ri = 0; ri < size; ri++) {
        const r = size === 1 ? 0 : ri / (size - 1)
        const g = size === 1 ? 0 : gi / (size - 1)
        const b = size === 1 ? 0 : bi / (size - 1)
        const [or, og, ob] = fn(r, g, b)
        lines.push(
          `${clamp01(or).toFixed(4)} ${clamp01(og).toFixed(4)} ${clamp01(ob).toFixed(4)}`,
        )
      }
    }
  }
  return lines.join('\n')
}

const LUT_SIZE = 8

function sCurve(v: number, amount: number): number {
  // Smoothstep-ish contrast curve, amount 0 = identity.
  const s = v * v * (3 - 2 * v)
  return clamp01(v + (s - v) * amount)
}

/** 6 built-in LUT presets, as real embedded .cube data (size 8). */
export const BUILTIN_LUTS: { id: string; label: string; cubeText: string }[] = [
  {
    id: 'warm-glow',
    label: 'Warm Glow',
    cubeText: buildCubeText(LUT_SIZE, 'Warm Glow', (r, g, b) => [
      clamp01(r * 1.07 + 0.02),
      g,
      clamp01(b * 0.9),
    ]),
  },
  {
    id: 'teal-orange',
    label: 'Teal & Orange',
    cubeText: buildCubeText(LUT_SIZE, 'Teal and Orange', (r, g, b) => {
      const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b
      const shadow = 1 - luma
      return [
        clamp01(r * 1.06 + 0.03 * luma),
        clamp01(g * 0.98 + 0.01 * luma),
        clamp01(b * 1.05 + 0.06 * shadow),
      ]
    }),
  },
  {
    id: 'cool-cine',
    label: 'Cool Cine',
    cubeText: buildCubeText(LUT_SIZE, 'Cool Cine', (r, g, b) => [
      clamp01(sCurve(r, 0.25) * 0.94),
      clamp01(sCurve(g, 0.25)),
      clamp01(sCurve(b, 0.25) * 1.07 + 0.01),
    ]),
  },
  {
    id: 'noir-contrast',
    label: 'Noir Contrast',
    cubeText: buildCubeText(LUT_SIZE, 'Noir Contrast', (r, g, b) => {
      const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b
      const c = sCurve(luma, 0.7)
      const mix = 0.25 // keep a quarter of the colour
      return [
        clamp01(c + (r - luma) * mix),
        clamp01(c + (g - luma) * mix),
        clamp01(c + (b - luma) * mix),
      ]
    }),
  },
  {
    id: 'golden-hour',
    label: 'Golden Hour',
    cubeText: buildCubeText(LUT_SIZE, 'Golden Hour', (r, g, b) => [
      clamp01(r * 1.1 + 0.03),
      clamp01(g * 1.03),
      clamp01(b * 0.88),
    ]),
  },
  {
    id: 'faded-film',
    label: 'Faded Film',
    cubeText: buildCubeText(LUT_SIZE, 'Faded Film', (r, g, b) => [
      clamp01(0.06 + r * 0.88),
      clamp01(0.05 + g * 0.88),
      clamp01(0.07 + b * 0.88),
    ]),
  },
]

export function getBuiltinLut(id: string): { id: string; label: string; cubeText: string } | undefined {
  return BUILTIN_LUTS.find((l) => l.id === id)
}

export function parseBuiltinLut(id: string): ParsedCube | null {
  const found = getBuiltinLut(id)
  if (!found) return null
  try {
    return parseCube(found.cubeText)
  } catch {
    return null
  }
}

/** Trilinear sample of a parsed LUT at rgb in 0..1 (pure, for tests / CPU use). */
export function sampleLut(lut: ParsedCube, r: number, g: number, b: number): [number, number, number] {
  const n = lut.size
  const map = (v: number, min: number, max: number): number =>
    max > min ? ((clamp01(v) - min) / (max - min)) * (n - 1) : clamp01(v) * (n - 1)
  const x = map(r, lut.domainMin[0], lut.domainMax[0])
  const y = map(g, lut.domainMin[1], lut.domainMax[1])
  const z = map(b, lut.domainMin[2], lut.domainMax[2])
  const x0 = Math.min(n - 2, Math.floor(x))
  const y0 = Math.min(n - 2, Math.floor(y))
  const z0 = Math.min(n - 2, Math.floor(z))
  const fx = x - x0
  const fy = y - y0
  const fz = z - z0
  const at = (ix: number, iy: number, iz: number): [number, number, number] => {
    const idx = ((iz * n + iy) * n + ix) * 3
    return [lut.data[idx], lut.data[idx + 1], lut.data[idx + 2]]
  }
  const lerp3 = (a: [number, number, number], b: [number, number, number], f: number): [number, number, number] => [
    a[0] + (b[0] - a[0]) * f,
    a[1] + (b[1] - a[1]) * f,
    a[2] + (b[2] - a[2]) * f,
  ]
  const c000 = at(x0, y0, z0)
  const c100 = at(x0 + 1, y0, z0)
  const c010 = at(x0, y0 + 1, z0)
  const c110 = at(x0 + 1, y0 + 1, z0)
  const c001 = at(x0, y0, z0 + 1)
  const c101 = at(x0 + 1, y0, z0 + 1)
  const c011 = at(x0, y0 + 1, z0 + 1)
  const c111 = at(x0 + 1, y0 + 1, z0 + 1)
  const c00 = lerp3(c000, c100, fx)
  const c10 = lerp3(c010, c110, fx)
  const c01 = lerp3(c001, c101, fx)
  const c11 = lerp3(c011, c111, fx)
  const c0 = lerp3(c00, c10, fy)
  const c1 = lerp3(c01, c11, fy)
  return lerp3(c0, c1, fz)
}

/**
 * Per-channel curve approximation of a LUT (CPU fallback): the grey
 * ramp through the LUT gives the tone curve; each channel is scaled by
 * the gain the LUT applies to that pure channel. Hue shifts are NOT
 * captured — the fallback flag says so.
 */
export function lutToChannelCurves(lut: ParsedCube): {
  r: Uint8Array
  g: Uint8Array
  b: Uint8Array
} {
  const gainR = sampleLut(lut, 1, 0, 0)[0]
  const gainG = sampleLut(lut, 0, 1, 0)[1]
  const gainB = sampleLut(lut, 0, 0, 1)[2]
  const tables = {
    r: new Uint8Array(256),
    g: new Uint8Array(256),
    b: new Uint8Array(256),
  }
  for (let i = 0; i < 256; i++) {
    const v = i / 255
    const [lr, lg, lb] = sampleLut(lut, v, v, v)
    tables.r[i] = Math.max(0, Math.min(255, Math.round(clamp01(lr * (gainR > 0 ? (0.5 + gainR / 2) : 1)) * 255)))
    tables.g[i] = Math.max(0, Math.min(255, Math.round(clamp01(lg * (gainG > 0 ? (0.5 + gainG / 2) : 1)) * 255)))
    tables.b[i] = Math.max(0, Math.min(255, Math.round(clamp01(lb * (gainB > 0 ? (0.5 + gainB / 2) : 1)) * 255)))
  }
  return tables
}

// ---------------------------------------------------------------------------
// WebGL colour-grade pass (LUT + curves + HSL in one shader)
// ---------------------------------------------------------------------------

export type ColourGradeBackend = 'webgl2' | 'webgl1' | 'cpu'

export interface ColourGradeResult {
  applied: boolean
  backend: ColourGradeBackend
  /** True when a LUT was requested but the CPU fallback skipped it. */
  lutSkipped: boolean
  curvesApplied: boolean
  error?: string
}

export function colourGradeBackendAvailable(): ColourGradeBackend {
  try {
    const c = document.createElement('canvas')
    if (c.getContext('webgl2')) return 'webgl2'
    if (c.getContext('webgl') || c.getContext('experimental-webgl')) return 'webgl1'
  } catch {
    // No WebGL at all.
  }
  return 'cpu'
}

const HSL_GLSL = `
vec3 rgb2hsl(vec3 c) {
  float maxc = max(c.r, max(c.g, c.b));
  float minc = min(c.r, min(c.g, c.b));
  float l = (maxc + minc) * 0.5;
  float s = 0.0;
  float h = 0.0;
  float d = maxc - minc;
  if (d > 0.0001) {
    s = l < 0.5 ? d / (maxc + minc) : d / (2.0 - maxc - minc);
    if (maxc == c.r) h = (c.g - c.b) / d + (c.g < c.b ? 6.0 : 0.0);
    else if (maxc == c.g) h = (c.b - c.r) / d + 2.0;
    else h = (c.r - c.g) / d + 4.0;
    h /= 6.0;
  }
  return vec3(h, s, l);
}
float hue2rgb(float p, float q, float t) {
  if (t < 0.0) t += 1.0;
  if (t > 1.0) t -= 1.0;
  if (t < 1.0/6.0) return p + (q - p) * 6.0 * t;
  if (t < 1.0/2.0) return q;
  if (t < 2.0/3.0) return p + (q - p) * (2.0/3.0 - t) * 6.0;
  return p;
}
vec3 hsl2rgb(vec3 hsl) {
  float h = hsl.x; float s = hsl.y; float l = hsl.z;
  if (s < 0.0001) return vec3(l);
  float q = l < 0.5 ? l * (1.0 + s) : l + s - l * s;
  float p = 2.0 * l - q;
  return vec3(
    hue2rgb(p, q, h + 1.0/3.0),
    hue2rgb(p, q, h),
    hue2rgb(p, q, h - 1.0/3.0));
}
vec3 applyHsl(vec3 rgb, vec3 hslAdj[7]) {
  vec3 hsl = rgb2hsl(rgb);
  float hueDeg = hsl.x * 360.0;
  float dh = 0.0; float ds = 0.0; float dl = 0.0;
  // Band centres: red 0, orange 30, yellow 60, green 120, cyan 180, blue 240, magenta 300.
  float centres[7];
  centres[0] = 0.0; centres[1] = 30.0; centres[2] = 60.0; centres[3] = 120.0;
  centres[4] = 180.0; centres[5] = 240.0; centres[6] = 300.0;
  for (int i = 0; i < 7; i++) {
    float d = abs(hueDeg - centres[i]);
    d = min(d, 360.0 - d);
    float w = max(0.0, 1.0 - d / 60.0);
    dh += hslAdj[i].x * w;
    ds += hslAdj[i].y * w;
    dl += hslAdj[i].z * w;
  }
  hsl.x = fract(hsl.x + dh * 0.5);
  hsl.y = clamp(hsl.y + ds * 0.5, 0.0, 1.0);
  hsl.z = clamp(hsl.z + dl * 0.5, 0.0, 1.0);
  return hsl2rgb(hsl);
}
`

function buildProgram(
  gl: WebGLRenderingContext | WebGL2RenderingContext,
  isWebgl2: boolean,
): WebGLProgram | null {
  const vert = isWebgl2
    ? `#version 300 es
      in vec2 a_pos; in vec2 a_uv; out vec2 v_uv;
      void main() { v_uv = a_uv; gl_Position = vec4(a_pos, 0.0, 1.0); }`
    : `attribute vec2 a_pos; attribute vec2 a_uv; varying vec2 v_uv;
      void main() { v_uv = a_uv; gl_Position = vec4(a_pos, 0.0, 1.0); }`
  const lutSample = isWebgl2
    ? `vec3 applyLut(vec3 rgb) {
         // A 3D LUT texture's lattice points sit at texel centres:
         // sample at (rgb * (n-1) + 0.5) / n so 0 maps to the first
         // texel and 1 to the last. texture(u_lut, rgb) is wrong —
         // it biases highlights brighter and shadows darker (the
         // "faded/lifted" look the live check saw on real footage).
         float n = u_lutSize;
         vec3 coord = (rgb * (n - 1.0) + 0.5) / n;
         return texture(u_lut, coord).rgb;
       }`
    : `vec3 applyLut(vec3 rgb) {
         float n = u_lutSize;
         vec3 coord = rgb * (n - 1.0);
         vec3 i0 = floor(coord);
         vec3 f = coord - i0;
         float x1 = min(i0.x + 1.0, n - 1.0);
         float y1 = min(i0.y + 1.0, n - 1.0);
         float z1 = min(i0.z + 1.0, n - 1.0);
         vec3 c000 = texture2D(u_lut2d, vec2((i0.z * n + i0.x + 0.5) / (n * n), (i0.y + 0.5) / n)).rgb;
         vec3 c100 = texture2D(u_lut2d, vec2((i0.z * n + x1 + 0.5) / (n * n), (i0.y + 0.5) / n)).rgb;
         vec3 c010 = texture2D(u_lut2d, vec2((i0.z * n + i0.x + 0.5) / (n * n), (y1 + 0.5) / n)).rgb;
         vec3 c110 = texture2D(u_lut2d, vec2((i0.z * n + x1 + 0.5) / (n * n), (y1 + 0.5) / n)).rgb;
         vec3 c001 = texture2D(u_lut2d, vec2((z1 * n + i0.x + 0.5) / (n * n), (i0.y + 0.5) / n)).rgb;
         vec3 c101 = texture2D(u_lut2d, vec2((z1 * n + x1 + 0.5) / (n * n), (i0.y + 0.5) / n)).rgb;
         vec3 c011 = texture2D(u_lut2d, vec2((z1 * n + i0.x + 0.5) / (n * n), (y1 + 0.5) / n)).rgb;
         vec3 c111 = texture2D(u_lut2d, vec2((z1 * n + x1 + 0.5) / (n * n), (y1 + 0.5) / n)).rgb;
         vec3 c00 = mix(c000, c100, f.x);
         vec3 c10 = mix(c010, c110, f.x);
         vec3 c01 = mix(c001, c101, f.x);
         vec3 c11 = mix(c011, c111, f.x);
         vec3 c0 = mix(c00, c10, f.y);
         vec3 c1 = mix(c01, c11, f.y);
         return mix(c0, c1, f.z);
       }`
  const frag = isWebgl2
    ? `#version 300 es
      precision highp float;
      precision lowp sampler2D;
      precision lowp sampler3D;
      in vec2 v_uv;
      out vec4 outColor;
      uniform sampler2D u_image;
      uniform sampler2D u_curves;
      uniform sampler3D u_lut;
      uniform float u_lutSize;
      uniform int u_useLut;
      uniform int u_useCurves;
      uniform int u_useHsl;
      uniform vec3 u_hsl[7];
      ${HSL_GLSL}
      ${lutSample}
      void main() {
        vec3 rgb = texture(u_image, v_uv).rgb;
        if (u_useCurves == 1) {
          rgb = vec3(
            texture(u_curves, vec2(rgb.r, 0.5)).r,
            texture(u_curves, vec2(rgb.g, 0.5)).g,
            texture(u_curves, vec2(rgb.b, 0.5)).b);
        }
        if (u_useLut == 1) rgb = applyLut(rgb);
        if (u_useHsl == 1) rgb = applyHsl(rgb, u_hsl);
        outColor = vec4(rgb, 1.0);
      }`
    : `precision highp float;
      precision lowp sampler2D;
      varying vec2 v_uv;
      uniform sampler2D u_image;
      uniform sampler2D u_curves;
      uniform sampler2D u_lut2d;
      uniform float u_lutSize;
      uniform int u_useLut;
      uniform int u_useCurves;
      uniform int u_useHsl;
      uniform vec3 u_hsl[7];
      ${HSL_GLSL}
      ${lutSample}
      void main() {
        vec3 rgb = texture2D(u_image, v_uv).rgb;
        if (u_useCurves == 1) {
          rgb = vec3(
            texture2D(u_curves, vec2(rgb.r, 0.5)).r,
            texture2D(u_curves, vec2(rgb.g, 0.5)).g,
            texture2D(u_curves, vec2(rgb.b, 0.5)).b);
        }
        if (u_useLut == 1) rgb = applyLut(rgb);
        if (u_useHsl == 1) rgb = applyHsl(rgb, u_hsl);
        gl_FragColor = vec4(rgb, 1.0);
      }`
  const compile = (type: number, src: string): WebGLShader | null => {
    const shader = gl.createShader(type)
    if (!shader) return null
    gl.shaderSource(shader, src)
    gl.compileShader(shader)
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      gl.deleteShader(shader)
      return null
    }
    return shader
  }
  const vs = compile(isWebgl2 ? (gl as WebGL2RenderingContext).VERTEX_SHADER : gl.VERTEX_SHADER, vert)
  const fs = compile(isWebgl2 ? (gl as WebGL2RenderingContext).FRAGMENT_SHADER : gl.FRAGMENT_SHADER, frag)
  if (!vs || !fs) return null
  const program = gl.createProgram()
  if (!program) return null
  gl.attachShader(program, vs)
  gl.attachShader(program, fs)
  gl.linkProgram(program)
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    gl.deleteProgram(program)
    return null
  }
  return program
}

interface GradeGlState {
  canvas: HTMLCanvasElement
  gl: WebGLRenderingContext | WebGL2RenderingContext
  backend: 'webgl2' | 'webgl1'
  program: WebGLProgram
}

let glState: GradeGlState | null = null

function getGlState(backend: 'webgl2' | 'webgl1'): GradeGlState | null {
  if (glState && glState.backend === backend) {
    if (glState.gl.isContextLost()) {
      glState = null
    } else {
      return glState
    }
  }
  const canvas = document.createElement('canvas')
  const gl =
    backend === 'webgl2'
      ? canvas.getContext('webgl2', { premultipliedAlpha: false, preserveDrawingBuffer: true })
      : canvas.getContext('webgl', { premultipliedAlpha: false, preserveDrawingBuffer: true })
  if (!gl) return null
  const program = buildProgram(gl, backend === 'webgl2')
  if (!program) return null
  glState = { canvas, gl, backend, program }
  return glState
}

const parsedLutCache = new Map<string, { text: string; parsed: ParsedCube | null }>()

function resolveLut(
  grade: ColourGradeSettings,
  customLuts: CustomLut[] | undefined,
): ParsedCube | null {
  const id = grade.lutId
  if (!id) return null
  const custom = (customLuts ?? []).find((l) => l.id === id)
  if (custom) {
    const cached = parsedLutCache.get(`custom:${id}`)
    if (cached && cached.text === custom.cubeText) return cached.parsed
    let parsed: ParsedCube | null = null
    try {
      parsed = parseCube(custom.cubeText)
    } catch {
      parsed = null
    }
    parsedLutCache.set(`custom:${id}`, { text: custom.cubeText, parsed })
    return parsed
  }
  const cached = parsedLutCache.get(`builtin:${id}`)
  if (cached) return cached.parsed
  const parsed = parseBuiltinLut(id)
  parsedLutCache.set(`builtin:${id}`, { text: '', parsed })
  return parsed
}

function cpuFallback(
  canvas: HTMLCanvasElement,
  grade: ColourGradeSettings,
  lut: ParsedCube | null,
): ColourGradeResult {
  const parts: string[] = []
  if (grade.curves && !curvesAreIdentity(grade.curves)) {
    const est = curveFilterEstimate(grade.curves)
    if (est.brightness !== 1) parts.push(`brightness(${est.brightness.toFixed(3)})`)
    if (est.contrast !== 1) parts.push(`contrast(${est.contrast.toFixed(3)})`)
  }
  const hslStr = hslFilterString(grade.hsl)
  if (hslStr !== 'none') parts.push(hslStr)
  const lutSkipped = lut !== null
  if (parts.length === 0) {
    return { applied: false, backend: 'cpu', lutSkipped, curvesApplied: false }
  }
  const temp = document.createElement('canvas')
  temp.width = canvas.width
  temp.height = canvas.height
  const tctx = temp.getContext('2d')
  const ctx = canvas.getContext('2d')
  if (!tctx || !ctx) {
    return { applied: false, backend: 'cpu', lutSkipped, curvesApplied: false, error: 'No 2d context.' }
  }
  tctx.drawImage(canvas, 0, 0)
  ctx.save()
  ctx.filter = parts.join(' ')
  ctx.clearRect(0, 0, canvas.width, canvas.height)
  ctx.drawImage(temp, 0, 0)
  ctx.restore()
  return { applied: true, backend: 'cpu', lutSkipped, curvesApplied: true }
}

/**
 * Apply the colour grade (LUT + curves + HSL) to `canvas` in place.
 * Returns which backend ran and whether the LUT had to be skipped
 * (CPU fallback). An identity grade is a no-op returning
 * `{applied: false, backend: <available>}`.
 */
export function applyColourGrade(
  canvas: HTMLCanvasElement,
  grade: ColourGradeSettings,
  customLuts?: CustomLut[],
): ColourGradeResult {
  const useCurves = !!grade.curves && !curvesAreIdentity(grade.curves)
  const useHsl = !!grade.hsl && !hslIsIdentity(grade.hsl)
  const lut = resolveLut(grade, customLuts)
  const useLut = lut !== null
  if (!useCurves && !useHsl && !useLut) {
    return { applied: false, backend: colourGradeBackendAvailable(), lutSkipped: false, curvesApplied: false }
  }
  const available = colourGradeBackendAvailable()
  if (available === 'cpu') {
    return cpuFallback(canvas, grade, lut)
  }
  const state = getGlState(available)
  if (!state) {
    return cpuFallback(canvas, grade, lut)
  }
  const { gl, canvas: glCanvas, program } = state
  const isWebgl2 = available === 'webgl2'
  try {
    glCanvas.width = canvas.width
    glCanvas.height = canvas.height
    gl.viewport(0, 0, canvas.width, canvas.height)
    gl.useProgram(program)
    // Textures created per call; all deleted at the end of the pass.
    const ownedTextures: WebGLTexture[] = []
    const ownedBuffers: WebGLBuffer[] = []
    // Full-screen quad.
    const buffer = gl.createBuffer()
    if (buffer) ownedBuffers.push(buffer)
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-1, -1, 0, 0, 1, -1, 1, 0, -1, 1, 0, 1, 1, 1, 1, 1]),
      gl.STATIC_DRAW,
    )
    const posLoc = gl.getAttribLocation(program, 'a_pos')
    const uvLoc = gl.getAttribLocation(program, 'a_uv')
    gl.enableVertexAttribArray(posLoc)
    gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 16, 0)
    gl.enableVertexAttribArray(uvLoc)
    gl.vertexAttribPointer(uvLoc, 2, gl.FLOAT, false, 16, 8)
    // Source image texture (unit 0). Canvas is drawn top-down; flip Y.
    const imgTex = gl.createTexture()
    if (imgTex) ownedTextures.push(imgTex)
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, imgTex)
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, canvas)
    gl.uniform1i(gl.getUniformLocation(program, 'u_image'), 0)
    // Curves texture (unit 1): 256x1 RGB.
    const tables = curvesTables(grade.curves)
    const curveData = new Uint8Array(256 * 3)
    for (let i = 0; i < 256; i++) {
      curveData[i * 3] = tables.r[i]
      curveData[i * 3 + 1] = tables.g[i]
      curveData[i * 3 + 2] = tables.b[i]
    }
    const curveTex = gl.createTexture()
    if (curveTex) ownedTextures.push(curveTex)
    gl.activeTexture(gl.TEXTURE1)
    gl.bindTexture(gl.TEXTURE_2D, curveTex)
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, 256, 1, 0, gl.RGB, gl.UNSIGNED_BYTE, curveData)
    gl.uniform1i(gl.getUniformLocation(program, 'u_curves'), 1)
    // LUT texture.
    if (useLut && lut) {
      if (isWebgl2) {
        const gl2 = gl as WebGL2RenderingContext
        const lutTex = gl2.createTexture()
        if (lutTex) ownedTextures.push(lutTex)
        gl2.activeTexture(gl2.TEXTURE2)
        gl2.bindTexture(gl2.TEXTURE_3D, lutTex)
        gl2.texParameteri(gl2.TEXTURE_3D, gl2.TEXTURE_MIN_FILTER, gl2.LINEAR)
        gl2.texParameteri(gl2.TEXTURE_3D, gl2.TEXTURE_MAG_FILTER, gl2.LINEAR)
        gl2.texParameteri(gl2.TEXTURE_3D, gl2.TEXTURE_WRAP_S, gl2.CLAMP_TO_EDGE)
        gl2.texParameteri(gl2.TEXTURE_3D, gl2.TEXTURE_WRAP_T, gl2.CLAMP_TO_EDGE)
        gl2.texParameteri(gl2.TEXTURE_3D, gl2.TEXTURE_WRAP_R, gl2.CLAMP_TO_EDGE)
        const n = lut.size
        const rgba = new Uint8Array(n * n * n * 4)
        for (let i = 0; i < n * n * n; i++) {
          rgba[i * 4] = Math.round(clamp01(lut.data[i * 3]) * 255)
          rgba[i * 4 + 1] = Math.round(clamp01(lut.data[i * 3 + 1]) * 255)
          rgba[i * 4 + 2] = Math.round(clamp01(lut.data[i * 3 + 2]) * 255)
          rgba[i * 4 + 3] = 255
        }
        gl2.texImage3D(gl2.TEXTURE_3D, 0, gl2.RGBA, n, n, n, 0, gl2.RGBA, gl2.UNSIGNED_BYTE, rgba)
        gl2.uniform1i(gl2.getUniformLocation(program, 'u_lut'), 2)
        gl2.uniform1f(gl2.getUniformLocation(program, 'u_lutSize'), n)
      } else {
        const n = lut.size
        const tiled = new Uint8Array(n * n * n * 4)
        // Tiled layout: width n*n (tiles along x = blue), height n (green rows).
        for (let bi = 0; bi < n; bi++) {
          for (let gi = 0; gi < n; gi++) {
            for (let ri = 0; ri < n; ri++) {
              const srcIdx = ((bi * n + gi) * n + ri) * 3
              const dstX = bi * n + ri
              const dstY = gi
              const dstIdx = (dstY * (n * n) + dstX) * 4
              tiled[dstIdx] = Math.round(clamp01(lut.data[srcIdx]) * 255)
              tiled[dstIdx + 1] = Math.round(clamp01(lut.data[srcIdx + 1]) * 255)
              tiled[dstIdx + 2] = Math.round(clamp01(lut.data[srcIdx + 2]) * 255)
              tiled[dstIdx + 3] = 255
            }
          }
        }
        const lutTex = gl.createTexture()
        if (lutTex) ownedTextures.push(lutTex)
        gl.activeTexture(gl.TEXTURE2)
        gl.bindTexture(gl.TEXTURE_2D, lutTex)
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false)
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST)
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST)
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, n * n, n, 0, gl.RGBA, gl.UNSIGNED_BYTE, tiled)
        gl.uniform1i(gl.getUniformLocation(program, 'u_lut2d'), 2)
        gl.uniform1f(gl.getUniformLocation(program, 'u_lutSize'), n)
      }
    }
    // HSL uniforms.
    const hsl = normaliseHslAdjust(grade.hsl)
    const hslLoc = gl.getUniformLocation(program, 'u_hsl')
    if (hslLoc) {
      const flat = new Float32Array(7 * 3)
      const order = ['red', 'orange', 'yellow', 'green', 'cyan', 'blue', 'magenta'] as const
      order.forEach((band, i) => {
        flat[i * 3] = hsl[band].hue
        flat[i * 3 + 1] = hsl[band].saturation
        flat[i * 3 + 2] = hsl[band].lightness
      })
      gl.uniform3fv(hslLoc, flat)
    }
    gl.uniform1i(gl.getUniformLocation(program, 'u_useLut'), useLut ? 1 : 0)
    gl.uniform1i(gl.getUniformLocation(program, 'u_useCurves'), useCurves ? 1 : 0)
    gl.uniform1i(gl.getUniformLocation(program, 'u_useHsl'), useHsl ? 1 : 0)
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
    // Read back into the 2d canvas.
    const ctx = canvas.getContext('2d')
    if (!ctx) {
      return { applied: false, backend: available, lutSkipped: false, curvesApplied: false, error: 'No 2d context.' }
    }
    ctx.save()
    ctx.clearRect(0, 0, canvas.width, canvas.height)
    ctx.drawImage(glCanvas, 0, 0)
    ctx.restore()
    for (const t of ownedTextures) gl.deleteTexture(t)
    for (const b of ownedBuffers) gl.deleteBuffer(b)
    return { applied: true, backend: available, lutSkipped: false, curvesApplied: useCurves }
  } catch (err) {
    glState = null
    return {
      applied: false,
      backend: available,
      lutSkipped: useLut,
      curvesApplied: false,
      error: err instanceof Error ? err.message : 'WebGL grade pass failed.',
    }
  }
}
