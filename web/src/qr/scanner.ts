import jsQR from 'jsqr';

interface BarcodeDetectorLike {
  detect(source: CanvasImageSource): Promise<Array<{ rawValue?: string }>>;
}

type BarcodeDetectorCtor = new (opts?: { formats?: string[] }) => BarcodeDetectorLike;

export class QrCameraScanner {
  private stream: MediaStream | null = null;
  private rafId: number | null = null;
  private scanningBusy = false;
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D | null;
  private detector: BarcodeDetectorLike | null = null;

  constructor() {
    this.canvas = document.createElement('canvas');
    this.ctx = this.canvas.getContext('2d', { willReadFrequently: true });
    const Ctor = (window as unknown as { BarcodeDetector?: BarcodeDetectorCtor }).BarcodeDetector;
    if (Ctor) {
      try {
        this.detector = new Ctor({ formats: ['qr_code'] });
      } catch {
        this.detector = null;
      }
    }
  }

  async start(
    videoEl: HTMLVideoElement,
    onResult: (rawQr: string) => void,
    onError: (msg: string) => void
  ): Promise<void> {
    this.stop();
    if (!navigator.mediaDevices?.getUserMedia) {
      onError('Camera API requires HTTPS or localhost. Use Manual QR JSON over plain HTTP.');
      return;
    }

    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: 'environment' },
          width: { ideal: 1280 },
          height: { ideal: 720 },
        },
        audio: false,
      });
      videoEl.setAttribute('autoplay', '');
      videoEl.setAttribute('playsinline', '');
      videoEl.muted = true;
      videoEl.srcObject = this.stream;
      await videoEl.play();

      const scanFrame = async () => {
        if (!this.stream) return;
        if (videoEl.readyState >= videoEl.HAVE_CURRENT_DATA && videoEl.videoWidth > 0 && !this.scanningBusy) {
          this.scanningBusy = true;
          try {
            if (this.detector) {
              const found = await this.detector.detect(videoEl);
              const val = found.find((b) => b.rawValue)?.rawValue;
              if (val) {
                this.stop();
                onResult(val);
                return;
              }
            }

            if (this.ctx) {
              // Downscale to max 640px wide so high-MP phone cameras don't stall jsQR
              const scale = Math.min(1, 640 / videoEl.videoWidth);
              const w = Math.round(videoEl.videoWidth * scale);
              const h = Math.round(videoEl.videoHeight * scale);
              this.canvas.width = w;
              this.canvas.height = h;
              this.ctx.drawImage(videoEl, 0, 0, w, h);
              const imageData = this.ctx.getImageData(0, 0, w, h);
              const code = jsQR(imageData.data, w, h, {
                inversionAttempts: 'attemptBoth',
              });
              if (code?.data) {
                this.stop();
                onResult(code.data);
                return;
              }
            }
          } catch {
            // Keep scanning on transient decode errors
          } finally {
            this.scanningBusy = false;
          }
        }
        if (this.stream) {
          this.rafId = requestAnimationFrame(() => {
            void scanFrame();
          });
        }
      };

      this.rafId = requestAnimationFrame(() => {
        void scanFrame();
      });
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Unable to start camera');
    }
  }

  stop(): void {
    this.scanningBusy = false;
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    if (this.stream) {
      this.stream.getTracks().forEach((t) => t.stop());
      this.stream = null;
    }
  }
}
