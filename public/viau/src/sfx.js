// Trilha da abertura, gerada no navegador (nenhum arquivo de áudio): um grave de tensão que cresce no escuro, uma
// subida de ruído até o impacto, o impacto grave com reverberação quando o mundo "acende", um sopro no voo e estalos
// curtos quando as linhas do cais se formam. A narração usa a voz do sistema (Web Speech), em francês ou inglês.
export class Sfx {
  // ctx opcional: um OfflineAudioContext renderiza a trilha em arquivo (vídeo da abertura)
  constructor(offline) {
    const C = window.AudioContext || window.webkitAudioContext;
    this.ok = !!(offline || C); if (!this.ok) return;
    const ctx = this.ctx = offline || new C();
    this.out = ctx.createDynamicsCompressor(); this.out.threshold.value = -14; this.out.ratio.value = 4; this.out.connect(ctx.destination);
    this.master = ctx.createGain(); this.master.gain.value = 0.9; this.master.connect(this.out);
    // reverberação: resposta de impulso gerada (ruído que decai em ~3 s)
    const len = ctx.sampleRate * 3.2, ir = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let c = 0; c < 2; c++) { const d = ir.getChannelData(c); for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 2.6); }
    this.verb = ctx.createConvolver(); this.verb.buffer = ir;
    const vg = ctx.createGain(); vg.gain.value = 0.55; this.verb.connect(vg).connect(this.master);
    const nl = ctx.sampleRate * 2, nb = ctx.createBuffer(1, nl, ctx.sampleRate), nd = nb.getChannelData(0);
    for (let i = 0; i < nl; i++) nd[i] = Math.random() * 2 - 1;
    this.noiseBuf = nb;
  }
  get now() { return this.ctx.currentTime; }
  resume() { return this.ok ? this.ctx.resume() : Promise.resolve(); }
  noise() { const s = this.ctx.createBufferSource(); s.buffer = this.noiseBuf; s.loop = true; return s; }
  env(g, t, a, peak, hold, rel) { g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(peak, t + a); g.gain.setValueAtTime(peak, t + a + hold); g.gain.exponentialRampToValueAtTime(0.0001, t + a + hold + rel); }

  // grave de tensão: duas serras desafinadas em lá (55 Hz) por um passa-baixa que respira, e um sub em mi
  drone(t, dur) {
    const ctx = this.ctx, g = ctx.createGain(), lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 140; lp.Q.value = 6;
    const lfo = ctx.createOscillator(), lg = ctx.createGain(); lfo.frequency.value = 0.18; lg.gain.value = 60; lfo.connect(lg).connect(lp.frequency);
    lp.frequency.setValueAtTime(110, t); lp.frequency.linearRampToValueAtTime(420, t + dur);
    const oscs = [55, 55.4, 41.2].map((f, i) => { const o = ctx.createOscillator(); o.type = i < 2 ? 'sawtooth' : 'sine'; o.frequency.value = f; o.connect(i < 2 ? lp : g); return o; });
    lp.connect(g); g.connect(this.master); g.connect(this.verb);
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.32, t + 3); g.gain.setValueAtTime(0.32, t + dur - 0.05); g.gain.exponentialRampToValueAtTime(0.0001, t + dur + 0.6);
    for (const o of [...oscs, lfo]) { o.start(t); o.stop(t + dur + 0.8); }
  }
  // subida: ruído num passa-banda que sobe de 150 Hz a 7 kHz, mais um tom que sobe uma oitava e meia
  riser(t, dur) {
    const ctx = this.ctx, n = this.noise(), bp = ctx.createBiquadFilter(), g = ctx.createGain();
    bp.type = 'bandpass'; bp.Q.value = 8; bp.frequency.setValueAtTime(150, t); bp.frequency.exponentialRampToValueAtTime(7000, t + dur);
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.5, t + dur); g.gain.linearRampToValueAtTime(0.0001, t + dur + 0.05);
    n.connect(bp).connect(g); g.connect(this.master); g.connect(this.verb); n.start(t); n.stop(t + dur + 0.1);
    const o = this.ctx.createOscillator(), og = this.ctx.createGain(); o.type = 'triangle';
    o.frequency.setValueAtTime(220, t); o.frequency.exponentialRampToValueAtTime(620, t + dur);
    og.gain.setValueAtTime(0.0001, t); og.gain.exponentialRampToValueAtTime(0.06, t + dur); og.gain.linearRampToValueAtTime(0.0001, t + dur + 0.05);
    o.connect(og).connect(this.verb); o.start(t); o.stop(t + dur + 0.1);
  }
  // impacto: acorde grave distorcido que abre e fecha, queda do sub de 70 a 28 Hz e uma explosão de ruído curta
  hit(t) {
    const ctx = this.ctx, lp = ctx.createBiquadFilter(), ws = ctx.createWaveShaper(), g = ctx.createGain();
    const curve = new Float32Array(1024); for (let i = 0; i < 1024; i++) { const x = i / 512 - 1; curve[i] = Math.tanh(3.2 * x); } ws.curve = curve;
    lp.type = 'lowpass'; lp.frequency.setValueAtTime(3200, t); lp.frequency.exponentialRampToValueAtTime(160, t + 3.5);
    [55, 82.41, 110, 164.8].forEach((f, i) => { const o = ctx.createOscillator(); o.type = 'sawtooth'; o.frequency.value = f; o.detune.value = (i - 1.5) * 6; o.connect(ws); o.start(t); o.stop(t + 5); });
    ws.connect(lp).connect(g); g.connect(this.master); g.connect(this.verb); this.env(g, t, 0.015, 0.5, 0.25, 4);
    const sub = ctx.createOscillator(), sg = ctx.createGain(); sub.type = 'sine'; sub.frequency.setValueAtTime(70, t); sub.frequency.exponentialRampToValueAtTime(28, t + 1.6);
    sub.connect(sg).connect(this.master); this.env(sg, t, 0.01, 0.9, 0.1, 2.4); sub.start(t); sub.stop(t + 3);
    const n = this.noise(), nf = ctx.createBiquadFilter(), ng = ctx.createGain(); nf.type = 'lowpass'; nf.frequency.value = 2400;
    n.connect(nf).connect(ng); ng.connect(this.master); ng.connect(this.verb); this.env(ng, t, 0.005, 0.5, 0.02, 0.7); n.start(t); n.stop(t + 1);
  }
  // sopro do voo: ruído num passa-baixa que abre e fecha
  whoosh(t, dur) {
    const ctx = this.ctx, n = this.noise(), lp = ctx.createBiquadFilter(), g = ctx.createGain(); lp.type = 'lowpass';
    lp.frequency.setValueAtTime(300, t); lp.frequency.exponentialRampToValueAtTime(2600, t + dur * 0.45); lp.frequency.exponentialRampToValueAtTime(260, t + dur);
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.2, t + dur * 0.45); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    n.connect(lp).connect(g); g.connect(this.master); n.start(t); n.stop(t + dur + 0.1);
  }
  // estalo curto de linha se formando (agudo, seco, com um pouco de eco)
  tick(t, f = 1600) {
    const ctx = this.ctx, o = ctx.createOscillator(), g = ctx.createGain(); o.type = 'sine'; o.frequency.setValueAtTime(f, t); o.frequency.exponentialRampToValueAtTime(f * 0.6, t + 0.08);
    o.connect(g); g.connect(this.master); g.connect(this.verb); this.env(g, t, 0.003, 0.07, 0.01, 0.12); o.start(t); o.stop(t + 0.2);
  }
  // rio ao fundo: ruído marrom num passa-baixa que respira
  water(t, dur) {
    const ctx = this.ctx, n = ctx.createBufferSource(), len = ctx.sampleRate * 3, b = ctx.createBuffer(1, len, ctx.sampleRate), d = b.getChannelData(0);
    let last = 0; for (let i = 0; i < len; i++) { last = (last + 0.02 * (Math.random() * 2 - 1)) / 1.02; d[i] = last * 3.5; }
    n.buffer = b; n.loop = true;
    const lp = ctx.createBiquadFilter(), g = ctx.createGain(); lp.type = 'lowpass'; lp.frequency.value = 700;
    const lfo = ctx.createOscillator(), lg = ctx.createGain(); lfo.frequency.value = 0.25; lg.gain.value = 0.06; lfo.connect(lg).connect(g.gain);
    g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(0.22, t + 1.2); g.gain.setValueAtTime(0.22, t + dur - 1); g.gain.linearRampToValueAtTime(0.0001, t + dur);
    n.connect(lp).connect(g).connect(this.master); n.start(t); n.stop(t + dur + 0.1); lfo.start(t); lfo.stop(t + dur + 0.1);
  }
  // grito de gaivota ("kyow"): serra num passa-banda, frequência caindo, três vezes
  gull(t, gain = 0.1) {
    const ctx = this.ctx;
    for (let k = 0; k < 3; k++) {
      const t0 = t + k * 0.32, o = ctx.createOscillator(), bp = ctx.createBiquadFilter(), g = ctx.createGain();
      o.type = 'sawtooth'; o.frequency.setValueAtTime(1250 - k * 40, t0); o.frequency.exponentialRampToValueAtTime(760, t0 + 0.24);
      bp.type = 'bandpass'; bp.frequency.value = 2300; bp.Q.value = 3;
      o.connect(bp).connect(g); g.connect(this.master); g.connect(this.verb); this.env(g, t0, 0.02, gain, 0.08, 0.14); o.start(t0); o.stop(t0 + 0.3);
    }
  }
  // buzina de navio: acorde grave (fá#1/dó#2/fá#2) de serras, passa-baixa, leve vibrato e eco das paredes do porto
  horn(t, dur = 2.6) {
    const ctx = this.ctx, lp = ctx.createBiquadFilter(), g = ctx.createGain(), ws = ctx.createWaveShaper();
    const curve = new Float32Array(1024); for (let i = 0; i < 1024; i++) { const x = i / 512 - 1; curve[i] = Math.tanh(1.8 * x); } ws.curve = curve;
    lp.type = 'lowpass'; lp.frequency.value = 950; lp.Q.value = 1.2;
    const vib = ctx.createOscillator(), vg = ctx.createGain(); vib.frequency.value = 4.5; vg.gain.value = 0.6;
    [92.5, 138.6, 185].forEach((f, i) => { const o = ctx.createOscillator(); o.type = i === 2 ? 'square' : 'sawtooth'; o.frequency.value = f; vib.connect(vg).connect(o.frequency); o.connect(ws); o.start(t); o.stop(t + dur + 1.2); });
    ws.connect(lp).connect(g); g.connect(this.master);
    const echo = ctx.createDelay(1.5), eg = ctx.createGain(); echo.delayTime.value = 0.62; eg.gain.value = 0.32; g.connect(echo).connect(eg).connect(this.verb); eg.connect(this.master);
    const vs = ctx.createGain(); vs.gain.value = 0.9; g.connect(vs).connect(this.verb);
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.55, t + 0.22); g.gain.setValueAtTime(0.55, t + dur); g.gain.exponentialRampToValueAtTime(0.0001, t + dur + 0.9);
    vib.start(t); vib.stop(t + dur + 1.2);
  }
  // bater de asas assustado: batidas de ruído grave em ritmo rápido
  flaps(t, n = 7, rate = 6.5) {
    const ctx = this.ctx;
    for (let k = 0; k < n; k++) {
      const t0 = t + k / rate, src = this.noise(), bp = ctx.createBiquadFilter(), g = ctx.createGain();
      bp.type = 'bandpass'; bp.frequency.value = 380; bp.Q.value = 1.4;
      src.connect(bp).connect(g).connect(this.master); this.env(g, t0, 0.01, 0.22 * (1 - k / (n + 2)), 0.02, 0.09); src.start(t0); src.stop(t0 + 0.15);
    }
  }
  get running() { return this.ok && this.ctx.state === 'running'; }
  decode(ab) { return this.ok ? this.ctx.decodeAudioData(ab.slice(0)) : Promise.reject(new Error('sem áudio')); }
  // narração: o áudio entra limpo, com um pouco de reverberação; os efeitos baixam enquanto a voz fala
  voice(buf, t) {
    const ctx = this.ctx, s = ctx.createBufferSource(), g = ctx.createGain(), send = ctx.createGain();
    s.buffer = buf; g.gain.value = 1.15; send.gain.value = 0.12;
    s.connect(g).connect(this.out); s.connect(send).connect(this.verb); s.start(t);
    const m = this.master.gain; m.setTargetAtTime(0.45, t, 0.08); m.setTargetAtTime(0.9, t + buf.duration, 0.4);
    return t + buf.duration;
  }
  fadeOut(sec = 1.2) { if (!this.ok) return; const g = this.master.gain; g.cancelScheduledValues(this.now); g.setValueAtTime(g.value, this.now); g.linearRampToValueAtTime(0, this.now + sec); }
  close() { if (this.ok) setTimeout(() => this.ctx.close().catch(() => {}), 2500); }
}

// (a narração agora são áudios gravados com o Kokoro, tocados por Sfx.voice; a voz do sistema fica só como reserva)
// narração: escolhe uma voz do sistema no idioma da página (fr-CA de preferência); devolve null se não houver voz
export function pickVoice(lang) {
  const all = (window.speechSynthesis && speechSynthesis.getVoices()) || [];
  const want = lang === 'en' ? ['en-CA', 'en-GB', 'en-US', 'en'] : ['fr-CA', 'fr-FR', 'fr'];
  for (const w of want) { const v = all.find((x) => x.lang && x.lang.replace('_', '-').toLowerCase().startsWith(w.toLowerCase())); if (v) return v; }
  return null;
}
export function say(text, voice, lang) {
  if (!window.speechSynthesis) return;
  const u = new SpeechSynthesisUtterance(text);
  u.lang = voice ? voice.lang : (lang === 'en' ? 'en-CA' : 'fr-CA'); if (voice) u.voice = voice;
  u.rate = 0.88; u.pitch = 0.82; u.volume = 1;
  speechSynthesis.speak(u);
}
