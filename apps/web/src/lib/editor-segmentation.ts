/**
 * Browser-side person segmentation (background removal) for the Studio Editor.
 *
 * Round 3 contract §10. Loads MediaPipe selfie segmentation at runtime from
 * a CDN — no npm dependency, nothing bundled. The model downloads on first
 * use and is cached by the browser.
 *
 * API (contract §10, exact):
 *   loadSegmenter(onProgress?) -> Promise<void>
 *   isSegmenterLoaded() -> boolean
 *   segmentPersonFrame(source, width, height) -> Promise<HTMLCanvasElement | null>
 *
 * segmentPersonFrame returns a mask canvas at the requested size
 * (white = person, black = background), or null when the segmenter is not
 * loaded or the frame is not ready. It never throws.
 *
 * Implementation: @mediapipe/tasks-vision `ImageSegmenter` (IMAGE running
 * mode, sync `segment()` call) with the square selfie-segmentation model.
 * Video frames are staged through an offscreen canvas before segmentation
 * (much faster than handing the video element to the segmenter — see
 * segmentPersonFrame). The mask comes from the CONFIDENCE mask
 * (`confidenceMasks[0]`), not the category mask: the selfie model's
 * category mask is inverted in tasks-vision 0.10.x (0 = person,
 * 255 = background — verified pixel-by-pixel in the Playwright proof),
 * while the confidence mask has the correct polarity (1 = person) and
 * gives soft edges. The category mask is only a fallback, inverted.
 * Delegate is GPU on real GPUs, CPU when WebGL is software-rendered
 * (SwiftShader/llvmpipe): software GL readback costs ~400 ms/frame, while
 * the CPU delegate runs the same frame in ~60-90 ms.
 */

// ---------------------------------------------------------------------------
// CDN endpoints (pinned versions — do not use `@latest`: a breaking major
// could silently change the bundle API).
// ---------------------------------------------------------------------------

/** ESM bundle of @mediapipe/tasks-vision, loaded via dynamic import(). */
const TASKS_VISION_URL =
  'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/vision_bundle.mjs'

/** WASM fileset for the tasks-vision runtime. */
const TASKS_VISION_WASM_URL =
  'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm'

/** Square (256x256) selfie-segmentation model, Google model storage. */
const SELFIE_MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_segmenter/float16/latest/selfie_segmenter.tflite'

// ---------------------------------------------------------------------------
// Minimal structural types for the dynamically imported tasks-vision module.
// (No @types / npm dependency — the real module is only loaded at runtime.)
// ---------------------------------------------------------------------------

interface MpMask {
  readonly width: number
  readonly height: number
  getAsUint8Array(): Uint8Array
  getAsFloat32Array(): Float32Array
  close(): void
}

interface ImageSegmenterResult {
  readonly categoryMask?: MpMask
  readonly confidenceMasks?: MpMask[]
  close(): void
}

interface ImageSegmenterInstance {
  segment(image: HTMLVideoElement | HTMLCanvasElement): ImageSegmenterResult
  close(): void
}

interface TasksVisionModule {
  FilesetResolver: {
    forVisionTasks(wasmPath: string): Promise<unknown>
  }
  ImageSegmenter: {
    createFromOptions(
      vision: unknown,
      options: {
        baseOptions: { modelAssetPath: string; delegate: 'GPU' | 'CPU' }
        runningMode: 'IMAGE'
        outputCategoryMask: boolean
        outputConfidenceMasks: boolean
      },
    ): Promise<ImageSegmenterInstance>
  }
}

/**
 * True when WebGL is software-rendered (headless SwiftShader, llvmpipe,
 * Microsoft Basic Renderer) or unavailable. On such renderers the GPU
 * delegate's texture readback is slower than the CPU delegate, so the
 * loader picks CPU. Returns true on any error (fail safe towards CPU).
 */
function isSoftwareWebGL(): boolean {
  try {
    const canvas = document.createElement('canvas')
    const gl =
      canvas.getContext('webgl2') ||
      canvas.getContext('webgl')
    if (!gl) return true
    const ext = gl.getExtension('WEBGL_debug_renderer_info')
    const renderer = ext
      ? String(
          gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) ?? '',
        )
      : ''
    const lose = gl.getExtension('WEBGL_lose_context')
    lose?.loseContext()
    if (!renderer) return true
    return /swiftshader|llvmpipe|software|basic render|softpipe|swrast/i.test(
      renderer,
    )
  } catch {
    return true
  }
}

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------

let segmenter: ImageSegmenterInstance | null = null
let loadPromise: Promise<void> | null = null
let loadFailed = false

/** Reused scratch canvases so per-frame calls do not allocate every time. */
let maskCanvas: HTMLCanvasElement | null = null
let maskCtx: CanvasRenderingContext2D | null = null
let outCanvas: HTMLCanvasElement | null = null
let outCtx: CanvasRenderingContext2D | null = null
/** Frame staging canvas: video frames are drawn here and the canvas (not
 * the video element) is handed to the segmenter — see segmentPersonFrame. */
let frameCanvas: HTMLCanvasElement | null = null
let frameCtx: CanvasRenderingContext2D | null = null

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Load the MediaPipe selfie-segmentation model. Safe to call repeatedly:
 * concurrent calls share one load, and a second call after a successful
 * load resolves immediately. If a load fails, the next call retries from
 * scratch (preferred delegate first — GPU on real GPUs, CPU on software
 * WebGL — with a one-time fallback to the other delegate). Rejects with a
 * plain Error carrying a human-readable message on failure.
 */
export async function loadSegmenter(
  onProgress?: (note: string) => void,
): Promise<void> {
  if (segmenter) return
  if (loadPromise) return loadPromise
  loadFailed = false

  loadPromise = (async () => {
    try {
      onProgress?.('Loading segmentation engine…')
      // Dynamic import of a remote ESM URL. `/* @vite-ignore */` keeps Vite
      // from trying to resolve/bundle the CDN URL at build time.
      const vision = (await import(
        /* @vite-ignore */ TASKS_VISION_URL
      )) as unknown as TasksVisionModule
      if (!vision?.FilesetResolver || !vision?.ImageSegmenter) {
        throw new Error('tasks-vision bundle did not export the expected API')
      }

      onProgress?.('Loading segmentation runtime…')
      const fileset = await vision.FilesetResolver.forVisionTasks(
        TASKS_VISION_WASM_URL,
      )

      onProgress?.('Downloading person-segmentation model…')
      // Software WebGL (headless SwiftShader, llvmpipe, basic renderers)
      // is far slower than the CPU delegate for this tiny model — the GPU
      // readback alone costs ~400 ms/frame — so use CPU there. Real GPUs
      // take the GPU path.
      const useCpu = isSoftwareWebGL()
      const options = (delegate: 'GPU' | 'CPU') => ({
        baseOptions: { modelAssetPath: SELFIE_MODEL_URL, delegate },
        runningMode: 'IMAGE' as const,
        outputCategoryMask: true,
        outputConfidenceMasks: true,
      })
      try {
        segmenter = await vision.ImageSegmenter.createFromOptions(
          fileset,
          options(useCpu ? 'CPU' : 'GPU'),
        )
      } catch (firstError) {
        // GPU creation failed (or the CPU path failed on a box without
        // WebGL at all): try the other delegate once before giving up.
        onProgress?.(
          useCpu
            ? 'CPU unavailable — retrying on GPU…'
            : 'GPU unavailable — retrying on CPU…',
        )
        try {
          segmenter = await vision.ImageSegmenter.createFromOptions(
            fileset,
            options(useCpu ? 'GPU' : 'CPU'),
          )
        } catch {
          // Report the original error: it is the more informative one
          // when both fail (usually a model-download failure).
          throw firstError
        }
      }

      onProgress?.('Segmentation ready')
    } catch (error) {
      loadFailed = true
      segmenter = null
      loadPromise = null
      const message =
        error instanceof Error ? error.message : String(error ?? 'unknown error')
      throw new Error(`Background removal could not load: ${message}`)
    }
  })()

  // Clear the shared promise once settled so a failed load can be retried.
  void loadPromise.then(
    () => {
      loadPromise = null
    },
    () => {
      // Already reset inside the catch above; nothing more to do.
    },
  )
  return loadPromise
}

/** True once `loadSegmenter` has resolved successfully. */
export function isSegmenterLoaded(): boolean {
  return segmenter !== null
}

/** True when a previous `loadSegmenter` call failed (for UI messaging). */
export function didSegmenterLoadFail(): boolean {
  return loadFailed
}

/**
 * Segment one frame and return a mask canvas at the requested size:
 * white (255) = person, black (0) = background.
 *
 * Returns null when the segmenter is not loaded, the source has no frame
 * ready yet, or anything goes wrong. Never throws.
 *
 * The returned canvas is owned by this module and reused across calls —
 * callers must draw/copy from it synchronously and must not keep it.
 * (The editor caches it keyed by `Math.round(video.currentTime * 10)` and
 * draws it in the same tick, per contract §8.)
 */
export async function segmentPersonFrame(
  source: HTMLVideoElement | HTMLCanvasElement,
  width: number,
  height: number,
): Promise<HTMLCanvasElement | null> {
  try {
    if (!segmenter) return null
    if (!Number.isFinite(width) || !Number.isFinite(height) || width < 1 || height < 1) {
      return null
    }
    if (source instanceof HTMLVideoElement) {
      // HAVE_CURRENT_DATA (2) or later, with real dimensions.
      if (source.readyState < 2 || source.videoWidth < 1 || source.videoHeight < 1) {
        return null
      }
    } else if (source.width < 1 || source.height < 1) {
      return null
    }

    // Segment the frame. Video elements are staged through an offscreen
    // canvas first: handing an HTMLVideoElement straight to the segmenter
    // is far slower (measured ~700 ms/frame vs ~6 ms via canvas on
    // software WebGL, same frame) because of the video-texture upload and
    // GPU readback. Drawing the current frame to a canvas costs ~1 ms.
    let input: HTMLVideoElement | HTMLCanvasElement = source
    if (source instanceof HTMLVideoElement) {
      if (!frameCanvas || frameCanvas.width !== width || frameCanvas.height !== height) {
        frameCanvas = document.createElement('canvas')
        frameCanvas.width = width
        frameCanvas.height = height
        frameCtx = frameCanvas.getContext('2d')
      }
      if (!frameCtx) return null
      frameCtx.drawImage(source, 0, 0, width, height)
      input = frameCanvas
    }

    // IMAGE mode: segment() returns the result synchronously.
    const result = segmenter.segment(input)
    try {
      // Primary source: the confidence mask. confidenceMasks[0] is the
      // person-class probability (1 = person, 0 = background, soft
      // edges) — verified pixel-by-pixel in the Playwright proof.
      // Fallback: the category mask, which for this model is INVERTED
      // (0 = person, 255 = background), so it must be flipped.
      const conf = result.confidenceMasks?.[0]
      let maskW = 0
      let maskH = 0
      let confData: Float32Array | null = null
      let catData: Uint8Array | null = null
      if (conf && conf.width > 0 && conf.height > 0) {
        confData = conf.getAsFloat32Array()
        maskW = conf.width
        maskH = conf.height
      } else {
        const cat = result.categoryMask
        if (!cat || cat.width < 1 || cat.height < 1) return null
        catData = cat.getAsUint8Array()
        maskW = cat.width
        maskH = cat.height
      }
      const n = maskW * maskH
      if (confData && confData.length < n) return null
      if (catData && catData.length < n) return null

      // Build the RGBA mask at the mask's native size. The grey value and
      // the alpha are the same: white/opaque = person, black/transparent
      // = background. That satisfies both the contract's "white = person"
      // description and the `destination-in` use in drawVideoFrame (§8),
      // which keys off alpha. Confidence gives soft edges; the category
      // fallback is a hard mask.
      if (!maskCanvas || maskCanvas.width !== maskW || maskCanvas.height !== maskH) {
        maskCanvas = document.createElement('canvas')
        maskCanvas.width = maskW
        maskCanvas.height = maskH
        maskCtx = maskCanvas.getContext('2d')
      }
      if (!maskCtx) return null
      const imageData = maskCtx.createImageData(maskW, maskH)
      const px = imageData.data
      if (confData) {
        for (let i = 0; i < n; i++) {
          const v = Math.round(Math.min(1, Math.max(0, confData[i])) * 255)
          const o = i * 4
          px[o] = v
          px[o + 1] = v
          px[o + 2] = v
          px[o + 3] = v
        }
      } else if (catData) {
        for (let i = 0; i < n; i++) {
          // Inverted category mask: 0 = person, 255 = background.
          const v = catData[i] < 128 ? 255 : 0
          const o = i * 4
          px[o] = v
          px[o + 1] = v
          px[o + 2] = v
          px[o + 3] = v
        }
      }
      maskCtx.putImageData(imageData, 0, 0)

      // Scale the mask to the requested output size (the mask comes back
      // at the input size, which matches when the video was staged at the
      // requested size, and is scaled up/down otherwise).
      if (!outCanvas || outCanvas.width !== width || outCanvas.height !== height) {
        outCanvas = document.createElement('canvas')
        outCanvas.width = width
        outCanvas.height = height
        outCtx = outCanvas.getContext('2d')
      }
      if (!outCtx) return null
      outCtx.imageSmoothingEnabled = true
      outCtx.clearRect(0, 0, width, height)
      outCtx.drawImage(maskCanvas, 0, 0, width, height)
      return outCanvas
    } finally {
      result.close()
    }
  } catch {
    // Contract: never throw. A null tells the caller to draw normally.
    return null
  }
}
