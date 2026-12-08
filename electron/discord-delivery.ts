import type {DiscordKind} from '../src/shared/discord';
import type {DiscordPreferences} from './discord-settings';

type Kind = DiscordKind | 'test';
interface Message {
  kind: Kind;
  content: string;
  expires: number;
  finish?: (problem?: string) => void;
}
const maxQueue = 64;
const lifetime = 120_000;
const cancelled = 'Discord gönderimi iptal edildi.';
const expired = 'Bildirim bekleme süresi doldu.';
const unavailable = 'Discord’a ulaşılamadı. Bağlantınızı kontrol edin.';
const badWebhook = 'Discord webhook adresini reddetti. Adresi kontrol edip yeniden kaydedin.';
function milliseconds(value: unknown) {
  if (typeof value !== 'number' && typeof value !== 'string' || value === '') return 0;
  const seconds = Number(value);
  return Number.isFinite(seconds) && seconds > 0 ? Math.ceil(seconds * 1000) : 0;
}

/** One in-flight POST, shared by tests and gameplay. Never retry an ambiguous POST. */
export class DiscordDelivery {
  private queue: Message[] = [];
  private timer?: ReturnType<typeof setTimeout>;
  private active?: {message: Message; controller: AbortController};
  private blockedUntil = 0;
  private rejected = false;
  private closed = false;
  constructor(private prefs: Pick<DiscordPreferences, 'allows' | 'endpoint'>, private request: typeof fetch = fetch) {}

  enqueue(kind: DiscordKind, content: string) {
    this.add({kind, content, expires: Date.now() + lifetime});
  }
  test(content: string) {
    return new Promise<void>((resolve, reject) => this.add({kind: 'test', content, expires: Date.now() + lifetime,
      finish: problem => problem ? reject(new Error(problem)) : resolve()}));
  }
  private add(message: Message) {
    if (this.closed || !this.prefs.allows(message.kind)) { message.finish?.(cancelled); return; }
    if (this.rejected) { message.finish?.(badWebhook); return; }
    if (this.queue.length >= maxQueue) { message.finish?.('Discord bildirim kuyruğu dolu.'); return; }
    this.queue.push(message);
    this.schedule();
  }
  settingsChanged(destinationChanged: boolean) {
    if (destinationChanged) this.rejected = false;
    const keep = (message: Message) => !this.closed && !destinationChanged && this.prefs.allows(message.kind);
    this.queue = this.queue.filter(message => {
      if (keep(message)) return true;
      message.finish?.(cancelled);
      return false;
    });
    if (this.active && !keep(this.active.message)) this.active.controller.abort();
    clearTimeout(this.timer);
    this.timer = undefined;
    this.schedule();
  }
  close() { this.closed = true; this.settingsChanged(true); }
  private schedule() {
    if (this.closed || this.timer || this.active || !this.queue.length) return;
    const at = Math.min(this.blockedUntil, this.queue[0].expires);
    this.timer = setTimeout(() => {
      this.timer = undefined;
      void this.run();
    }, Math.max(0, at - Date.now()));
  }
  private async run() {
    const message = this.queue.shift();
    if (!message) return;
    const controller = new AbortController();
    this.active = {message, controller};
    const timeout = setTimeout(() => controller.abort(), 10_000);
    try {
      if (message.expires <= Date.now()) { message.finish?.(expired); return; }
      if (!this.prefs.allows(message.kind)) { message.finish?.(cancelled); return; }
      if (this.rejected) { message.finish?.(badWebhook); return; }
      if (Date.now() < this.blockedUntil) { this.queue.unshift(message); return; }
      let url: string;
      try { url = await this.prefs.endpoint(); }
      catch { message.finish?.('Webhook güvenli depodan okunamadı. Adresi yeniden kaydedin.'); return; }
      if (controller.signal.aborted) { message.finish?.(cancelled); return; }
      const response = await this.request(url + '?wait=true', {
        method: 'POST', redirect: 'error', credentials: 'omit', signal: controller.signal,
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({content: message.content, flags: 4, allowed_mentions: {parse: []}}),
      });
      const reset = milliseconds(response.headers.get('x-ratelimit-reset-after'));
      if (response.headers.get('x-ratelimit-remaining') === '0')
        this.blockedUntil = Math.max(this.blockedUntil, Date.now() + (reset || 1000));
      if (response.status === 429) {
        const header = milliseconds(response.headers.get('retry-after'));
        const data = await response.json().catch(() => null);
        this.blockedUntil = Math.max(this.blockedUntil, Date.now() + (Math.max(header, milliseconds(data?.retry_after), reset) || 1000));
        if (!controller.signal.aborted && this.prefs.allows(message.kind)) this.queue.unshift(message);
        else message.finish?.(cancelled);
        return;
      }
      void response.body?.cancel().catch(() => {});
      if (controller.signal.aborted) { message.finish?.(cancelled); return; }
      if (response.ok) { message.finish?.(); return; }
      if ([401, 403, 404].includes(response.status)) {
        this.rejected = true;
        message.finish?.(badWebhook);
      } else {
        this.blockedUntil = Math.max(this.blockedUntil, Date.now() + 15_000);
        message.finish?.(unavailable);
      }
    } catch {
      this.blockedUntil = Math.max(this.blockedUntil, Date.now() + 15_000);
      message.finish?.(unavailable);
    } finally {
      clearTimeout(timeout);
      this.active = undefined;
      this.schedule();
    }
  }
}
