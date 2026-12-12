#!/usr/bin/env python3
"""
Gera public/diorama-v2.html a partir de public/diorama.html, no motor da maquete do Viau
(three.js 0.187, WebGPURenderer com reserva em WebGL 2, materiais em nós/TSL).

Por que um script e não uma edição à mão: o diorama.html continua sendo o arquivo de trabalho; enquanto a migração
não estiver completa, rodar `python3 tools/migrar-webgpu.py` refaz a versão nova com as mudanças mais recentes.

Etapa 1 (este arquivo): motor novo, cores, luzes, sombras e os shaders próprios (neve, água, coluna d'água e o atlas
da cidade) reescritos em TSL. Ainda no caminho simples: pontos grandes (WebGPU desenha 1 px) e os modos de sensor.
"""
import pathlib, re, sys

RAIZ = pathlib.Path(__file__).resolve().parent.parent / 'public'
src = (RAIZ / 'diorama.html').read_text()
s = src

def troca(a, b, n=1):
    global s
    c = s.count(a)
    if c != n:
        sys.exit(f'esperava {n}x, achei {c}x: {a[:90]!r}')
    s = s.replace(a, b)

def troca_re(pat, b, n=None):
    global s
    s2, k = re.subn(pat, b, s)
    if n is not None and k != n:
        sys.exit(f'regex {pat!r}: esperava {n}, achei {k}')
    s = s2

# ---------- 1. three 0.187 por import map (o mesmo do Viau) ----------
troca('''<script src="https://cdn.jsdelivr.net/npm/three@0.147.0/build/three.min.js"></script>
<script src="https://cdn.jsdelivr.net/npm/three@0.147.0/examples/js/controls/OrbitControls.js"></script>
<script src="https://cdn.jsdelivr.net/npm/three@0.147.0/examples/js/loaders/GLTFLoader.js"></script>
<script>(function () {''', '''<script type="importmap">
{ "imports": {
  "three": "https://cdn.jsdelivr.net/npm/three@0.187.0/build/three.webgpu.js",
  "three/webgpu": "https://cdn.jsdelivr.net/npm/three@0.187.0/build/three.webgpu.js",
  "three/tsl": "https://cdn.jsdelivr.net/npm/three@0.187.0/build/three.tsl.js",
  "three/addons/": "https://cdn.jsdelivr.net/npm/three@0.187.0/examples/jsm/"
} }
</script>
<script type="module">
import * as T from 'three/webgpu';
import * as TSL from 'three/tsl';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
// mesmo código da cidade, motor novo: os materiais clássicos viram materiais em nós (aceitam colorNode, normalNode…)
// Pontos grandes: no motor novo, THREE.Points sai com 1 px. Esta classe guarda a mesma geometria e o mesmo material que o
// código da cidade já mexe (posições, cores, opacidade, tamanho) e desenha cada ponto como sprite instanciado.
const POINTS_COMPAT = [];
class PointsCompat extends T.Object3D {
  constructor(geometry, material) {
    super(); this.isPointsCompat = true; this.type = 'Points';
    this.geometry = geometry || new T.BufferGeometry(); this.material = material || new T.PointsNodeMaterial();
    this.sprite = new T.Sprite(); this.sprite.frustumCulled = false; this.sprite.count = 0; this.add(this.sprite);
    this.uCol = TSL.uniform(new T.Color()); this.uOp = TSL.uniform(1); this.uSize = TSL.uniform(1); this._key = '';
    POINTS_COMPAT.push(this);
  }
  sync() {
    const g = this.geometry, m = this.material, sp = this.sprite, pos = g.attributes.position;
    if (!pos || !pos.count) { sp.count = 0; return; }
    const col = m.vertexColors ? g.attributes.color : null, aS = g.attributes.aSize, aA = g.attributes.aAlpha;
    const key = [pos.uuid || (pos.uuid = T.MathUtils.generateUUID()), col && (col.uuid || (col.uuid = T.MathUtils.generateUUID())), !!aS, !!aA, m.map && m.map.uuid, m.blending, m.sizeAttenuation, m.depthWrite].join('|');
    if (key !== this._key) {
      this._key = key;
      const pm = new T.PointsNodeMaterial({ transparent: true, depthWrite: m.depthWrite, depthTest: m.depthTest, blending: m.blending, alphaTest: m.alphaTest || 0, sizeAttenuation: m.sizeAttenuation !== false, fog: m.fog });
      pm.positionNode = TSL.instancedBufferAttribute(pos);
      let rgb = this.uCol, a = this.uOp;
      if (m.map) { const tx = TSL.texture(m.map, TSL.uv()); rgb = rgb.mul(tx.rgb); a = a.mul(tx.a); }
      else a = a.mul(TSL.smoothstep(0.5, 0.12, TSL.length(TSL.uv().sub(0.5))));   // ponto redondo e macio
      if (col) rgb = rgb.mul(TSL.instancedBufferAttribute(col));
      if (aA) a = a.mul(TSL.instancedBufferAttribute(aA));
      pm.colorNode = rgb; pm.opacityNode = a;
      pm.sizeNode = aS ? TSL.instancedBufferAttribute(aS).mul(this.uSize) : this.uSize;
      if (sp.material && sp.material.dispose) sp.material.dispose();
      sp.material = pm;
    }
    this.uCol.value.copy(m.color || new T.Color(1, 1, 1)); this.uOp.value = m.opacity ?? 1; this.uSize.value = m.size ?? 1;
    sp.renderOrder = this.renderOrder;
    const dr = g.drawRange; sp.count = Math.max(0, Math.min(pos.count, dr && dr.count !== Infinity ? dr.count : pos.count));
  }
}
const THREE = Object.assign({}, T, {
  OrbitControls, Points: PointsCompat,
  MeshStandardMaterial: T.MeshStandardNodeMaterial, MeshPhysicalMaterial: T.MeshPhysicalNodeMaterial,
  MeshBasicMaterial: T.MeshBasicNodeMaterial, MeshLambertMaterial: T.MeshLambertNodeMaterial,
  PointsMaterial: T.PointsNodeMaterial, LineBasicMaterial: T.LineBasicNodeMaterial, LineDashedMaterial: T.LineDashedNodeMaterial,
  SpriteMaterial: T.SpriteNodeMaterial, PCFSoftShadowMap: T.PCFShadowMap,
});
(async function () {''')
# o fim do IIFE passa a mostrar o erro (num async ele sumiria calado)
troca_re(r'\}\)\(\);\s*</script>\s*$', '})().catch((e) => { console.error(e); const l = document.getElementById("loading"); if (l) l.textContent = (document.documentElement.lang === "en-CA" ? "Error building the diorama: " : "Erreur lors du montage du diorama : ") + (e && e.message); });\n</script>\n', 1)

# ---------- 2. renderizador, cores e sombras ----------
troca("const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });",
      """let forceWebGL = new URLSearchParams(location.search).has('webgl');
const renderer = new THREE.WebGPURenderer({ canvas, antialias: true, powerPreference: 'high-performance', forceWebGL });
await renderer.init();
console.info('[diorama] motor 3D:', renderer.backend && renderer.backend.isWebGPUBackend ? 'WebGPU' : 'WebGL 2');""")
troca('renderer.outputEncoding = THREE.sRGBEncoding;', 'renderer.outputColorSpace = THREE.SRGBColorSpace;')
troca_re(r'\.encoding\s*=\s*THREE\.sRGBEncoding', '.colorSpace = THREE.SRGBColorSpace')
troca_re(r'renderer\.capabilities\.getMaxAnisotropy\(\)', 'renderer.getMaxAnisotropy()')

# ---------- 3. luzes: sem o modo antigo, sol, lua e céu precisam de ×π para a mesma claridade ----------
troca("const hemi = new THREE.HemisphereLight('#e2f0ff', '#6f6b52', 0.6);", "const hemi = new THREE.HemisphereLight('#e2f0ff', '#6f6b52', 0.6 * Math.PI);")
troca("const sun = new THREE.DirectionalLight('#fff3df', 1.6);", "const sun = new THREE.DirectionalLight('#fff3df', 1.6 * Math.PI);")
troca('  sun.intensity = 1.75 * daylight', '  sun.intensity = Math.PI * 1.75 * daylight')
troca('  moon.intensity = 0.45 * (1 - daylight)', '  moon.intensity = Math.PI * 0.45 * (1 - daylight)')
troca('  hemi.intensity = 0.22 + 0.5 * daylight', '  hemi.intensity = Math.PI * (0.22 + 0.5 * daylight')
troca(' - 0.08 * W.storm + flash * 2.2;', ' - 0.08 * W.storm + flash * 2.2);')

# ---------- 4. neve em nós ----------
a = s.index('const snowU = { value: 0 };'); b = s.index('\n}\n', a) + 3
s = s[:a] + '''const snowU = TSL.uniform(0);
// neve nas faces voltadas para cima acima de minY (antes um onBeforeCompile; agora o colorNode do material)
function addSnow(mat, minY) {
  const base = mat.colorNode || (mat.map ? TSL.materialColor : TSL.vec4(TSL.materialColor, 1));
  const k = snowU.mul(TSL.smoothstep(0.5, 0.85, TSL.normalWorld.y)).mul(TSL.step(minY || 0.05, TSL.positionWorld.y)).mul(0.92);
  mat.colorNode = TSL.vec4(TSL.mix(base.rgb, TSL.vec3(0.93, 0.95, 0.98), k), base.a);
  return mat;
}
''' + s[b:]
troca_re(r"\n\s*mat\.customProgramCacheKey = \(\) => [^\n]*", '')

# ---------- 5. coluna d'água nas laterais ----------
a = s.index('  waterColMat.onBeforeCompile = (sh) => {'); b = s.index('  mk(water, waterColMat);', a)
s = s[:a] + '''  {
    const ck = TSL.smoothstep(SLAB_BOT, WATER_Y, TSL.positionWorld.y), t = waterU.uTime;
    const caust = TSL.sin(TSL.positionWorld.x.add(TSL.positionWorld.z).mul(0.9).add(t.mul(0.9)).add(TSL.sin(TSL.positionWorld.x.sub(TSL.positionWorld.z).mul(0.3).sub(t.mul(0.5))).mul(2))).mul(0.5).add(0.5).mul(ck).mul(0.09);
    waterColMat.colorNode = TSL.mix(TSL.materialColor.mul(0.42), TSL.materialColor.mul(1.08), ck).add(caust);
    waterColMat.opacityNode = TSL.mix(TSL.float(0.86), TSL.float(0.62), ck);
  }
''' + s[b:]

# ---------- 6. água: ondas no vértice, normal por pixel, margem clara, espuma em fiapos ----------
troca('const waterU = { uTime: { value: 0 }, uAmp: { value: 0.08 } };\n', '')
troca('let waterColMat = null;', "let waterColMat = null;\nconst waterU = { uTime: TSL.uniform(0), uAmp: TSL.uniform(0.08), uWind: TSL.uniform(0.3), uNight: TSL.uniform(0) };   // tempo e ondas (antes da coluna d'água, que já usa)")
troca("waterU.uWind = { value: 0.3 }; waterU.uNight = { value: 0 };\n", '')
a = s.index('waterMat.onBeforeCompile = (sh) => {'); b = s.index('const water = new THREE.Mesh(wGeo, waterMat);', a)
s = s[:a] + '''{
  const t = waterU.uTime, A = waterU.uAmp, aEdge = TSL.attribute('aEdge', 'float'), aShore = TSL.attribute('aShore', 'float');
  const wave = (x, z) => TSL.sin(x.mul(0.42).add(t.mul(1.25))).mul(0.5).add(TSL.sin(z.mul(0.55).sub(t.mul(1.05)).add(x.mul(0.12))).mul(0.32)).add(TSL.sin(x.mul(0.9).sub(z.mul(0.7)).add(t.mul(2.3))).mul(0.18));
  waterMat.positionNode = TSL.positionLocal.add(TSL.vec3(0, aEdge.mul(A).mul(wave(TSL.positionLocal.x, TSL.positionLocal.z)), 0));
  const wx = TSL.positionWorld.x, wz = TSL.positionWorld.z, dist = TSL.length(TSL.cameraPosition.sub(TSL.positionWorld)), near = TSL.float(1).sub(TSL.smoothstep(90, 420, dist));
  const dhx = A.mul(TSL.cos(wx.mul(0.42).add(t.mul(1.25))).mul(0.21).add(TSL.cos(wz.mul(0.55).sub(t.mul(1.05)).add(wx.mul(0.12))).mul(0.0384)).add(TSL.cos(wx.mul(0.9).sub(wz.mul(0.7)).add(t.mul(2.3))).mul(0.162)));
  const dhz = A.mul(TSL.cos(wz.mul(0.55).sub(t.mul(1.05)).add(wx.mul(0.12))).mul(0.176).sub(TSL.cos(wx.mul(0.9).sub(wz.mul(0.7)).add(t.mul(2.3))).mul(0.126)));
  const grad = (sc, sp, amp) => { const q = TSL.vec3(wx.mul(sc).add(t.mul(sp)), wz.mul(sc).sub(t.mul(sp * 0.6)), t.mul(0.32)), n0 = TSL.mx_noise_float(q), d = 0.35;
    return TSL.vec2(TSL.mx_noise_float(q.add(TSL.vec3(d, 0, 0))).sub(n0), TSL.mx_noise_float(q.add(TSL.vec3(0, d, 0))).sub(n0)).mul(amp * sc / d); };
  const det = grad(0.9, 0.35, 0.10).add(grad(2.6, 0.7, 0.045)).mul(near).mul(waterU.uWind.mul(0.9).add(0.45));
  const N = TSL.normalize(TSL.vec3(dhx.mul(aEdge).add(det.x).negate(), 1, dhz.mul(aEdge).add(det.y).negate()));
  waterMat.normalNode = TSL.transformNormalToView(N);
  const shoreT = TSL.smoothstep(0, 1, aShore), base = TSL.materialColor;
  let col = TSL.mix(base.mul(TSL.vec3(1.1, 1.22, 1.18)).add(TSL.vec3(0.01, 0.035, 0.035)), base.mul(0.66), shoreT);
  const crest = TSL.clamp(dhx.add(dhz).mul(6).add(0.5), 0, 1).mul(aEdge);
  col = col.add(TSL.vec3(0.015, 0.05, 0.05).mul(crest).mul(TSL.float(1).sub(waterU.uNight)));
  const fn = TSL.mx_noise_float(TSL.vec3(wx.mul(0.55).sub(t.mul(0.12)), wz.mul(1.6), t.mul(0.25))).mul(0.6).add(TSL.mx_noise_float(TSL.vec3(wx.mul(1.7), wz.mul(3.0).add(t.mul(0.3)), t.mul(0.4))).mul(0.4)).mul(0.5).add(0.5);
  const fa = TSL.float(1).sub(TSL.smoothstep(0, 0.16, aShore)).mul(aEdge);
  const foam = TSL.smoothstep(TSL.float(1).sub(fa.mul(0.8)), TSL.float(1.15).sub(fa.mul(0.8)), fn).mul(fa).mul(0.75);
  waterMat.colorNode = TSL.mix(col, TSL.vec3(0.86, 0.9, 0.92).mul(TSL.float(1).sub(waterU.uNight.mul(0.75))), foam);
  waterMat.roughnessNode = TSL.mix(TSL.mix(TSL.float(0.05), TSL.float(0.2), TSL.smoothstep(90, 420, dist)), TSL.float(0.75), foam);
}
''' + s[b:]

# ---------- 7. atlas da cidade: tile e tom por vértice, amostra com gradiente (sem costuras entre tiles) ----------
a = s.index("  const grad = !!(renderer.capabilities && renderer.capabilities.isWebGL2);"); b = s.index('  addSnow(mat, 0.3);', a)
s = s[:a] + '''  mat.map = null; mat.emissiveMap = null;
  {
    const tiles = TSL.uniformArray(ATLAS.uTiles, 'vec4');
    const vTile = TSL.varying(tiles.element(TSL.attribute('aTile', 'float').add(0.5).toInt()));
    const vTint = TSL.varying(TSL.pow(TSL.attribute('aTint', 'vec3'), TSL.vec3(2.2)));
    const uvv = TSL.uv(), tuv = vTile.xy.add(TSL.fract(uvv).mul(vTile.zw)), gx = TSL.dFdx(uvv).mul(vTile.zw), gy = TSL.dFdy(uvv).mul(vTile.zw);
    const texel = TSL.texture(ATLAS.map, tuv).grad(gx, gy);
    mat.colorNode = TSL.vec4(texel.rgb.mul(TSL.mix(TSL.vec3(1), vTint, TSL.step(0.75, texel.a))), 1);
    mat.emissiveNode = TSL.materialEmissive.mul(TSL.texture(ATLAS.lit, tuv).grad(gx, gy).rgb);
  }
''' + s[b:]

# ---------- 8. esteira dos barcos: por enquanto pontos simples (o tamanho volta na etapa 2) ----------
a = s.index('const wkMat = new THREE.ShaderMaterial({'); b = s.index('const wakePts = new THREE.Points(wkGeo, wkMat);', a)
s = s[:a] + "const wkMat = new THREE.PointsMaterial({ color: '#f5faff', transparent: true, depthWrite: false, opacity: 0.6 });\nwkMat.uniforms = { uScale: { value: 600 }, uDim: { value: 1 } };   // compatível com quem ajusta esses valores\n" + s[b:]

# ---------- 9. modos de sensor (térmico etc.): desligados nesta etapa, a cena sai normal ----------
troca("    if (m === 'normal' || st.failed) { renderer.render(scene, camera); return; }",
      "    if (true) { renderer.render(scene, camera); return; }   // etapa 2: refazer os modos de sensor no pipeline do motor novo")


# ---------- 10. guarda de carga e gerência de cor (no motor novo a cor já é linear por padrão) ----------
troca("if (!window.THREE || !THREE.OrbitControls) {", "if (!THREE || !THREE.OrbitControls) {")
troca("THREE.ColorManagement.legacyMode = false;\n", "")

# ---------- 11. atributos inteiros viram float (o WebGL 2 do motor novo exige o mesmo tipo do shader) e LineLoop vira Line fechada ----------
troca("    g.setAttribute('aTile', new THREE.BufferAttribute(this.tile.slice(0, nv), 1));",
      "    g.setAttribute('aTile', new THREE.BufferAttribute(Float32Array.from(this.tile.subarray(0, nv)), 1));")
troca("    g.add(new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints([V3(x0, 0.05, z0), V3(x1, 0.05, z0), V3(x1, 0.05, z1), V3(x0, 0.05, z1)]), edgeM));",
      "    g.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints([V3(x0, 0.05, z0), V3(x1, 0.05, z0), V3(x1, 0.05, z1), V3(x0, 0.05, z1), V3(x0, 0.05, z0)]), edgeM));")

# ---------- 12. Terminal Viau de verdade: os módulos de /viau montados no cais Viau da cidade ----------
# o terminal simplificado da cidade não monta equipamento próprio (fica só o alfinete e os dados)
troca("const VIAU_MODEL = { root: null, glow: null, on: false };", "const VIAU_MODEL = { root: null, glow: null, on: true };")
troca("if (t.id === 'viau' && VIAU_MODEL.on && THREE.GLTFLoader) {", "if (t.id === 'viau' && VIAU_MODEL.on) {")
troca("!(t.id === 'viau' && VIAU_MODEL.on && THREE.GLTFLoader)", "!(t.id === 'viau' && VIAU_MODEL.on)")
troca("const t = TERM_BY_ID.viau; if (!t || !VIAU_MODEL.on || !THREE.GLTFLoader) return;", "return;   // no motor novo entra a maquete real (mountViau), não o GLB")
troca("syncUI();\nupdateWater(0);\n$('#loading').hidden = true;", """syncUI();
updateWater(0);
try { await mountViau(); } catch (e) { console.warn('[viau] maquete não montou:', e); }
if (VIAU_LIVE) layoutBerths();
// desempenho: objeto pequeno (raio < 0,35 unidade, ~25 m) não projeta sombra. Na resolução do mapa de sombra ela ocupava
// 2–3 pixels (invisível), mas custava um desenho a mais por quadro; eram ~970 desenhos (de 36 para 50 quadros/s no teste).
// Repete a cada 10 s para pegar o que nasce depois (barcos, aviões, veículos).
const _tsV = new THREE.Vector3();
function trimTinyShadows() {
  scene.updateMatrixWorld();
  scene.traverse((o) => {
    if (!o.isMesh || o.isInstancedMesh || !o.castShadow || !o.geometry) return;
    const g = o.geometry; if (!g.boundingSphere) g.computeBoundingSphere(); if (!g.boundingSphere) return;
    o.getWorldScale(_tsV);
    if (g.boundingSphere.radius * Math.max(_tsV.x, _tsV.y, _tsV.z) < 0.35) o.castShadow = false;
  });
}
trimTinyShadows(); setInterval(trimTinyShadows, 10000);
window.diorama = { scene, camera, controls, renderer, flyTo, V3, get viau() { return VIAU_LIVE; } };   // para testes e para quem quiser mexer pelo console
$('#loading').hidden = true;""")
troca("  if (!inCk) controls.update();\n  updatePins();", "  if (!inCk) controls.update();\n  if (VIAU_LIVE) VIAU_LIVE.update(dt);\n  updatePins();")
troca("let waterColMat = null;", """let waterColMat = null;
let VIAU_LIVE = null;   // Terminal Viau montado com os módulos de /viau (operação, navio, gaivotas)
// Monta a maquete do Terminal Viau (a mesma de /viau, com os mesmos módulos) num grupo no cais Viau da cidade:
// x do modelo ao longo do cais, z para o lado de terra, 464 m do modelo = comprimento do cais na cidade.
// Ficam de fora a base de madeira, o rio do modelo, a rua Notre-Dame e os triplex (a cidade já tem).
// Navio do Viau na escala da cidade: a linha d'água vai para a água da cidade e a chegada começa na borda da
// maquete grande (rio abaixo, por onde os navios sobem o Saint-Laurent), seguindo o rio até o cais; na saída o navio
// afasta, gira com os rebocadores e desce o rio pelo mesmo caminho até sumir na borda.
// As contas do navio são no espaço do modelo do Viau (metros); a rota em lat/lon vira esse espaço pela matriz do grupo.
const VIAU_ROUTE = [[45.5990, -73.4955], [45.5880, -73.5010], [45.5760, -73.5085], [45.5640, -73.5160], [45.5560, -73.5205]];
function cityShip({ G, L, CT, ship, cg, sc }) {
  // o corte deixa de ser na borda do terminal e passa a ser na borda da maquete da cidade (planos no mundo)
  const edge = [new THREE.Plane(V3(1, 0, 0), HW), new THREE.Plane(V3(-1, 0, 0), HW), new THREE.Plane(V3(0, 0, 1), HD), new THREE.Plane(V3(0, 0, -1), HD)];
  ship.clip.clippingPlanes = edge; cg.clippingPlanes = edge;
  // no modelo o rio fica em L.WATER_Y (-4 m) com riverDy 0; aqui a superfície tem de cair na água da cidade
  ship.setRiver((WATER_Y - G.position.y) / sc - L.WATER_Y);
  // muro do cais, do pátio até abaixo da água da cidade (sem ele aparecia o barranco do terreno entre o cais e o navio)
  { const wl = (WATER_Y - G.position.y) / sc, h = 4 - wl;
    const wall = new THREE.Mesh(new THREE.BoxGeometry(L.BASE.x1 - L.BASE.x0, h, 2.5), new THREE.MeshStandardMaterial({ color: '#b3aea4', roughness: 0.92 }));
    wall.position.set(0, -h / 2, -1.25); wall.receiveShadow = true; G.add(wall); }
  const route = P2(VIAU_ROUTE).map(([x, z]) => { const v = G.worldToLocal(V3(x, WATER_Y, z)); return [v.x, v.z]; });
  const curveOf = (pts) => new THREE.CatmullRomCurve3(pts.map(([x, z]) => V3(x, 0, z)), false, 'centripetal');
  const S0 = { update: ship.update.bind(ship), configure: ship.configure.bind(ship) };
  // navio de demonstração: sempre chega subindo o rio, com a proa para rio acima (sem girar antes de atracar).
  // dn = sentido de rio abaixo no eixo x do modelo (depende de como o terminal foi encaixado no cais da cidade)
  const dn = Math.sign(route[0][0] - L.SHIP.x) || 1;
  ship.configure = (v) => S0.configure(v && v.lat == null ? Object.assign({}, v, { heading: dn > 0 ? L.QUAY_BEARING + 180 : L.QUAY_BEARING }) : v);
  // pilhas do convés acompanham o giro do casco (a malha das caixas fica fora do grupo do navio)
  ship.worldOf = function (col, tier) {
    const g = this.group, a = g.rotation.y, cx = this.flip * col.x, cz = col.z;
    return new THREE.Vector3(g.position.x + cx * Math.cos(a) + cz * Math.sin(a), (this.boxDy || 0) + L.SHIP.deck + 0.6 + tier * CT.CH, g.position.z - cx * Math.sin(a) + cz * Math.cos(a));
  };
  ship.replaceBoxes = function () {
    const a = this.group.rotation.y;
    for (const col of this.cols) col.list.forEach((c, t) => { if (c.idx != null) { const p = this.worldOf(col, t); this.pool.place(c, p.x, p.y, p.z, a, col.key, t); } });
  };
  // trecho da rota longe do cais (rio abaixo do ponto x do navio), na ordem borda → cais
  const farFrom = (x, len) => { const d = Math.sign(route[0][0] - x) || 1; return route.filter(([px]) => (px - x) * d > len * 1.5); };
  const along = (m) => { const u = m.s / m.len, p = m.curve.getPointAt(u), t = m.curve.getTangentAt(u), bd = -ship.flip, g = ship.group; g.position.x = p.x; g.position.z = p.z; g.rotation.y = Math.atan2(-t.z * bd, t.x * bd); };
  ship.arrive = function () {
    const g = this.group, x = g.position.x, off = L.SHIP.zIn - this.beam / 2 - 72, d = Math.sign(route[0][0] - x) || 1;
    const curve = curveOf(farFrom(x, this.len).concat([[x + d * this.len * 0.7, off], [x, off]])), len = curve.getLength();
    this.motion = { type: 'arrive', phase: 'city', curve, len, s: 0, cruise: len / 100, target: x };
    this.docked = false; this.ropes.visible = false; along(this.motion); this.replaceBoxes();
  };
  ship.update = function (dt) {
    const m = this.motion, g = this.group;
    if (m && m.type === 'depart' && m.phase === 'transit') {   // terminou de desencostar: afasta mais e gira
      const zB = L.SHIP.zIn - this.beam / 2;
      Object.assign(m, { phase: 'turn', z0: g.position.z, z1: zB - 330, x: g.position.x });
    }
    if (m && m.phase === 'turn') {
      if (this.radar && this.visible) this.radar.rotation.y += dt * 2.1;
      const k = Math.min(1, Math.abs(g.position.z - m.z0) / Math.abs(m.z1 - m.z0) + 0.06 * dt / 4);
      g.position.z = m.z0 + (m.z1 - m.z0) * k;
      const r = Math.min(1, Math.max(0, (k - 0.3) / 0.7)); g.rotation.y = Math.PI * r * r * (3 - 2 * r);
      if (k >= 1) {
        const curve = curveOf([[m.x, m.z1]].concat(farFrom(m.x, this.len).reverse())), len = curve.getLength();
        Object.assign(m, { phase: 'city', dep: true, curve, len, s: 0, cruise: len / 90 });
        along(m);   // depois do giro a proa aponta rio abaixo: a rota segue com o grupo girado (sem espelhar o casco)
      }
      this.replaceBoxes(); return;
    }
    if (m && m.phase === 'city') {
      if (this.radar && this.visible) this.radar.rotation.y += dt * 2.1;
      const left = m.len - m.s;
      const v = m.dep ? Math.min(m.cruise, 1 + m.s * 0.06) : Math.max(0.8, Math.min(m.cruise, left * 0.08));
      m.s = Math.min(m.len, m.s + v * dt); along(m);
      if (m.s >= m.len) {
        g.rotation.y = 0;
        if (m.dep) { this.motion = null; g.position.z = L.SHIP.zIn - this.beam / 2; m.done && m.done(); }
        else { g.position.x = m.target; this.motion = { type: 'arrive', phase: 'berth', x: m.target }; }
      }
      this.replaceBoxes(); return;
    }
    S0.update(dt);
  };
}
async function mountViau() {
  const t = TERM_BY_ID.viau; if (!t) return;
  const P = '/viau/src/';
  const [L, CT, BS, BD, PR, SH, CR, VH, YD, OP, SS, SK, MT, UT] = await Promise.all(['layout.js', 'containers.js', 'world/base.js', 'world/buildings.js', 'world/props.js', 'world/ship.js', 'world/cranes.js', 'world/vehicles.js', 'sim/yard.js', 'sim/ops.js', 'sim/shipsim.js', 'world/sky.js', 'materials.js', 'util.js'].map((f) => import(P + f)));
  const G = new THREE.Group(); G.name = 'terminal-viau';
  const FENCE = L.FENCE_Z + 1;
  const before = new Set();
  const keepOnly = (fromSet) => {   // tira o que cai fora do terminal (fundo, rio, rua e o outro lado)
    const b = new THREE.Box3(), c = new THREE.Vector3();
    for (const o of G.children) { if (fromSet.has(o)) continue; o.traverse((m) => {
      if (!m.isMesh && !m.isLine && !m.isPoints && !m.isSprite) return;
      b.setFromObject(m); b.getCenter(c);
      const phys = m.material && String(m.material.type).includes('Physical');
      if (b.min.y < -6 || b.max.y < -0.5 || phys || c.z > FENCE || (c.z < -4 && !m.isInstancedMesh)) m.visible = false;
    }); }
  };
  const base = BS.buildBase(G);
  if (base.ground) {   // chão do terminal recortado até a cerca, com a mesma textura
    const g0 = base.ground.geometry, W = g0.parameters.width, D = g0.parameters.height, bb = new THREE.Box3().setFromObject(base.ground);
    const g = new THREE.PlaneGeometry(W, FENCE, 1, 1); g.rotateX(-Math.PI / 2); g.translate((bb.min.x + bb.max.x) / 2, 0, FENCE / 2);
    const uvA = g.attributes.uv; for (let i = 0; i < uvA.count; i++) uvA.setY(i, uvA.getY(i) > 0.5 ? 1 : 1 - FENCE / D);
    base.ground.geometry = g;
  }
  G.children.forEach((o) => { if (o !== base.ground) before.add(o); });
  G.traverse((m) => { if (m !== base.ground && (m.isMesh || m.isLine)) { const b = new THREE.Box3().setFromObject(m), c = b.getCenter(new THREE.Vector3()); if (b.min.y < -6 || b.max.y < -0.5 || String(m.material && m.material.type).includes('Physical') || c.z > FENCE || c.z < -4) m.visible = false; } });
  const pool = new CT.Containers(G);
  const cg = SH.clipGroup(G); for (const m of [pool.mesh, pool.dyn, pool.caps]) cg.add(m);
  const mark = new Set(G.children);
  const bld = BD.buildBuildings(G, pool);
  const props = PR.buildProps(G, 3);
  keepOnly(mark);
  const ship = new SH.Ship(G, pool); ship.visible = false;
  const cranes = L.STS_X.map((x, i) => new CR.STS(G, x, i));
  const yard = new YD.Yard(pool); yard.fill(UT.rng(2016), 0.6);
  const rtgs = yard.blocks.map((b) => new CR.RTG(G, b));
  const train = new VH.Train(G, pool); VH.parkedCars(G, pool);
  const ops = new OP.Ops({ scene: G, pool, ship, cranes, rtgs, yard, train, barriers: bld.barriers });
  const vg = SH.clipGroup(G); vg.add(train.group); for (const tr of VH.Truck.all) vg.add(tr.obj);
  // atmosfera mínima para o navio simulado e as gaivotas, alimentada pelo clima e pela hora da cidade
  const atm = { k: { clouds: 0, fog: 0, rain: 0, snow: 0, ice: 0 }, weather: { wind: 10, windDir: 270 }, wxMode: 'live', timeMode: 'live', simDate: null, sun: { color: new THREE.Color('#fff3df') }, sunAlt: 30 };
  const shipSim = new SS.ShipSim({ ship, ops, atm }); shipSim.start();
  const gulls = new SK.Gulls(G, 14, { masts: props.masts });
  // posição no cais da cidade
  const f = t.frame, sc = f.len / (L.BASE.x1 - L.BASE.x0);
  const m = new THREE.Matrix4().makeBasis(V3(f.dx, 0, f.dz), V3(0, 1, 0), V3(-f.nx, 0, -f.nz)).scale(V3(sc, sc, sc));
  let y = 0; for (let k = 1; k <= 3; k++) { const u = f.len * k / 4; y = Math.max(y, heightAt(f.A.x + f.dx * u - f.nx * 1.2, f.A.z + f.dz * u - f.nz * 1.2)); }
  m.setPosition(f.A.x + f.dx * f.len / 2, y + 0.02, f.A.z + f.dz * f.len / 2);
  m.decompose(G.position, G.quaternion, G.scale);
  scene.add(G); G.updateMatrixWorld(true);
  // os planos de corte da borda são em coordenadas do mundo: levam a mesma transformação do grupo (uma vez só, são compartilhados)
  vg.clippingPlanes.forEach((pl) => pl.applyMatrix4(G.matrixWorld));
  MT.U.cloudShade.value = 0;   // as manchas de nuvem do Viau são em metros; na cidade a escala é outra
  VIAU_LIVE = {
    G, ops, ship, shipSim, gulls, pool, atm,
    update(dt) {
      atm.k.rain = W.rain; atm.k.snow = W.snow; atm.k.fog = W.fog; atm.k.clouds = W.cloud;
      atm.weather.wind = S.wind; atm.sunAlt = daylight > 0.5 ? 30 : -8;
      MT.U.night.value = night; MT.U.snow.value = snowCover; MT.U.wet.value = Math.max(W.rain, W.storm) * 0.8;
      ops.update(dt); shipSim.update(dt, false); pool.update(dt); ship.update(dt * shipSim.motionScale); gulls.update(dt, atm);
      MT.WU.shipOn.value = ship.visible ? 1 : 0;
    },
  };
  cityShip({ G, L, CT, ship, cg, sc });
  console.info('[viau] terminal montado no cais (escala', sc.toFixed(4), 'por metro)');
}""")

# ---------- 13. navios da cidade no cais Viau: ficam nos dados e na lista, mas quem aparece é o navio da maquete do Viau ----------
troca("  b.g.visible = !b.outside;", "  b.g.visible = !b.outside && !(VIAU_LIVE && b.berth === 'viau');")
troca("    const n = list.length; if (!n) return;\n    const slot = t.len / n;", "    const n = list.length; if (!n) return;\n    if (t.id === 'viau' && VIAU_LIVE) list.forEach((b) => { b.g.visible = false; });\n    const slot = t.len / n;")

# ---------- 14. pontos compatíveis: sincroniza antes de cada quadro ----------
troca("  SNS.render(dt);", "  for (const p of POINTS_COMPAT) p.sync();\n  SNS.render(dt);")

# ---------- 15. transporte do horário: discos em malha instanciada no lugar dos pontos ----------
# No motor novo os pontos de tamanho fixo na tela do horário (sizeAttenuation: false, sem teste de profundidade) saíam
# como um triângulo azul enorme no meio da cidade. Os discos usam os mesmos dados (posição e cor de cada viagem).
troca("    SCH.pts.layers.enable(1); g.add(SCH.trail, SCH.pts);",
      """    SCH.pts.layers.enable(1); g.add(SCH.trail, SCH.pts);
    SCH.pts.visible = false;
    { const dg = new THREE.CircleGeometry(1, 14); dg.rotateX(-Math.PI / 2);
      SCH.dots = new THREE.InstancedMesh(dg, new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, depthTest: false, depthWrite: false }), SCH.MAX);
      SCH.dots.count = 0; SCH.dots.frustumCulled = false; SCH.dots.renderOrder = 6; g.add(SCH.dots); }""")
troca("  SCH.pts.geometry.attributes.position.needsUpdate = SCH.pts.geometry.attributes.color.needsUpdate = true;",
      """  SCH.pts.geometry.attributes.position.needsUpdate = SCH.pts.geometry.attributes.color.needsUpdate = true;
  if (SCH.dots) {   // raio acompanha a distância da câmera: ~9 px na tela, como o ponto de antes
    const r = Math.max(0.06, camera.position.distanceTo(controls.target) * 0.0026), M = new THREE.Matrix4(), C = new THREE.Color();
    for (let i = 0; i < n; i++) { M.makeScale(r, 1, r).setPosition(pos[i * 3], pos[i * 3 + 1] + 0.05, pos[i * 3 + 2]); SCH.dots.setMatrixAt(i, M); SCH.dots.setColorAt(i, C.setRGB(col[i * 3], col[i * 3 + 1], col[i * 3 + 2])); }
    SCH.dots.count = n; SCH.dots.instanceMatrix.needsUpdate = true; if (SCH.dots.instanceColor) SCH.dots.instanceColor.needsUpdate = true;
  }""")

# ---------- 16. outros pontos que saíam enormes no motor novo: luzes das obras, anéis dos alertas e LED das câmeras ----------
# Mesmo defeito dos pontos do horário (seção 15): com obras do Québec 511 perto do Viau, as 12 luzes âmbar das obras
# viravam uma mancha amarela sobre o terminal. Ficam como objetos 3D comuns (esferas e anéis instanciados).
troca("  RW.blink.frustumCulled = false; g.add(RW.blink);",
      """  RW.blink.frustumCulled = false; g.add(RW.blink);
  RW.blink.visible = false;
  { const pa = lg.attributes.position, n = lights.length ? pa.count : 0, M = new THREE.Matrix4();
    RW.blinkDots = new THREE.InstancedMesh(new THREE.SphereGeometry(0.045, 10, 8), new THREE.MeshBasicMaterial({ color: '#ffae2a', transparent: true, opacity: 0.9, depthWrite: false, blending: THREE.AdditiveBlending }), Math.max(1, n));
    for (let i = 0; i < n; i++) RW.blinkDots.setMatrixAt(i, M.makeTranslation(pa.getX(i), pa.getY(i), pa.getZ(i)));
    RW.blinkDots.count = n; RW.blinkDots.frustumCulled = false; g.add(RW.blinkDots); }""")
troca("  if (RW.blink) RW.blink.material.opacity = (t * 1.6) % 1 < 0.5 ? 0.95 : 0.15;",
      "  if (RW.blink) RW.blink.material.opacity = (t * 1.6) % 1 < 0.5 ? 0.95 : 0.15;\n  if (RW.blinkDots) RW.blinkDots.material.opacity = RW.blink.material.opacity;")
troca("  ALR.rings.renderOrder = 21; ALR.rings.frustumCulled = false; g.add(ALR.rings);",
      """  ALR.rings.renderOrder = 21; ALR.rings.frustumCulled = false; g.add(ALR.rings);
  ALR.rings.visible = false;
  { const n = ring.length / 3, rgeo = new THREE.RingGeometry(0.62, 1, 28); rgeo.rotateX(-Math.PI / 2);
    ALR.ringDots = new THREE.InstancedMesh(rgeo, new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, depthTest: false, depthWrite: false, side: THREE.DoubleSide }), Math.max(1, n));
    const C = new THREE.Color();
    for (let i = 0; i < n; i++) ALR.ringDots.setColorAt(i, C.setRGB(rcol[i * 3], rcol[i * 3 + 1], rcol[i * 3 + 2]));
    ALR.ringDots.count = n; ALR.ringDots.renderOrder = 21; ALR.ringDots.frustumCulled = false; ALR.ringPos = ring; g.add(ALR.ringDots); }""")
troca("  ALR.rings.material.size = (18 + 22 * b) * Math.min(window.devicePixelRatio || 1, 2); ALR.rings.material.opacity = 0.55 + 0.45 * (1 - b);",
      """  ALR.rings.material.size = (18 + 22 * b) * Math.min(window.devicePixelRatio || 1, 2); ALR.rings.material.opacity = 0.55 + 0.45 * (1 - b);
  if (ALR.ringDots) {   // raio acompanha a distância da câmera (o anel tinha tamanho fixo na tela)
    const r = camera.position.distanceTo(controls.target) * (0.004 + 0.005 * b), M = new THREE.Matrix4(), P = ALR.ringPos;
    for (let i = 0; i < ALR.ringDots.count; i++) ALR.ringDots.setMatrixAt(i, M.makeScale(r, 1, r).setPosition(P[i * 3], P[i * 3 + 1], P[i * 3 + 2]));
    ALR.ringDots.instanceMatrix.needsUpdate = true; ALR.ringDots.material.opacity = ALR.rings.material.opacity;
  }""")
troca("  CAMS.led.frustumCulled = false; g.add(CAMS.led);",
      """  CAMS.led.frustumCulled = false; g.add(CAMS.led);
  CAMS.led.visible = false;
  { const M = new THREE.Matrix4(), n = CAMS.list.length;
    CAMS.ledDots = new THREE.InstancedMesh(new THREE.SphereGeometry(0.06, 10, 8), new THREE.MeshBasicMaterial({ color: '#ff4a3a', transparent: true, opacity: 0.9, depthWrite: false, blending: THREE.AdditiveBlending }), Math.max(1, n));
    for (let i = 0; i < n; i++) CAMS.ledDots.setMatrixAt(i, M.makeTranslation(ledPos[i * 3], ledPos[i * 3 + 1], ledPos[i * 3 + 2]));
    CAMS.ledDots.count = n; CAMS.ledDots.frustumCulled = false; g.add(CAMS.ledDots); }""")
troca("  CAMS.led.material.opacity = 0.35 + 0.55 * ((t * 1.2) % 1 < 0.5 ? 1 : 0.2);",
      "  CAMS.led.material.opacity = 0.35 + 0.55 * ((t * 1.2) % 1 < 0.5 ? 1 : 0.2);\n  if (CAMS.ledDots) CAMS.ledDots.material.opacity = CAMS.led.material.opacity;")

(RAIZ / 'diorama-v2.html').write_text(s)
print('ok →', RAIZ / 'diorama-v2.html', f'({len(s):,} bytes)')
