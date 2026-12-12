// Gaivota da abertura (gaivota-prateada, Larus argentatus), em tamanho real (~60 cm, 1,4 m de envergadura): a câmera
// chega a 2 m dela. Corpo torneado numa peça só (cauda, peito, pescoço e cabeça), dorso cinza-pérola em degradê, asas
// curvas com borda de penas e arqueamento, e as penas primárias pretas de ponta branca abertas em leque. Asas em dois
// segmentos com articulação (ombro e "pulso") para o bater de asas e o planeio parecerem de ave.
import * as THREE from 'three/webgpu';

const C_WHITE = new THREE.Color('#f3f4f1'), C_GREY = new THREE.Color('#9fa9b1'), C_UNDER = new THREE.Color('#dfe3e4');
const mat = (o) => new THREE.MeshStandardMaterial({ roughness: 0.78, metalness: 0, ...o });

// corpo: perfil girado em torno do eixo, depois deitado com a frente em +x
function bodyGeo() {
  const prof = [[0.0, -0.3], [0.018, -0.27], [0.04, -0.21], [0.07, -0.12], [0.088, -0.03], [0.092, 0.04], [0.082, 0.11], [0.058, 0.17],
    [0.046, 0.2], [0.05, 0.23], [0.053, 0.27], [0.045, 0.31], [0.026, 0.335], [0.0, 0.345]].map(([r, y]) => new THREE.Vector2(r, y));
  const g = new THREE.LatheGeometry(prof, 40);
  g.rotateZ(-Math.PI / 2);                       // eixo y → x (cabeça à frente)
  const p = g.attributes.position, col = [];
  for (let i = 0; i < p.count; i++) {
    let x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    // corpo um pouco achatado e a cabeça levantada (pescoço curvo)
    z *= 0.86; y *= 0.92; if (x > 0.16) y += (x - 0.16) * 0.35;
    p.setXYZ(i, x, y, z);
    // dorso cinza só no meio do corpo, por cima; o resto branco
    const top = THREE.MathUtils.smoothstep(y - (x > 0.16 ? (x - 0.16) * 0.35 : 0), 0.01, 0.05), mid = THREE.MathUtils.smoothstep(x, -0.2, -0.1) * (1 - THREE.MathUtils.smoothstep(x, 0.1, 0.17));
    const c = C_WHITE.clone().lerp(C_GREY, top * mid); col.push(c.r, c.g, c.b);
  }
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.computeVertexNormals();
  return g;
}

// painel de asa a partir de um contorno (u = envergadura, v = corda, bordo de ataque em v > 0), arqueado e montado
// com a envergadura em ±z e a corda em x
function wingGeo(outline, s, camber) {
  const sh = new THREE.Shape(outline.map(([u, v]) => new THREE.Vector2(u, v)));
  const g = new THREE.ShapeGeometry(sh, 16), p = g.attributes.position;
  let vmin = Infinity, vmax = -Infinity, umax = 0;
  for (let i = 0; i < p.count; i++) { vmin = Math.min(vmin, p.getY(i)); vmax = Math.max(vmax, p.getY(i)); umax = Math.max(umax, p.getX(i)); }
  for (let i = 0; i < p.count; i++) {
    const u = p.getX(i), v = p.getY(i), k = (v - vmin) / (vmax - vmin);
    p.setXYZ(i, v, camber * Math.sin(Math.PI * k) * (1 - 0.6 * u / umax), u * s);
  }
  g.computeVertexNormals();
  return g;
}
// borda de fuga recortada em penas: pontos ao longo do contorno de trás
function scalloped(u0, u1, v, n, depth) {
  const pts = [];
  for (let i = 0; i <= n; i++) { const u = u0 + (u1 - u0) * (i / n); pts.push([u, v - (i % 2 ? depth : 0)]); }
  return pts;
}

export class HeroGull {
  constructor(scene) {
    const g = this.group = new THREE.Group(); scene.add(g);
    const body = new THREE.Mesh(bodyGeo(), mat({ vertexColors: true })); g.add(body);
    // bico amarelo levemente curvo, com a mancha vermelha; olho claro com pupila
    const beakG = new THREE.ConeGeometry(0.014, 0.075, 12); beakG.rotateZ(-Math.PI / 2); beakG.translate(0.037, 0, 0);
    const beak = new THREE.Mesh(beakG, mat({ color: '#f0c330', roughness: 0.35 })); beak.position.set(0.335, 0.083, 0); beak.rotation.z = -0.1; g.add(beak);
    const red = new THREE.Mesh(new THREE.SphereGeometry(0.006, 10, 8), mat({ color: '#d6392b', roughness: 0.35 })); red.position.set(0.39, 0.074, 0); g.add(red);
    for (const s of [-1, 1]) {
      const e = new THREE.Mesh(new THREE.SphereGeometry(0.0085, 12, 10), mat({ color: '#e9d36a', roughness: 0.25 })); e.position.set(0.305, 0.1, 0.036 * s); g.add(e);
      const pu = new THREE.Mesh(new THREE.SphereGeometry(0.0045, 10, 8), mat({ color: '#0d0d0f', roughness: 0.15 })); pu.position.set(0.311, 0.101, 0.041 * s); g.add(pu);
    }
    // cauda em leque, branca
    const tail = new THREE.Mesh(wingGeo([[0, 0.05], [0.13, 0.075], [0.15, 0.0], [0.13, -0.075], [0, -0.05]], 1, 0.008), mat({ color: '#f3f4f1', side: THREE.DoubleSide }));
    tail.geometry.rotateY(-Math.PI / 2); tail.position.set(-0.26, 0.01, 0); g.add(tail);
    // patas rosadas recolhidas
    for (const s of [-1, 1]) { const l = new THREE.Mesh(new THREE.CapsuleGeometry(0.006, 0.07, 4, 8), mat({ color: '#d9a49a' })); l.rotation.z = Math.PI / 2 - 0.25; l.position.set(-0.2, -0.06, 0.025 * s); g.add(l); }
    const grey = mat({ color: C_GREY, side: THREE.DoubleSide }), black = mat({ color: '#18191c', side: THREE.DoubleSide, roughness: 0.6 }), white = mat({ color: C_UNDER, side: THREE.DoubleSide });
    // asas: braço (cinza, borda de fuga recortada) → pulso → mão afilada e varrida para trás → primárias em leque
    this.wings = [-1, 1].map((s) => {
      const shoulder = new THREE.Group(); shoulder.position.set(0.05, 0.055, 0.06 * s); g.add(shoulder);
      const armOutline = [[0, 0.075], [0.12, 0.085], [0.3, 0.07], [0.34, 0.05], ...scalloped(0.34, 0.0, -0.12, 10, 0.014).map(([u, v]) => [u, v + 0.02 * (u / 0.34)])];
      shoulder.add(new THREE.Mesh(wingGeo(armOutline, s, 0.022), grey));
      const wrist = new THREE.Group(); wrist.position.set(0, 0, 0.335 * s); shoulder.add(wrist);
      const handOutline = [[0, 0.05], [0.12, 0.045], [0.25, 0.015], [0.3, -0.02], ...scalloped(0.28, 0.0, -0.09, 8, 0.01)];
      wrist.add(new THREE.Mesh(wingGeo(handOutline, s, 0.016), grey));
      // primárias: penas longas, pretas, com a ponta branca, abertas para trás
      for (let k = 0; k < 6; k++) {
        const len = 0.17 - k * 0.012, w = 0.019, a = -0.06 - k * 0.11;
        const feather = new THREE.Group(); feather.position.set(-0.01 - k * 0.012, 0, (0.2 + k * 0.01) * s); feather.rotation.y = a * s; wrist.add(feather);
        feather.add(new THREE.Mesh(wingGeo([[0, w * 0.5], [len * 0.75, w * 0.55], [len, 0], [len * 0.75, -w * 0.55], [0, -w * 0.5]], s, 0.004), black));
        const tipG = new THREE.CircleGeometry(0.008, 12); tipG.rotateX(-Math.PI / 2);
        const tip = new THREE.Mesh(tipG, white); tip.position.set(0, 0.003, (len - 0.012) * s); feather.add(tip);
      }
      return { s, shoulder, wrist };
    });
    this.phase = 0; this.flap = 0; this.freq = 3.2;
    g.traverse((o) => { if (o.isMesh) o.castShadow = true; });
  }
  setLayers(fn) { this.group.traverse((o) => fn(o.layers)); }
  // flap: 0 = planando, 1 = batendo; freq em batidas por segundo
  update(dt) {
    this.phase += dt * this.freq * Math.PI * 2;
    const a = Math.sin(this.phase), k = this.flap;
    for (const w of this.wings) {
      // planando: asas abertas em leve diedro; batendo: o ombro desce e sobe, o pulso dobra atrasado e as asas varrem
      w.shoulder.rotation.x = -w.s * (0.1 + k * 0.6 * a);
      w.wrist.rotation.x = -w.s * (-0.08 * (1 - k) + k * 0.4 * Math.sin(this.phase - 0.9));
      w.shoulder.rotation.y = w.s * (0.05 + k * 0.12 * Math.cos(this.phase));
    }
  }
  dispose(scene) { scene.remove(this.group); this.group.traverse((o) => { if (o.isMesh) { o.geometry.dispose(); o.material.dispose(); } }); }
}
