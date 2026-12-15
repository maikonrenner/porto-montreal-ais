// Contagem de visitas para o painel de acessos (/painel/): avisa o Worker quando a maquete abre e, ao sair, quanto
// tempo a pessoa ficou. Sem cookies e sem IP: um número aleatório no navegador para contar pessoas diferentes, a origem
// (site de onde veio ou ?src= do link) e o tamanho da tela; país e cidade aproximados o Worker tira da própria rede.
// Não conta a filmagem (?capture), navegadores automatizados nem o navegador do dono (marcado ao abrir o painel).
const API = (window.VIAU_API || '').replace(/\/$/, '');

export function countVisit() {
  const q = new URLSearchParams(location.search);
  if (!API || q.has('capture') || navigator.webdriver) return;
  const store = (k, make) => { try { let v = localStorage.getItem(k); if (!v && make) { v = make(); localStorage.setItem(k, v); } return v; } catch (e) { return make ? make() : null; } };
  const rid = () => (crypto.randomUUID ? crypto.randomUUID() : String(Math.random()).slice(2) + Date.now());
  const vid = store('ml-vid', rid), me = store('ml-me') === '1', sid = rid(), t0 = performance.now();
  let ref = null; try { const r = document.referrer && new URL(document.referrer); if (r && r.host !== location.host) ref = r.host.replace(/^www\./, ''); } catch (e) { /* sem origem */ }
  const send = (o) => {
    const body = JSON.stringify({ sid, ...o });
    if (!(navigator.sendBeacon && navigator.sendBeacon(API + '/api/hit', new Blob([body], { type: 'text/plain' }))))
      fetch(API + '/api/hit', { method: 'POST', body, keepalive: true, headers: { 'Content-Type': 'text/plain' } }).catch(() => {});
  };
  send({ t: 'open', site: 'viau', vid, me, src: q.get('src') || q.get('utm_source'), ref, lang: navigator.language, w: screen.width, h: screen.height });
  // tempo na página: atualizado a cada saída da aba (o último valor vale)
  const end = () => send({ t: 'end', dur: (performance.now() - t0) / 1000 });
  addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') end(); });
  // o navegador do app do LinkedIn quase nunca avisa a saída: o tempo também vai a cada 15 s enquanto a página está à vista
  setInterval(() => { if (document.visibilityState === 'visible') end(); }, 15000);
  addEventListener('pagehide', end);
}
