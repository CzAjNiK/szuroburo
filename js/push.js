// Powiadomienia o wiadomościach na czacie, także przy zamkniętej aplikacji (Web Push). Odpowiednik: Push.kt
import { html, useApp, Btn, Switch } from './ui.js';
import { changed, toast } from './settings.js';
import { configured, account, api, pushState } from './community.js';
import { isIos, standalone } from './sensors.js';

const able = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
const bytes = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
const manager = async () => (await navigator.serviceWorker.ready).pushManager;
const send = s => { const { endpoint, keys } = s.toJSON(); return account.with(x => api.savePush(x, endpoint, keys.p256dh, keys.auth)).then(() => endpoint); };
async function subscribe() {
  const m = await manager(), key = await account.with(api.pushKey), options = { userVisibleOnly: true, applicationServerKey: bytes(key) };
  let s; try { s = await m.subscribe(options); } catch (e) {
    // Zgłoszenie z innym kluczem serwera trzeba najpierw usunąć.
    const old = await m.getSubscription(); if (!old) throw e; await old.unsubscribe(); s = await m.subscribe(options);
  }
  const user = account.stored()?.userId, endpoint = await send(s); if (user && account.stored()?.userId === user) pushState.set({ user, endpoint });
}
export const push = {
  busy: false, error: '',
  get on() { const s = pushState.get(), user = account.stored()?.userId; return !!s?.endpoint && s.user === user && able() && Notification.permission === 'granted'; },
  /** Dlaczego nie da się włączyć; pusty tekst oznacza, że można. */
  get problem() {
    if (!able()) return isIos && !standalone() ? 'Dodaj aplikację do ekranu początkowego i otwórz ją z ikony.' : 'Potrzebny jest iOS 16.4 lub nowszy.';
    return Notification.permission === 'denied' ? 'Zablokowane. Włącz je w Ustawieniach iPhone’a: Powiadomienia → SzuroBuro.' : '';
  },
  /** Wywołać prosto z dotknięcia, bo inaczej iPhone nie zapyta o zgodę. */
  async set(on) {
    if (push.busy) return; push.busy = true; push.error = '';
    try {
      const asked = on ? Notification.requestPermission() : null; changed();
      if (!on) await push.leave(); else if (await asked === 'granted') { await subscribe(); toast('Powiadomienia włączone'); }
    } catch (e) { push.error = e.status === 404 || e.code === 'PGRST202' ? 'Serwer ekipy nie wysyła jeszcze powiadomień.' : e.status ? e.message : navigator.onLine ? 'Nie udało się włączyć powiadomień. Spróbuj ponownie.' : 'Brak połączenia z internetem.'; }
    finally { push.busy = false; changed(); }
  },
  /** Przy wylogowaniu albo wyłączeniu, póki jest sesja. Po usunięciu zgłoszenia telefon i tak nic już nie dostanie. */
  async leave() {
    const s = pushState.get(); pushState.set(null); if (s?.endpoint && account.stored()) await account.with(x => api.dropPush(x, s.endpoint)).catch(() => { });
    await push.forget();
  },
  async forget() { try { await (await (await navigator.serviceWorker?.getRegistration())?.pushManager?.getSubscription())?.unsubscribe(); } catch { } },
  /** iPhone potrafi zmienić albo skasować zgłoszenie, więc sprawdzamy je przy każdym otwarciu. */
  async refresh() {
    if (!configured || !able()) return; if (!account.stored()) return push.forget(); if (!push.on) return;
    try { const s = await (await manager()).getSubscription(); if (s?.endpoint !== pushState.get().endpoint) await subscribe(); } catch { }
  },
  /** Otwarty czat sam pokazuje wiadomości, więc powiadomienia o nich są zbędne. */
  async clear() { try { for (const n of await (await navigator.serviceWorker?.getRegistration())?.getNotifications() ?? []) n.close(); } catch { } }
};
export function PushSwitch() {
  useApp(); const problem = push.problem;
  return html`<${Switch} label="Nowe wiadomości na czacie" detail=${push.error || problem || 'Przychodzą też przy zamkniętej aplikacji. Treść jest zaszyfrowana po drodze.'} on=${push.on} disabled=${push.busy || !!problem && !push.on} onChange=${push.set}/>`;
}
/** Zachęta nad polem wiadomości, dopóki ktoś jej nie zamknie. */
export function PushHint() {
  useApp(); if (push.on || pushState.hidden() || push.problem) return null;
  return html`<div class="row small"><span class="grow">${push.error || 'Powiadamiać o nowych wiadomościach?'}</span><${Btn} kind="text" onClick=${() => { pushState.hide(); changed(); }}>Nie teraz<//><${Btn} kind="text" disabled=${push.busy} onClick=${() => push.set(true)}>Włącz<//></div>`;
}
