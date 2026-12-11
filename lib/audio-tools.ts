/** One playback owner across same-origin tabs. Unsupported browsers stay muted rather than risk echo. */
export class PlaybackOwner {
  private closed = false;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private release: (() => void) | undefined;
  constructor(private changed: (owns: boolean) => void) {}
  start() {
    if (!navigator.locks) { this.changed(false); return; }
    void navigator.locks.request("ags-admin-csc-playback", { ifAvailable: true }, async (lock) => {
      if (this.closed) return;
      if (!lock) {
        this.changed(false);
        this.timer = setTimeout(() => this.start(), 2000);
        return;
      }
      this.changed(true);
      await new Promise<void>((resolve) => { this.release = resolve; });
    }).catch(() => this.changed(false));
  }
  stop() {
    this.closed = true;
    clearTimeout(this.timer);
    this.release?.();
    this.changed(false);
  }
}

/** Meter only: source connects to analyser, never speakers (no local mic feedback). */
export class AudioMeter {
  private ctx: AudioContext | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private analyser: AnalyserNode | null = null;
  attach(track: MediaStreamTrack | null) {
    this.stop();
    if (!track) return;
    try {
      this.ctx = new AudioContext();
      this.source = this.ctx.createMediaStreamSource(new MediaStream([track]));
      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = 256;
      this.source.connect(this.analyser);
    } catch { this.stop(); }
  }
  resume() { void this.ctx?.resume().catch(() => {}); }
  level() {
    if (!this.analyser || this.ctx?.state !== "running") return 0;
    const samples = new Uint8Array(this.analyser.fftSize);
    this.analyser.getByteTimeDomainData(samples);
    const rms = Math.sqrt(samples.reduce((sum, x) => sum + ((x - 128) / 128) ** 2, 0) / samples.length);
    return Math.min(100, Math.round(rms * 400));
  }
  stop() {
    this.source?.disconnect();
    this.analyser?.disconnect();
    void this.ctx?.close().catch(() => {});
    this.source = null;
    this.analyser = null;
    this.ctx = null;
  }
}