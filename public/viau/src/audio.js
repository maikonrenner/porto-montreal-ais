// Som ambiente gerado no navegador (nenhum arquivo de áudio): vento e água em ruído filtrado, o zumbido
// do terminal e uma batida grave quando um contêiner assenta. (O bipe de ré dos pórticos saiu: incomodava com o som
// ligado por padrão.)
export class Ambience {
  constructor() { this.on = false; this.ctx = null; this.nextBeep = 3; this.nextGull = 25 + Math.random() * 30; }
  // silent: cria e destrava o áudio sem som (no primeiro toque da página, durante a abertura); o volume sobe depois
  start(silent = false) {
    if (this.ctx) { this.ctx.resume(); if (silent) return; this.on = true; this.master.gain.setTargetAtTime(0.5, this.ctx.currentTime, 0.4); return; }
    const C = window.AudioContext || window.webkitAudioContext; if (!C) return;
    const ctx = this.ctx = new C(); this.on = !silent;
    this.master = ctx.createGain(); this.master.gain.value = 0; this.master.connect(ctx.destination);
    if (!silent) this.master.gain.setTargetAtTime(0.5, ctx.currentTime, 0.6);
    // ruído marrom → vento e água
    const len = ctx.sampleRate * 4, buf = ctx.createBuffer(1, len, ctx.sampleRate), d = buf.getChannelData(0);
    let last = 0; for (let i = 0; i < len; i++) { const w = Math.random() * 2 - 1; last = (last + 0.02 * w) / 1.02; d[i] = last * 3.5; }
    const src = ctx.createBufferSource(); src.buffer = buf; src.loop = true;
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 520;
    this.wind = ctx.createGain(); this.wind.gain.value = 0.45;
    src.connect(lp).connect(this.wind).connect(this.master); src.start();
    // zumbido elétrico dos guindastes
    const hum = ctx.createOscillator(); hum.type = 'sawtooth'; hum.frequency.value = 60;
    const hf = ctx.createBiquadFilter(); hf.type = 'lowpass'; hf.frequency.value = 180;
    const hg = ctx.createGain(); hg.gain.value = 0.025; hum.connect(hf).connect(hg).connect(this.master); hum.start();
  }
  stop() { if (!this.ctx) return; this.on = false; this.master.gain.setTargetAtTime(0, this.ctx.currentTime, 0.25); }
  beep() {
    if (!this.on) return; const ctx = this.ctx, t0 = ctx.currentTime;
    for (let i = 0; i < 3; i++) {
      const o = ctx.createOscillator(), g = ctx.createGain(); o.type = 'square'; o.frequency.value = 1180;
      g.gain.setValueAtTime(0, t0 + i * 0.5); g.gain.linearRampToValueAtTime(0.018, t0 + i * 0.5 + 0.02); g.gain.linearRampToValueAtTime(0, t0 + i * 0.5 + 0.28);
      o.connect(g).connect(this.master); o.start(t0 + i * 0.5); o.stop(t0 + i * 0.5 + 0.3);
    }
  }
  // grito de gaivota-prateada: uma série de notas "kiau" (sobe rápido e cai), cada vez mais juntas no chamado longo,
  // ou duas ou três notas curtas de alarme. Tom, duração, distância (volume e abafamento) e lado variam a cada grito.
  gull(dist = 0.5) {
    if (!this.on) return; const ctx = this.ctx, t0 = ctx.currentTime + 0.05, R = Math.random;
    const out = ctx.createGain(); out.gain.value = 0.065 * (1 - dist * 0.75);
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 5200 - dist * 3200;
    const pan = ctx.createStereoPanner ? ctx.createStereoPanner() : null; if (pan) pan.pan.value = R() * 1.6 - 0.8;
    out.connect(lp); (pan ? lp.connect(pan) : lp).connect(this.master);
    const long = R() < 0.55, n = long ? 4 + Math.floor(R() * 4) : 2 + Math.floor(R() * 2), base = 0.92 + R() * 0.2;
    let t = t0;
    for (let i = 0; i < n; i++) {
      const d = long ? (i === 0 ? 0.42 : 0.26 - i * 0.012) : 0.14, f = 1080 * base * (long && i === 0 ? 0.86 : 1);
      const o = ctx.createOscillator(), o2 = ctx.createOscillator(), bp = ctx.createBiquadFilter(), g = ctx.createGain();
      o.type = 'sawtooth'; o2.type = 'square'; o2.detune.value = 9;
      for (const x of [o, o2]) { x.frequency.setValueAtTime(f * 0.82, t); x.frequency.linearRampToValueAtTime(f * 1.32, t + d * 0.28); x.frequency.exponentialRampToValueAtTime(f * 0.72, t + d); }
      bp.type = 'bandpass'; bp.frequency.value = 2400 * base; bp.Q.value = 2.2;
      const g2 = ctx.createGain(); g2.gain.value = 0.35; o2.connect(g2).connect(bp); o.connect(bp).connect(g).connect(out);
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(1, t + 0.025); g.gain.setValueAtTime(1, t + d * 0.6); g.gain.exponentialRampToValueAtTime(0.0001, t + d);
      o.start(t); o2.start(t); o.stop(t + d + 0.02); o2.stop(t + d + 0.02);
      t += d + (long ? 0.06 + R() * 0.05 : 0.09);
    }
  }
  thud() {
    if (!this.on) return; const ctx = this.ctx, t0 = ctx.currentTime;
    const o = ctx.createOscillator(), g = ctx.createGain(); o.type = 'sine'; o.frequency.setValueAtTime(90, t0); o.frequency.exponentialRampToValueAtTime(38, t0 + 0.35);
    g.gain.setValueAtTime(0.12, t0); g.gain.exponentialRampToValueAtTime(0.001, t0 + 0.5); o.connect(g).connect(this.master); o.start(t0); o.stop(t0 + 0.55);
  }
  // birds: { air: gaivotas voando, night: true à noite }
  update(dt, ops, weather, birds) {
    if (!this.on) return;
    // gaivotas: de dia, mais gritos com mais gaivotas no ar; à noite (pousadas) quase nenhum; com chuva forte, menos
    if (birds) {
      this.nextGull -= dt;
      if (this.nextGull <= 0) {
        // só de vez em quando: ~1 a 2 min com várias no ar, 2 a 4 min com poucas; à noite, nenhum
        const k = (0.5 + birds.air * 0.08) * (1 - Math.min(0.8, (weather.rain || 0) + (weather.snow || 0) * 0.5));
        this.nextGull = (60 + Math.random() * 60) / Math.max(0.1, k);
        if (!birds.night) this.gull(0.35 + Math.random() * 0.6);
      }
    }
    if (this.wind) this.wind.gain.value = 0.35 + Math.min(0.5, (weather.rain || 0) * 0.5 + (weather.fog || 0) * 0.1);
  }
}
