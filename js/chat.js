// Czat ekipy: krótka historia w telefonie i pobieranie nowych wiadomości, gdy aplikacja jest otwarta. Odpowiednik: Chat.kt
import { html, useState, useEffect, useLayoutEffect, useRef, useApp, Icon, Btn, Field, Confirm, EmptyState, Progress, SectionHeader } from './ui.js';
import { Files, uuid } from './db.js';
import { changed } from './settings.js';
import { configured, account, api, mayChat, isGuest, CHAT_CACHE } from './community.js';
import { crew, LOADING, READY } from './crew.js';
import { Face } from './places.js';
import { push, PushHint } from './push.js';

export const MAX_MESSAGE = 1000;
let owner = '', crewId = null, running = null, epoch = 0, draftId = null, read = '';
export const chat = {
  /** Od najstarszej: {id, body, at, author, nick}. */
  list: [], error: '', /** Czy wiadomo już, że konto należy do ekipy: null oznacza, że jeszcze nie. */ member: null, /** Ranga bez czatu: 'child', 'parent' albo 'viewer'. */ denied: '', loaded: false, sending: false,
  /** Czy pokazywać czat; zanim znamy rangę, decyduje ostatnia odpowiedź serwera. */
  get open() { return crew.state === READY ? crew.mayChat : !chat.denied; },
  get user() { return account.stored()?.userId ?? null; },
  get unread() { const me = chat.user; return me ? chat.list.filter(m => m.at > read && m.author !== me).length : 0; },
  /** Pobiera nowe wiadomości; [full] pobiera całą historię, żeby zniknęły usunięte. */
  sync(full = false) {
    if (!configured) return Promise.resolve();
    if (running) return full ? running.then(() => chat.sync(true)) : running;
    return running = exchange(full).then(() => { chat.error = ''; }, e => { chat.error = e.message || 'Nie udało się pobrać wiadomości.'; }).finally(() => { running = null; chat.loaded = true; changed(); });
  },
  markRead() { const last = chat.list[chat.list.length - 1]?.at; if (last && last > read) { read = last; keep(); changed(); } },
  /** Zwraca true, gdy serwer przyjął wiadomość. Po zerwanym połączeniu ta sama treść zachowuje identyfikator. */
  async send(text) {
    const body = text.trim(); if (!body || chat.sending || !crewId) return false;
    if (draftId?.body !== body) draftId = { id: uuid(), body };
    chat.sending = true; chat.error = ''; changed();
    try { await account.with(s => api.addMessage(s, crewId, draftId.id, body)); }
    catch (e) { if (e.status !== 409) { chat.error = e.code === '42501' ? 'Nie masz już dostępu do tego czatu.' : e.message; if (e.code === '42501') chat.sync(true); return false; } }
    finally { chat.sending = false; changed(); }
    const { id } = draftId; account.with(s => api.notifyCrew(s, id)).catch(() => { });
    draftId = null; await running; await chat.sync(); return true;
  },
  async remove(m) { try { await account.with(s => api.deleteMessage(s, m.id)); chat.list = chat.list.filter(x => x.id !== m.id); keep(); } catch (e) { chat.error = e.message; } changed(); await running; chat.sync(true); }
};
function reset() { epoch++; owner = ''; crewId = null; read = ''; draftId = null; chat.list = []; chat.member = null; chat.denied = ''; chat.loaded = false; }
const keep = () => owner && Files.put(CHAT_CACHE, { owner, read, list: chat.list }).catch(() => { });
async function exchange(full) {
  const user = chat.user; if (!user) { reset(); return; }
  if (!owner.startsWith(user + ':')) {
    const denied = chat.denied; reset(); chat.denied = denied; const o = (await Files.get(CHAT_CACHE).catch(() => null))?.data;
    if (o?.owner?.startsWith(user + ':')) { owner = o.owner; crewId = owner.slice(user.length + 1); read = o.read || ''; chat.list = o.list; chat.member = true; changed(); } full = true;
  }
  const turn = epoch;
  if (full) {
    const c = await account.with(api.crew); if (turn !== epoch) return;
    if (!c) { reset(); chat.member = false; await Files.remove(CHAT_CACHE); return; }
    crew.learn(c, user); const own = c.members.find(m => m.userId === user); if (own && !mayChat(own)) { reset(); chat.member = false; chat.denied = own.role; await Files.remove(CHAT_CACHE); return; }
    if (c.id !== crewId) { read = ''; chat.list = []; } chat.denied = ''; crewId = c.id; owner = `${user}:${c.id}`; chat.member = true;
  }
  if (!crewId) return;
  const last = full ? null : chat.list[chat.list.length - 1]?.at, fresh = await account.with(s => api.messages(s, crewId, last)); if (turn !== epoch || chat.user !== user) return;
  const known = new Set(fresh.map(m => m.id)); if (!full && !fresh.length) return;
  chat.list = last ? [...chat.list.filter(m => !known.has(m.id)), ...fresh].slice(-300) : fresh; await keep();
}

const two = n => String(n).padStart(2, '0');
export const messageTime = (at, now = new Date()) => { const d = new Date(at), time = `${two(d.getHours())}:${two(d.getMinutes())}`; return d.toDateString() === now.toDateString() ? time : `${two(d.getDate())}.${two(d.getMonth() + 1)} ${time}`; };

export function ChatScreen({ onAccount }) {
  useApp(); const [text, setText] = useState(''), [picked, setPicked] = useState(null), [removing, setRemoving] = useState(null), end = useRef(null), me = chat.user, last = chat.list[chat.list.length - 1]?.id;
  useEffect(() => { if (crew.state === LOADING) crew.open(); chat.sync(true); let n = 0; const t = setInterval(() => { if (!document.hidden) chat.sync(++n % 12 === 0); }, 5000); return () => clearInterval(t); }, []);
  // Przewijamy do nowej wiadomości tylko wtedy, gdy ktoś nie czyta właśnie starszych.
  const box = () => end.current?.closest('.scroll'), force = useRef(true), b = box(), near = !b || b.scrollHeight - b.scrollTop - b.clientHeight < 120;
  useLayoutEffect(() => { const b = box(); if (b && (near || force.current)) b.scrollTop = b.scrollHeight; if (last) force.current = false; }, [last, chat.member]);
  useEffect(() => { if (!document.hidden) chat.markRead(); });
  useEffect(() => { const f = () => { if (!document.hidden) { push.clear(); chat.sync(); } }, on = e => { if (e.data?.type === 'czat') f(); }; f(); document.addEventListener('visibilitychange', f); navigator.serviceWorker?.addEventListener('message', on); return () => { document.removeEventListener('visibilitychange', f); navigator.serviceWorker?.removeEventListener('message', on); }; }, []);
  const send = async () => { force.current = true; if (await chat.send(text)) setText(t => t === text ? '' : t); };
  const denied = me && (crew.state === READY && !crew.mayChat ? crew.role : chat.denied);
  if (denied) return html`<${SectionHeader} title="Czat ekipy" subtitle="Rozmowa tylko dla jeżdżących"/><${EmptyState} icon="chat" title="Czat jest wyłączony" detail=${isGuest(denied) ? 'Rodzic i Widz oglądają mapę ekipy, ale bez czatu.' : 'Admin ekipy może go włączyć na Twoim koncie.'}/>`;
  if (!me || chat.member === false) return html`<${SectionHeader} title="Czat ekipy" subtitle="Rozmowa tylko dla ekipy"/><${EmptyState} icon="chat" title=${me ? 'Najpierw dołącz do ekipy' : 'Zaloguj się na konto ekipy'} detail="Czat widzą tylko osoby z Twojej ekipy."/><${Btn} class="wide" onClick=${onAccount}>Konto ekipy<//>`;
  return html`<${SectionHeader} title="Czat ekipy" subtitle="Wiadomości znikają po 30 dniach"/>${!chat.loaded && !chat.list.length && html`<${Progress}/>`}
    <div class="chat">${chat.loaded && !chat.error && !chat.list.length && html`<${EmptyState} icon="chat" title="Cisza w ekipie" detail="Napisz pierwszą wiadomość."/>`}
      ${chat.list.map((m, i) => { const own = m.author === me, first = chat.list[i - 1]?.author !== m.author, on = picked === m.id; return html`<div key=${m.id} class=${`msg ${own ? 'own' : ''}`}>${!own && html`<span class="who">${first && html`<${Face} id=${m.author} nick=${m.nick} size=${32}/>`}</span>`}<div>
        ${!own && first && html`<small class="muted">${m.nick}</small>`}<button type="button" class="bubble" aria-expanded=${on} onClick=${() => setPicked(on ? null : m.id)}><span>${m.body}</span><small>${messageTime(m.at)}</small></button>${on && (own || crew.admin) && html`<${Btn} kind="text" danger onClick=${() => setRemoving(m)}>Usuń<//>`}</div></div>`; })}</div>
    <div class="composer">${chat.member && html`<${PushHint}/>`}${chat.error && html`<p class="late small">${chat.error}</p>`}<div class="row"><${Field} class="grow" label="Wiadomość" value=${text} onInput=${setText} max=${MAX_MESSAGE} multi rows=${1}/><${Btn} disabled=${!text.trim() || chat.sending || !chat.member} onClick=${send}>${chat.sending ? 'Wysyłam…' : 'Wyślij'}<//></div></div><i ref=${end}/>
    ${removing && html`<${Confirm} title="Usunąć wiadomość?" text="Zniknie u całej ekipy." onDismiss=${() => setRemoving(null)} onConfirm=${() => { const m = removing; setRemoving(null); setPicked(null); chat.remove(m); }}/>`}`;
}
