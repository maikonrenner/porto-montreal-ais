// Nível do São Lourenço em Montréal, ao vivo, pela API pública IWLS do Serviço Hidrográfico do Canadá
// (Pêches et Océans Canada). Sem chave. Estação padrão: Montréal, Jetée no 1 (código 15520), a mais perto
// da Viau; dá para trocar com RIVER_STATION no .env. Devolve o nível agora, a média dos últimos 30 dias e a
// diferença entre os dois (é essa diferença que a maquete usa para subir ou baixar a água e o navio).
// Limites da API: 3 pedidos/s e 30/min por IP; aqui são 2 pedidos a cada 10 minutos.
const BASE = 'https://api-iwls.dfo-mpo.gc.ca/api/v1';

function createRiver(env = process.env) {
  const code = env.RIVER_STATION || '15520';
  const S = { station: null, data: null, at: 0, p: null, error: null };
  const get = async (u) => {
    const r = await fetch(u, { headers: { 'User-Agent': 'porto-montreal-ais (diorama)', Accept: 'application/json' }, signal: AbortSignal.timeout(12000) });
    if (!r.ok) throw new Error('IWLS HTTP ' + r.status);
    return r.json();
  };
  async function station() {
    if (S.station) return S.station;
    let list = await get(`${BASE}/stations?code=${encodeURIComponent(code)}`);
    if (!Array.isArray(list) || !list.length) {
      // código não encontrado: procura uma estação de Montréal na região do Québec que tenha nível observado
      list = (await get(`${BASE}/stations?chs-region-code=QUE&time-series-code=wlo`)).filter((s) => /montr[ée]al/i.test(s.officialName || ''));
      list.sort((a, b) => (/jet[ée]e/i.test(b.officialName) ? 1 : 0) - (/jet[ée]e/i.test(a.officialName) ? 1 : 0));
    }
    if (!list.length) throw new Error('estação IWLS não encontrada');
    S.station = { id: list[0].id, code: list[0].code, name: list[0].officialName, lat: list[0].latitude, lon: list[0].longitude };
    return S.station;
  }
  async function refresh() {
    const st = await station(), now = Date.now(), iso = (t) => new Date(t).toISOString().replace(/\.\d+Z$/, 'Z');
    const recent = await get(`${BASE}/stations/${st.id}/data?time-series-code=wlo&from=${iso(now - 3 * 3600e3)}&to=${iso(now)}&resolution=FIVE_MINUTES`);
    const month = await get(`${BASE}/stations/${st.id}/data?time-series-code=wlo&from=${iso(now - 30 * 86400e3)}&to=${iso(now)}&resolution=SIXTY_MINUTES`);
    const ok = (a) => (Array.isArray(a) ? a : []).filter((d) => d && typeof d.value === 'number' && d.qcFlagCode !== '3');
    const r = ok(recent), m = ok(month);
    if (!r.length) throw new Error('sem leitura recente');
    const last = r[r.length - 1], mean = m.length ? m.reduce((s, d) => s + d.value, 0) / m.length : last.value;
    const prev = r.find((d) => Date.parse(d.eventDate) >= Date.parse(last.eventDate) - 3600e3) || r[0];
    S.data = { source: 'IWLS · Pêches et Océans Canada', station: st, level: +last.value.toFixed(3), mean30: +mean.toFixed(3), delta: +(last.value - mean).toFixed(3),
      trend: +(last.value - prev.value).toFixed(3), at: Date.parse(last.eventDate) };
    S.at = now; S.error = null;
  }
  async function now() {
    if (S.data && Date.now() - S.at < 10 * 60e3) return S.data;
    if (!S.p) S.p = refresh().catch((e) => { S.error = e.message; }).finally(() => { S.p = null; });
    await S.p;
    if (!S.data) throw new Error(S.error || 'sem dados');
    return S.data;
  }
  return { now, status: () => ({ station: S.station, at: S.at, error: S.error }) };
}
module.exports = { createRiver };
