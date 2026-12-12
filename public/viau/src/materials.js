// Materiais em TSL (a linguagem de nós do Three.js) e os valores globais que a atmosfera controla:
// neve acumulada, chão molhado, gelo (verglas) e noite.
import * as THREE from 'three/webgpu';
import { uniform, attribute, mix, smoothstep, float, vec2, vec3, normalWorld, positionLocal, normalLocal, abs, sin, cos, max, min, step, fwidth, texture, uv, time, positionWorld, sub, length, normalize, dot, pow, clamp, cameraPosition, transformNormalToView, mx_noise_float, mx_worley_noise_float, reflector, positionGeometry, normalGeometry, fract, sign } from 'three/tsl';

export const U = {
  snow: uniform(0),        // 0 a 1: neve sobre superfícies viradas para cima
  wet: uniform(0),         // 0 a 1: chão molhado (mais escuro e brilhante)
  ice: uniform(0),         // 0 a 1: verglas
  autumn: uniform(0),      // 0 a 1: folhas de outono (só a abertura usa)
  night: uniform(0),       // 0 a 1: luzes acesas
  water: uniform(new THREE.Color('#2f5f74')),
  waterDeep: uniform(new THREE.Color('#163445')),
  cloudShade: uniform(0),  // 0 a 1: sombras de nuvens passando no chão
  cloudOff: uniform(new THREE.Vector2()),
};
// manchas de sombra das nuvens (ruído grande em x/z que anda com o vento)
const cloudDim = () => float(1).sub(smoothstep(0.05, 0.45, mx_noise_float(vec3(positionWorld.x.mul(0.0045).sub(U.cloudOff.x), positionWorld.z.mul(0.0045).sub(U.cloudOff.y), 0.7))).mul(U.cloudShade).mul(0.32));
const SNOW = vec3(0.93, 0.95, 0.98);
const up = smoothstep(0.55, 0.85, normalWorld.y);
const WARM = vec3(1.0, 0.78, 0.48);

// material para as peças montadas com o Kit: cor e brilho vêm dos vértices
export function kitMat({ rough = 0.8, metal = 0.05, snow = true, wet = false, glowColor = WARM, glowGain = 2.2 } = {}) {
  const m = new THREE.MeshStandardNodeMaterial();
  const base = attribute('color', 'vec3');
  // outono: o que é verde-folha (verde bem acima do vermelho e do azul) puxa para laranja e vermelho
  const leaf = smoothstep(0.04, 0.12, base.g.sub(max(base.r, base.b))).mul(U.autumn);
  const fall = mix(base, vec3(base.g.mul(1.75), base.g.mul(0.72), base.b.mul(0.35)), leaf);
  m.colorNode = (snow ? mix(fall, SNOW, U.snow.mul(up).mul(0.92)) : fall).mul(cloudDim());
  const r = float(rough);
  m.roughnessNode = wet ? mix(r, float(0.16), U.wet.mul(up)) : r;
  m.metalnessNode = float(metal);
  m.emissiveNode = glowColor.mul(attribute('glow', 'float')).mul(U.night).mul(glowGain);
  return m;
}

// contêiner ISO em metros reais (a geometria é um cubo unitário; o comprimento vem do atributo da instância):
// laterais corrugadas a cada 28 cm, trilhos de topo e de base, colunas e cantoneiras de canto, porta dupla com
// quatro barras de travamento, teto ondulado, número pintado, ferrugem escorrida e sujeira na base.
// Reefers são brancos e têm a grade da máquina de frio na ponta oposta às portas.
export function containerMat() {
  const m = new THREE.MeshStandardNodeMaterial();
  const info = attribute('boxInfo', 'vec3');
  const len = info.x, seed = info.y, reefer = info.z;
  const p = positionGeometry.mul(vec3(len, 2.59, 2.44));
  const n = normalGeometry;
  const side = step(0.5, abs(n.z)), endF = step(0.5, abs(n.x)), top = step(0.5, n.y);
  const doorEnd = endF.mul(step(0, n.x.mul(sign(seed.sub(0.5)))));
  const blindEnd = endF.sub(doorEnd);
  const aa = (ph) => float(1).sub(smoothstep(0.35, 0.9, fwidth(ph)));
  // corrugado trapezoidal: faixa clara/escura a cada 0,278 m
  const ph = p.x.div(0.278), cf = abs(fract(ph).sub(0.5)).mul(2);
  const corr = smoothstep(0.25, 0.75, cf).mul(aa(ph));
  const phE = p.z.div(0.278), cE = smoothstep(0.25, 0.75, abs(fract(phE).sub(0.5)).mul(2)).mul(aa(phE));
  const phT = p.x.div(0.45), cT = smoothstep(0.3, 0.7, abs(fract(phT).sub(0.5)).mul(2)).mul(aa(phT));
  const hy = 2.59 / 2, hz = 2.44 / 2, hx = len.mul(0.5);
  // moldura: trilhos e colunas
  const rail = smoothstep(hy - 0.17, hy - 0.15, abs(p.y));
  const post = smoothstep(hx.sub(0.17), hx.sub(0.15), abs(p.x)).mul(side.add(top))
    .add(smoothstep(hz - 0.17, hz - 0.15, abs(p.z)).mul(endF));
  const frame = clamp(rail.add(post), 0, 1);
  const corner = step(hx.sub(0.18), abs(p.x)).mul(step(hy - 0.12, abs(p.y))).add(step(hz - 0.18, abs(p.z)).mul(step(hy - 0.12, abs(p.y))).mul(endF));
  // porta: emenda no meio, quatro barras verticais e travas
  const seam = float(1).sub(smoothstep(0.02, 0.05, abs(p.z)));
  const bars = [0.32, 0.88].reduce((a, z) => a.add(float(1).sub(smoothstep(0.025, 0.045, abs(abs(p.z).sub(z))))), float(0)).mul(aa(p.z.mul(20)));
  const handles = [-0.3, 0.4].reduce((a, y) => a.add(float(1).sub(smoothstep(0.03, 0.05, abs(p.y.sub(y))))), float(0)).mul(smoothstep(0.12, 0.08, abs(abs(abs(p.z).sub(0.6)).sub(0.28))));
  const door = clamp(seam.add(bars.mul(0.8)).add(handles.mul(0.5)), 0, 1);
  // número da caixa no alto, perto da porta
  const idSide = side.mul(step(hx.sub(2.0), p.x.mul(sign(seed.sub(0.5))))).mul(step(p.x.mul(sign(seed.sub(0.5))), hx.sub(0.4)));
  const idBand = step(hy - 0.62, p.y).mul(step(p.y, hy - 0.32));
  const digits = step(0.45, fract(p.x.mul(4.2).add(p.y.mul(0.0)))).mul(step(0.15, fract(p.y.mul(6.5))));
  const idMark = idSide.mul(idBand).mul(digits).mul(aa(p.x.mul(4.2))).add(doorEnd.mul(step(0.05, p.z)).mul(step(p.z, 0.95)).mul(step(hy - 0.6, p.y)).mul(step(p.y, hy - 0.35)).mul(digits).mul(0.8));
  // máquina do reefer na ponta cega
  const grille = blindEnd.mul(reefer).mul(step(abs(p.y), hy - 0.25)).mul(step(abs(p.z), hz - 0.22));
  const fins = step(0.5, fract(p.y.mul(9))).mul(aa(p.y.mul(9)));
  // ferrugem escorrida e sujeira (variam por caixa)
  const sx = p.x.add(p.z).add(seed.mul(91));
  const streak = smoothstep(0.55, 0.95, mx_noise_float(vec3(sx.mul(1.7), p.y.mul(0.12), seed.mul(13)))).mul(smoothstep(-hy, hy, p.y).mul(0.6).add(0.4)).mul(side.add(endF));
  const rust = streak.mul(seed.mul(0.8).add(0.2)).mul(float(1).sub(reefer.mul(0.7)));
  const grime = float(1).sub(smoothstep(-hy, -hy + 0.9, p.y)).mul(0.18).mul(side.add(endF));
  const fade = seed.mul(0.16);
  let shade = float(1).add(fade.mul(0.6))
    .sub(side.mul(corr).mul(0.2)).sub(blindEnd.mul(cE).mul(0.16).mul(float(1).sub(reefer))).add(top.mul(0.05)).sub(top.mul(cT).mul(0.08))
    .sub(frame.mul(0.16)).sub(doorEnd.mul(door).mul(0.32)).sub(grime);
  const base = vec3(shade, shade, shade);
  const rustC = vec3(0.55, 0.3, 0.17);
  let c = mix(base, rustC, rust.mul(0.55));
  c = mix(c, vec3(0.38, 0.38, 0.4), corner.mul(0.85));
  c = mix(c, vec3(1.25, 1.25, 1.25), idMark.mul(0.85));
  c = mix(c, vec3(0.22, 0.24, 0.26).mul(fins.mul(0.6).add(0.6)), grille);
  m.colorNode = c.mul(cloudDim());
  m.roughnessNode = float(0.55).add(rust.mul(0.3)).add(top.mul(0.1)).sub(reefer.mul(0.15));
  m.metalnessNode = float(0.3).sub(rust.mul(0.2));
  return m;
}

// casco: tinta gasta, ferrugem escorrendo dos embornais e da âncora
export function hullMat() {
  const m = kitMat({ rough: 0.55, metal: 0.2 });
  const p = positionLocal;
  const st = smoothstep(0.62, 0.95, mx_noise_float(vec3(p.x.mul(0.55), p.y.mul(0.04), 3.3))).mul(smoothstep(-6, 6, p.y));
  const scup = smoothstep(0.7, 1.0, sin(p.x.mul(0.42)).mul(0.5).add(0.5)).mul(smoothstep(-1, 7, p.y)).mul(smoothstep(0.4, 0.9, mx_noise_float(vec3(p.x.mul(0.2), p.y.mul(0.3), 8.1)).add(0.5)));
  const r = clamp(st.mul(0.7).add(scup.mul(0.5)), 0, 1).mul(step(abs(normalLocal.y), 0.6));
  m.colorNode = mix(m.colorNode, vec3(0.42, 0.22, 0.12), r.mul(0.45));
  return m;
}

// chão do terminal: textura pintada com faixas e vagas, com neve, chuva e gelo
export function groundMat(tex) {
  const m = new THREE.MeshStandardNodeMaterial();
  const base = texture(tex, uv()).rgb;
  const wetDark = mix(base, base.mul(0.62), U.wet);
  const icy = mix(wetDark, wetDark.mul(vec3(0.9, 0.96, 1.08)), U.ice);
  m.colorNode = mix(icy, SNOW, U.snow.mul(0.86)).mul(cloudDim());
  m.roughnessNode = mix(mix(float(0.92), float(0.22), U.wet), float(0.06), U.ice);
  m.metalnessNode = float(0.0);
  return m;
}

// ---------- água do rio ----------
// Ondas de verdade: quatro trens de onda deslocam os vértices (a amplitude segue o vento ao vivo) e somem
// junto às bordas da maquete; a micro-ondulação vem de ruído animado e some com a distância (para não cintilar).
// Por cima: fresnel, reflexo do céu (mapa de ambiente) e, nos níveis alto e máximo, o reflexo real dos
// guindastes e do navio (refletor planar distorcido pelas ondas). Espuma no cais e no casco, cristas brancas
// com vento forte e placas de gelo à deriva quando o frio de Montréal congela o rio.
export const WU = {
  wind: uniform(0.5),
  reflWarp: uniform(0.06),                                  // quanto as ondas deslocam o reflexo (a abertura acalma)                                       // 0 a 1,5
  floes: uniform(0),                                        // 0 a 1: gelo à deriva
  frozen: uniform(0),                                       // 0 a 1: o rio congelado de margem a margem
  ship: uniform(new THREE.Vector4(-18, -21, 125, 18)),      // centro x, z, meio comprimento, meia boca
  shipOn: uniform(1),
  shipFlip: uniform(1),                                     // -1 quando a proa aponta para nordeste
};
const WAVES = [[0.35, 42, 0.26], [1.15, 24, 0.15], [-0.55, 15, 0.09], [2.4, 9, 0.05], [-1.9, 6, 0.03]];
function waves(px, pz) {
  let h = float(0), dx = float(0), dz = float(0);
  for (const [a, lambda, amp] of WAVES) {
    const k = (2 * Math.PI) / lambda, w = Math.sqrt(9.81 * k) * 0.7, cx = Math.cos(a), cz = Math.sin(a);
    const ph = px.mul(cx * k).add(pz.mul(cz * k)).sub(time.mul(w));
    const A = WU.wind.mul(amp);
    h = h.add(A.mul(sin(ph)));
    const c = A.mul(k).mul(cos(ph));
    dx = dx.add(c.mul(cx)); dz = dz.add(c.mul(cz));
  }
  return { h, dx, dz };
}
export function waterMat({ reflect = 0, bounds }) {
  const m = new THREE.MeshPhysicalNodeMaterial({ transparent: true });
  const [x0, x1, z0, z1] = bounds;
  const edge = (px, pz) => smoothstep(0, 12, px.sub(x0)).mul(smoothstep(0, 12, sub(x1, px))).mul(smoothstep(0, 9, pz.sub(z0))).mul(smoothstep(0, 4, sub(z1, pz)));
  // vértices: só sobem e descem (as bordas não abrem)
  const vw = waves(positionLocal.x, positionLocal.z), ve = edge(positionLocal.x, positionLocal.z);
  m.positionNode = positionLocal.add(vec3(0, vw.h.mul(ve), 0));

  const px = positionWorld.x, pz = positionWorld.z, t = time;
  const fw = waves(px, pz), e = edge(px, pz);
  const dist = length(cameraPosition.sub(positionWorld));
  const near = float(1).sub(smoothstep(110, 620, dist));
  // micro-ondulação: gradiente de duas oitavas de ruído
  const grad = (sc, sp, amp) => {
    const q = vec3(px.mul(sc).add(t.mul(sp)), pz.mul(sc).sub(t.mul(sp * 0.6)), t.mul(0.32));
    const n0 = mx_noise_float(q), d = 0.4;
    return vec2(mx_noise_float(q.add(vec3(d, 0, 0))).sub(n0), mx_noise_float(q.add(vec3(0, d, 0))).sub(n0)).mul(amp * sc / d);
  };
  const det = grad(0.17, 0.22, 0.55).add(grad(0.52, 0.5, 0.22)).mul(near).mul(WU.wind.mul(0.6).add(0.4));
  const sx = fw.dx.mul(e).add(det.x), sz = fw.dz.mul(e).add(det.y);
  const N = normalize(vec3(sx.negate(), 1, sz.negate()));
  m.normalNode = transformNormalToView(N);

  // espuma: no pé do muro do cais, em volta do casco e nas cristas com vento forte
  const V = normalize(cameraPosition.sub(positionWorld));
  const fres = float(0.02).add(pow(float(1).sub(max(dot(V, N), 0)), 5).mul(0.98));
  // ruído alongado ao longo do cais/casco, em duas escalas: espuma em fiapos, não em pontinhos
  const fn = mx_noise_float(vec3(px.mul(0.09).sub(t.mul(0.05)), pz.mul(0.32), t.mul(0.18))).mul(0.6)
    .add(mx_noise_float(vec3(px.mul(0.26), pz.mul(0.7).add(t.mul(0.2)), t.mul(0.35))).mul(0.4)).mul(0.5).add(0.5);
  const quay = float(1).sub(smoothstep(0, 2.6, sub(z1, pz)));
  // contorno do casco igual ao do modelo (proa afinada nos primeiros 46 m, popa levemente arredondada)
  const S = WU.ship, lx = px.sub(S.x).mul(WU.shipFlip), tb = clamp(lx.add(S.z).div(46), 0, 1), ts = clamp(lx.sub(S.z.sub(8)).div(8), 0, 1);
  const hb = S.w.mul(tb.sqrt().mul(tb.mul(0.65).add(0.35))).mul(float(1).sub(ts.mul(ts).mul(0.25)));
  const q = vec2(abs(lx).sub(S.z), abs(pz.sub(S.y)).sub(hb));
  const hull = float(1).sub(smoothstep(0, 1.8, length(max(q, vec2(0, 0))))).mul(WU.shipOn);
  const crest = smoothstep(0.55, 1.0, fw.h.div(WU.wind.mul(0.42).add(0.01))).mul(smoothstep(0.85, 1.3, WU.wind));
  // navio atracado quase não faz espuma: o casco só escurece a água rente a ele (sombra de contato)
  const fa = clamp(quay.mul(0.6).add(crest.mul(0.5)), 0, 1);
  const foam = smoothstep(float(1).sub(fa), float(1.25).sub(fa), fn).mul(fa).mul(0.85);
  // gelo à deriva: o rio corre para nordeste (+x)
  // placas de gelo: células (Worley) arredondadas, com água escura nas rachaduras; quanto mais frio, mais placas
  const ip = vec3(px.mul(0.045).sub(t.mul(0.01)), pz.mul(0.06), 1.7);
  const warp = vec3(mx_noise_float(ip.mul(2.3)), mx_noise_float(ip.mul(2.3).add(vec3(7.1, 3.3, 0))), 0).mul(0.32);
  const cell = mx_worley_noise_float(ip.add(warp)), pick = mx_noise_float(ip.mul(0.55).add(vec3(5.2, 1.3, 0)));
  const iceF = float(1).sub(smoothstep(0.47, 0.5, cell)).mul(smoothstep(0.02, 0.1, pick.add(WU.floes.mul(1.1)).sub(0.55))).mul(step(0.01, WU.floes)).mul(e.mul(0.5).add(0.5));
  // gelo que encosta no casco: com placas no rio, elas se juntam rente ao navio parado (bordas quebradas pelo ruído)
  const nearHull = float(1).sub(smoothstep(0, 10, length(max(q, vec2(0, 0))))).mul(WU.shipOn);
  const hullIce = nearHull.mul(clamp(WU.floes.mul(1.8), 0, 1)).mul(smoothstep(0.35, 0.55, cell.add(nearHull.mul(0.25))));
  // congelado: uma placa só, com as emendas das placas ainda marcadas de leve
  const ice = max(max(iceF, hullIce), WU.frozen.mul(float(1).sub(smoothstep(0.485, 0.5, cell).mul(0.25))));

  // cor: fundo mais escuro ao largo, turquesa nas cristas (luz atravessando a onda)
  const depthT = smoothstep(z0, z1 - 6, pz);
  const crestLight = clamp(fw.h.div(WU.wind.mul(0.5).add(0.05)), 0, 1).mul(e);
  let col = mix(U.waterDeep, U.water, depthT.mul(0.55).add(0.15)).add(vec3(0.02, 0.07, 0.07).mul(crestLight));
  const white = vec3(0.86, 0.9, 0.92), iceC = mix(vec3(0.78, 0.84, 0.88), vec3(0.94, 0.96, 0.98), U.snow.mul(0.85));
  col = mix(mix(col.mul(float(1).sub(hull.mul(0.25))), white, foam), iceC, ice);
  const cover = clamp(foam.add(ice), 0, 1);
  m.colorNode = col;
  // aspereza sobe com a distância: brilho do sol estável, sem pontos piscando
  m.roughnessNode = mix(mix(float(0.05), float(0.2), smoothstep(90, 650, dist)), float(0.75), cover);
  m.metalnessNode = float(0);
  m.ior = 1.333;
  if (reflect) {
    const refl = reflector({ resolutionScale: reflect, bounces: false, generateMipmaps: false });
    refl.uvNode = refl.uvNode.add(vec2(sx, sz).mul(WU.reflWarp));
    const k = refl.a.mul(fres.mul(0.9).add(0.06)).mul(float(1).sub(cover));
    m.emissiveNode = refl.rgb.mul(k);
    m.specularIntensityNode = float(1).sub(refl.a.mul(0.8).mul(float(1).sub(cover)));
    m.userData.reflector = refl;
  }
  m.opacityNode = mix(float(0.9), float(1), max(cover, fres.mul(0.6)));
  return m;
}

// coluna de água vista de lado: mais escura no fundo, com faixas de luz que se movem
export function waterColumnMat() {
  const m = new THREE.MeshStandardNodeMaterial({ transparent: true, depthWrite: false });
  const y = positionWorld.y;
  const k = smoothstep(-15, -4, y);
  const caust = sin(positionWorld.x.mul(0.35).add(time.mul(0.9)).add(sin(positionWorld.x.mul(0.11).sub(time.mul(0.5))).mul(2.0))).mul(0.5).add(0.5).mul(k).mul(0.12);
  m.colorNode = mix(U.waterDeep.mul(0.55), U.water, k).add(caust);
  m.roughnessNode = float(0.15);
  m.opacityNode = mix(float(0.72), float(0.5), k);
  return m;
}

export const solid = (color, o = {}) => new THREE.MeshStandardMaterial({ color, roughness: o.rough ?? 0.8, metalness: o.metal ?? 0, ...o.extra });
