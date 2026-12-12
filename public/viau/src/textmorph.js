// Texto que vira o cais: "MONTRÉAL LIVE" desenhado em traços de luz no ar, na frente da câmera; depois cada traço voa,
// num arco, até um trecho do wireframe do terminal. Os traços da esquerda do texto vão para o sudoeste do cais e os da
// direita para o nordeste, na mesma ordem da varredura do wireframe, então o cais parece montado pelas letras.
// Contorno das letras: a fonte do título desenhada num canvas e percorrida em "marching squares".
import * as THREE from 'three/webgpu';
import { uniform, attribute, vec3, float, smoothstep, mix, clamp, sin } from 'three/tsl';

const CELL = 3;            // px por célula do contorno
const MAX = 7000;          // teto de traços

export class TextMorph {
  constructor(scene) { this.scene = scene; this.appear = uniform(0); this.morph = uniform(0); this.fade = uniform(1); this.mesh = null; }
  // text no plano (center, right, up) com largura `width` em metros; destinos tirados de wire.positions
  async build(text, { center, right, up, width }, wire) {
    try { await document.fonts.load('900 200px "Big Shoulders Display"'); } catch (e) { /* usa a reserva */ }
    const W = 1800, H = 320, cv = document.createElement('canvas'); cv.width = W; cv.height = H;
    const g = cv.getContext('2d', { willReadFrequently: true });
    let size = 250; g.font = `900 ${size}px "Big Shoulders Display", "Arial Narrow", sans-serif`;
    const tw = g.measureText(text).width; if (tw > W * 0.94) { size *= (W * 0.94) / tw; g.font = `900 ${size}px "Big Shoulders Display", "Arial Narrow", sans-serif`; }
    g.fillStyle = '#fff'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(text, W / 2, H / 2 + size * 0.04);
    const px = g.getImageData(0, 0, W, H).data, gw = Math.floor(W / CELL), gh = Math.floor(H / CELL);
    const on = (i, j) => px[((Math.min(H - 1, j * CELL)) * W + Math.min(W - 1, i * CELL)) * 4 + 3] > 127;
    // marching squares: um ou dois traços por célula, entre os pontos médios das arestas
    const segs = [];
    const mid = (i, j, e) => (e === 0 ? [i + 0.5, j] : e === 1 ? [i + 1, j + 0.5] : e === 2 ? [i + 0.5, j + 1] : [i, j + 0.5]);
    const T = { 1: [[3, 2]], 2: [[2, 1]], 3: [[3, 1]], 4: [[0, 1]], 5: [[3, 0], [2, 1]], 6: [[0, 2]], 7: [[3, 0]], 8: [[3, 0]], 9: [[0, 2]], 10: [[0, 1], [3, 2]], 11: [[0, 1]], 12: [[3, 1]], 13: [[2, 1]], 14: [[3, 2]] };
    for (let j = 0; j < gh - 1; j++) for (let i = 0; i < gw - 1; i++) {
      const c = (on(i, j) ? 8 : 0) | (on(i + 1, j) ? 4 : 0) | (on(i + 1, j + 1) ? 2 : 0) | (on(i, j + 1) ? 1 : 0);
      for (const [a, b] of T[c] || []) segs.push([mid(i, j, a), mid(i, j, b)]);
    }
    let list = segs; if (list.length > MAX) { const step = list.length / MAX; list = Array.from({ length: MAX }, (_, k) => segs[Math.floor(k * step)]); }
    const n = list.length;
    // traços do texto, da esquerda para a direita
    list.sort((a, b) => a[0][0] - b[0][0]);
    const toWorld = (u, v, out) => { const x = (u * CELL - W / 2) / W * width, y = (H / 2 - v * CELL) / W * width; out.copy(center).addScaledVector(right, x).addScaledVector(up, y); return out; };
    // destinos: traços sorteados do wireframe, em ordem de varredura (x + 0,35·z), do sudoeste para o nordeste
    const wp = wire.positions, wn = wp.length / 6, pick = [];
    for (let k = 0; k < n; k++) pick.push(Math.floor(Math.random() * wn));
    const front = (s) => wp[s * 6] + 0.35 * wp[s * 6 + 2];
    pick.sort((a, b) => front(a) - front(b));
    const A = new Float32Array(n * 6), B = new Float32Array(n * 6), D = new Float32Array(n * 2), U = new Float32Array(n * 2), R = new Float32Array(n * 2);
    const p = new THREE.Vector3();
    for (let k = 0; k < n; k++) {
      const [a, b] = list[k], s = pick[k];
      toWorld(a[0], a[1], p); A.set([p.x, p.y, p.z], k * 6); toWorld(b[0], b[1], p); A.set([p.x, p.y, p.z], k * 6 + 3);
      B.set(wp.subarray(s * 6, s * 6 + 6), k * 6);
      const d = Math.min(1, (k / n) * 0.8 + Math.random() * 0.2), u = a[0] / gw, r = 12 + Math.random() * 40;
      D[k * 2] = D[k * 2 + 1] = d; U[k * 2] = U[k * 2 + 1] = u; R[k * 2] = R[k * 2 + 1] = r;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(B.slice(), 3));
    geo.setAttribute('aStart', new THREE.BufferAttribute(A, 3)); geo.setAttribute('aEnd', new THREE.BufferAttribute(B, 3));
    geo.setAttribute('aDelay', new THREE.BufferAttribute(D, 1)); geo.setAttribute('aU', new THREE.BufferAttribute(U, 1)); geo.setAttribute('aArc', new THREE.BufferAttribute(R, 1));
    const mat = new THREE.LineBasicNodeMaterial({ transparent: true, depthWrite: false, fog: false, blending: THREE.AdditiveBlending });
    // voo de cada traço: começa conforme o atraso, faz um arco para cima e pousa no destino
    const k = smoothstep(0, 1, clamp(this.morph.sub(attribute('aDelay').mul(0.6)).div(0.4), 0, 1));
    const lift = vec3(0, 1, 0).mul(sin(k.mul(Math.PI)).mul(attribute('aArc')));
    mat.positionNode = mix(attribute('aStart'), attribute('aEnd'), k).add(lift);
    // o texto se escreve da esquerda para a direita; em voo fica mais quente; pousado, some no wireframe
    const shown = smoothstep(attribute('aU').sub(0.04), attribute('aU'), this.appear);
    mat.colorNode = mix(vec3(1.0, 0.97, 0.9), vec3(0.45, 0.78, 1.0), k);
    mat.opacityNode = shown.mul(this.fade).mul(float(1).sub(smoothstep(0.85, 1, k).mul(0.75)));
    this.mesh = new THREE.LineSegments(geo, mat); this.mesh.frustumCulled = false; this.mesh.renderOrder = 11; this.mesh.layers.set(1);
    this.scene.add(this.mesh);
    // frente da varredura do wireframe quando o traço do meio pousa (para sincronizar)
    this.frontMin = front(pick[0]); this.frontMax = front(pick[n - 1]);
    return this;
  }
  dispose() { if (!this.mesh) return; this.scene.remove(this.mesh); this.mesh.geometry.dispose(); this.mesh.material.dispose(); this.mesh = null; }
}
