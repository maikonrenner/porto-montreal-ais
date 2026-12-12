// Balão de mensagem: quem visita pode escrever para o autor da maquete. A mensagem vai para o Worker e aparece no
// painel de acessos (/painel/). Nome e contato são opcionais e só servem para responder.
import { tr, state } from './content.js';
const API = (window.VIAU_API || 'https://montreal-live-api.maikonrenner.workers.dev').replace(/\/$/, '');
const $ = (s) => document.querySelector(s);

export class Chat {
  constructor() {
    this.btn = $('#chatBtn'); this.card = $('#chatCard'); this.form = $('#chatForm');
    this.btn.onclick = () => this.toggle();
    $('#chatClose').onclick = () => this.toggle(false);
    addEventListener('keydown', (e) => { if (e.key === 'Escape' && !this.card.hidden) { e.stopPropagation(); this.toggle(false); } }, true);
    this.form.addEventListener('submit', (e) => { e.preventDefault(); this.send(); });
    $('#chatMsg').addEventListener('input', () => { $('#chatErr').textContent = ''; });
    this.texts();
  }
  texts() {
    const t = (id, pt, fr, en) => { $(id).textContent = tr(pt, fr, en); };
    this.btn.setAttribute('aria-label', tr('Escrever uma mensagem', 'Écrire un message', 'Send a message'));
    t('#chatTitle', 'Escreva para mim', 'Écrivez-moi', 'Write to me');
    t('#chatLead', 'Uma pergunta, uma ideia ou uma oportunidade? Sua mensagem chega direto para mim.', 'Une question, une idée ou une occasion ? Votre message m’arrive directement.', 'A question, an idea or an opportunity? Your message comes straight to me.');
    t('#chatMsgL', 'Mensagem', 'Message', 'Message');
    t('#chatNameL', 'Seu nome (opcional)', 'Votre nom (facultatif)', 'Your name (optional)');
    t('#chatContactL', 'E-mail ou LinkedIn, para eu responder (opcional)', 'Courriel ou LinkedIn, pour vous répondre (facultatif)', 'Email or LinkedIn, so I can reply (optional)');
    t('#chatNote', 'Seus dados servem só para responder a esta mensagem.', 'Vos coordonnées servent seulement à répondre à ce message.', 'Your details are only used to reply to this message.');
    t('#chatSend', 'Enviar', 'Envoyer', 'Send');
    t('#chatThanks', 'Obrigado! Sua mensagem chegou. Eu respondo assim que puder.', 'Merci ! Votre message est bien arrivé. Je vous réponds dès que possible.', 'Thank you! Your message arrived. I’ll reply as soon as I can.');
    t('#chatAgain', 'Escrever outra', 'Écrire un autre message', 'Write another');
    $('#chatClose').setAttribute('aria-label', tr('Fechar', 'Fermer', 'Close'));
    $('#chatAgain').onclick = () => this.reset();
  }
  toggle(on = this.card.hidden) {
    this.card.hidden = !on; this.btn.setAttribute('aria-expanded', String(on));
    if (on && !this.sent) setTimeout(() => $('#chatMsg').focus(), 30);
  }
  reset() { this.sent = false; this.form.hidden = false; $('#chatDone').hidden = true; this.form.reset(); $('#chatMsg').focus(); }
  async send() {
    const msg = $('#chatMsg').value.trim(), err = $('#chatErr'), btn = $('#chatSend');
    if (msg.length < 2) { err.textContent = tr('Escreva sua mensagem antes de enviar.', 'Écrivez votre message avant de l’envoyer.', 'Write your message before sending.'); $('#chatMsg').focus(); return; }
    btn.disabled = true; btn.textContent = tr('Enviando…', 'Envoi…', 'Sending…'); err.textContent = '';
    let vid = null; try { vid = localStorage.getItem('ml-vid'); } catch (e) { /* sem armazenamento */ }
    try {
      const r = await fetch(API + '/api/message', { method: 'POST', headers: { 'Content-Type': 'text/plain' },
        body: JSON.stringify({ msg, name: $('#chatName').value, contact: $('#chatContact').value, hp: $('#chatHp').value, lang: state.lang, vid }) });
      if (r.status === 429) throw new Error('limite');
      if (!r.ok) throw new Error('HTTP ' + r.status);
      this.sent = true; this.form.hidden = true; $('#chatDone').hidden = false; $('#chatAgain').focus();
    } catch (e) {
      err.textContent = e.message === 'limite'
        ? tr('Muitas mensagens seguidas. Tente de novo em alguns minutos.', 'Trop de messages d’affilée. Réessayez dans quelques minutes.', 'Too many messages in a row. Try again in a few minutes.')
        : tr('A mensagem não foi enviada. Verifique a conexão e tente de novo.', 'Le message n’est pas parti. Vérifiez votre connexion et réessayez.', 'The message wasn’t sent. Check your connection and try again.');
    } finally { btn.disabled = false; btn.textContent = tr('Enviar', 'Envoyer', 'Send'); }
  }
}
