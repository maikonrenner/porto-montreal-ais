// Quatro níveis de qualidade. No alto o desenho sai na resolução real da tela até 2×, e no máximo em resolução nativa (até 3×): é o que tira o
// serrilhado de linhas finas (cabos, trilhos, cercas) junto com o MSAA. Abre sempre no máximo (ou no de ?qualidade=);
// trocar é pelo menu, e o nível não muda sozinho.
const PHONE = matchMedia('(pointer: coarse)').matches && Math.min(screen.width, screen.height) < 820;
export const TIERS = ['minima', 'simples', 'alta', 'maxima'];
export const SETTINGS = {
  maxima: { dpr: 3, shadow: 4096, particles: 1, workers: 1, props: 3, reflect: 1, post: true },
  alta: { dpr: 2, shadow: 2048, particles: 0.7, workers: 1, props: 3, reflect: 0.4, post: true },
  simples: { dpr: 1, shadow: 1024, particles: 0.35, workers: 0.5, props: 1, reflect: 0, post: false },
  minima: { dpr: 0.75, shadow: 0, particles: 0.15, workers: 0, props: 0, reflect: 0, post: false },
};
export const LABEL = { maxima: ['Máxima', 'Maximale', 'Max'], alta: ['Alta', 'Élevée', 'High'], simples: ['Simples', 'Simple', 'Simple'], minima: ['Mínima', 'Minimale', 'Min'] };

export class Quality {
  constructor() {
    const q = new URLSearchParams(location.search).get('qualidade');
    this.forced = TIERS.includes(q);
    this.tier = this.forced ? q : this.detect();
    this.win = []; this.slowWins = 0; this.t = 0; this.listeners = [];
  }
  // sempre a qualidade máxima; quem quiser menos escolhe no menu (ou ?qualidade= na URL)
  detect() { return 'maxima'; }
  // celular: "máxima" um pouco mais leve (resolução 2×, sombra 2048, reflexo menor), para caber na memória do navegador
  get s() {
    const s = SETTINGS[this.tier];
    return this.tier === 'maxima' && PHONE ? { ...s, dpr: 2, shadow: 2048, reflect: 0.5 } : s;
  }
  get index() { return TIERS.indexOf(this.tier); }
  set(tier) { if (!TIERS.includes(tier) || tier === this.tier) return; this.tier = tier; this.listeners.forEach((f) => f(this.s, tier)); }
  on(f) { this.listeners.push(f); }
  // o nível não muda sozinho; o que se ajusta é a densidade de pixels (resolução dinâmica): com quadros lentos
  // (média acima de ~22 ms) desce até 1×, com folga (abaixo de ~13 ms por 3 s) volta ao teto do nível
  sample(dt) {
    if (!this.renderer || dt <= 0) return;
    this.ft = this.ft ? this.ft + (dt - this.ft) * 0.08 : dt;
    this.t += dt; if (this.t < 0.5) return;
    const max = Math.min(window.devicePixelRatio || 1, this.s.dpr), min = Math.min(max, 1);
    let r = this.dpr ?? max;
    if (this.ft > 0.022 && r > min) { r = Math.max(min, r * 0.85); this.calm = 0; }
    else if (this.ft < 0.013 && r < max && (this.calm = (this.calm || 0) + this.t) > 3) { r = Math.min(max, r * 1.1); this.calm = 0; }
    this.t = 0;
    if (r !== this.dpr) { this.dpr = r; this.renderer.setPixelRatio(r); this.renderer.setSize(innerWidth, innerHeight, false); }
  }
  reset() { this.dpr = null; this.ft = 0; }

}
