type Detector = { detect(source: HTMLVideoElement): Promise<{ rawValue: string }[]> }
type DetectorConstructor = new (params: { formats: string[] }) => Detector

function nativeReader() {
  const Detector = (window as Window & { BarcodeDetector?: DetectorConstructor }).BarcodeDetector
  try {
    return Detector && new Detector({ formats: ['qr_code'] })
  } catch {
    return undefined
  }
}

// Cap CPU work on high-resolution phones. Most frames retain the full field
// of view. Every third attempt gives a small centred code more pixels.
function sample(canvas: HTMLCanvasElement, video: HTMLVideoElement, centre: boolean) {
  const { videoWidth: w, videoHeight: h } = video
  const side = Math.min(w, h) * 0.72
  const width = centre ? side : w
  const height = centre ? side : h
  const scale = Math.min(1, 720 / Math.max(width, height))
  const x = Math.round(width * scale),
    y = Math.round(height * scale)
  if (canvas.width !== x) canvas.width = x
  if (canvas.height !== y) canvas.height = y
  canvas
    .getContext('2d', { willReadFrequently: true })!
    .drawImage(video, (w - width) / 2, (h - height) / 2, width, height, 0, 0, x, y)
}

export async function readTerminalFrames(
  video: HTMLVideoElement,
  signal: AbortSignal,
  read: (value: string) => void,
) {
  if (!window.isSecureContext || !navigator.mediaDevices) throw new Error('camera unavailable')
  let native = nativeReader()
  let fallback: import('@zxing/browser').BrowserQRCodeReader | undefined
  let loadFailed = false
  // Start both paths at once. Neither a slow native detector nor the JS chunk
  // should delay camera permission or block the other decoder.
  void import('@zxing/browser')
    .then(({ BrowserQRCodeReader }) => {
      if (!signal.aborted) fallback = new BrowserQRCodeReader()
    })
    .catch(() => {
      loadFailed = true
    })
  const stream = await navigator.mediaDevices.getUserMedia({
    video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
    audio: false,
  })
  const release = () => stream.getTracks().forEach((t) => t.stop())
  if (signal.aborted) return release()
  let timer: number | undefined
  signal.addEventListener(
    'abort',
    () => {
      window.clearTimeout(timer)
      release()
      if (video.srcObject === stream) video.srcObject = null
    },
    { once: true },
  )
  const track = stream.getVideoTracks()[0]
  const caps = track?.getCapabilities?.() as { focusMode?: string[] } | undefined
  if (caps?.focusMode?.includes('continuous')) {
    void track
      .applyConstraints({ advanced: [{ focusMode: 'continuous' } as MediaTrackConstraintSet] })
      .catch(() => {})
  }
  video.srcObject = stream
  await video.play()
  if (signal.aborted) return
  const canvas = document.createElement('canvas')
  let busy = false,
    attempt = 0
  return new Promise<void>((resolve, reject) => {
    signal.addEventListener('abort', () => resolve(), { once: true })
    function frame() {
      if (signal.aborted) return
      if (stream.active === false || (!native && loadFailed))
        return reject(new Error('camera unavailable'))
      if (video.readyState < 2 || !video.videoWidth || !video.videoHeight || document.hidden) {
        timer = window.setTimeout(frame, document.hidden ? 250 : 32)
        return
      }
      if (native && !busy) {
        busy = true
        native
          .detect(video)
          .then((results) => {
            if (!signal.aborted && results.length) read(results[0].rawValue)
          })
          .catch(() => {
            native = undefined
          })
          .finally(() => {
            busy = false
          })
      }
      if (fallback && (!native || attempt > 0)) {
        sample(canvas, video, attempt % 3 === 2)
        let result: string | undefined
        try {
          result = fallback.decodeFromCanvas(canvas).getText()
        } catch {
          /* No complete QR in this frame. */
        }
        if (result) read(result)
      }
      attempt++
      if (!signal.aborted) timer = window.setTimeout(frame, 90)
    }
    frame()
  })
}
