/**
 * Sonido de motor sintetizado con Web Audio (sin ficheros de audio).
 * Frecuencia de encendido de un 4 cilindros = rpm / 30 Hz.
 * Safari exige crear/reanudar el AudioContext tras un gesto del usuario: se
 * llama a `unlock()` desde el botón «Empezar».
 */
export class EngineSound {
  private ctx: AudioContext | null = null;
  private osc1: OscillatorNode | null = null;
  private osc2: OscillatorNode | null = null;
  private filter: BiquadFilterNode | null = null;
  private gain: GainNode | null = null;

  /** Ruido de fondo (una sola fuente en bucle, tres filtros): rodadura y viento, lluvia y chirrido. */
  private noise: AudioBufferSourceNode | null = null;
  private road: { f: BiquadFilterNode; g: GainNode } | null = null;
  private rain: GainNode | null = null;
  private squeal: GainNode | null = null;
  private blinkOn = false;

  constructor(private enabled: boolean, private volume: number) {}

  unlock() {
    if (!this.enabled) return;
    try {
      const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return;
      if (!this.ctx) {
        const ctx = new Ctor();
        const gain = ctx.createGain();
        gain.gain.value = 0;
        const filter = ctx.createBiquadFilter();
        filter.type = 'lowpass';
        filter.frequency.value = 600;
        const o1 = ctx.createOscillator();
        o1.type = 'sawtooth';
        const o2 = ctx.createOscillator();
        o2.type = 'square';
        const g2 = ctx.createGain();
        g2.gain.value = 0.35;
        o1.connect(filter);
        o2.connect(g2).connect(filter);
        filter.connect(gain).connect(ctx.destination);
        o1.start();
        o2.start();
        this.addNoise(ctx);
        this.ctx = ctx;
        this.osc1 = o1;
        this.osc2 = o2;
        this.filter = filter;
        this.gain = gain;
      }
      void this.ctx.resume();
    } catch {
      this.ctx = null;
    }
  }

  private addNoise(ctx: AudioContext) {
    const len = ctx.sampleRate * 2;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    const branch = (type: BiquadFilterType, freq: number, q: number) => {
      const f = ctx.createBiquadFilter();
      f.type = type;
      f.frequency.value = freq;
      f.Q.value = q;
      const g = ctx.createGain();
      g.gain.value = 0;
      src.connect(f).connect(g).connect(ctx.destination);
      return { f, g };
    };
    this.road = branch('lowpass', 200, 0.5);
    this.rain = branch('bandpass', 3800, 0.5).g;
    this.squeal = branch('bandpass', 1150, 14).g;
    src.start();
    this.noise = src;
  }

  /** Clic del relé de los intermitentes. */
  private tick(high: boolean) {
    const ctx = this.ctx!, t = ctx.currentTime;
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = 'square';
    o.frequency.value = high ? 1500 : 1100;
    g.gain.setValueAtTime(0.03 * this.volume, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.025);
    o.connect(g).connect(ctx.destination);
    o.start(t);
    o.stop(t + 0.03);
  }

  /**
   * Ambiente: rodadura y viento según la velocidad (m/s), lluvia, chirrido de
   * neumáticos (0–1), relé de los intermitentes y si se oye desde dentro.
   */
  ambient(a: { speed: number; rain: boolean; skid: number; blink: boolean; inside: boolean }) {
    if (!this.ctx || !this.road || !this.rain || !this.squeal) return;
    const t = this.ctx.currentTime, v = this.volume;
    const k = Math.min(1, a.speed / 33);
    this.road.f.frequency.setTargetAtTime((a.inside ? 160 : 260) + k * (a.inside ? 520 : 1300), t, 0.15);
    this.road.g.gain.setTargetAtTime(k ** 1.3 * (a.rain ? 0.2 : 0.15) * v, t, 0.15);
    this.rain.gain.setTargetAtTime(a.rain ? (a.inside ? 0.035 : 0.055) * v : 0, t, 0.3);
    this.squeal.gain.setTargetAtTime(a.skid * (a.rain ? 0.25 : 0.8) * v, t, 0.04);
    if (a.blink !== this.blinkOn) {
      this.blinkOn = a.blink;
      if (a.inside) this.tick(a.blink);
    }
  }

  update(rpm: number, throttle: number, running: boolean) {
    if (!this.ctx || !this.osc1 || !this.osc2 || !this.filter || !this.gain) return;
    const t = this.ctx.currentTime;
    const f = Math.max(8, rpm / 30);
    this.osc1.frequency.setTargetAtTime(f, t, 0.03);
    this.osc2.frequency.setTargetAtTime(f / 2, t, 0.03);
    this.filter.frequency.setTargetAtTime(350 + throttle * 1400 + rpm * 0.12, t, 0.05);
    const level = running ? (0.05 + throttle * 0.07) * this.volume : 0;
    this.gain.gain.setTargetAtTime(level, t, 0.08);
  }

  /** Calado: golpe grave y corto mientras el motor se para. */
  stall() {
    if (!this.ctx || !this.enabled) return;
    try {
      const ctx = this.ctx, t = ctx.currentTime;
      const o = ctx.createOscillator();
      o.type = 'sawtooth';
      o.frequency.setValueAtTime(70, t);
      o.frequency.exponentialRampToValueAtTime(14, t + 0.45);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.22 * this.volume + 0.0001, t + 0.03);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.5);
      const f = ctx.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.value = 260;
      o.connect(f).connect(g).connect(ctx.destination);
      o.start(t);
      o.stop(t + 0.55);
    } catch {
      /* sin audio */
    }
  }

  suspend() {
    void this.ctx?.suspend();
  }

  resume() {
    void this.ctx?.resume();
  }

  dispose() {
    try {
      this.osc1?.stop();
      this.osc2?.stop();
      this.noise?.stop();
      void this.ctx?.close();
    } catch {
      /* ya cerrado */
    }
    this.ctx = null;
  }
}
