import {defaultDiscordSettings, discordDigestIntervals, discordKinds, type DiscordSettings, type DiscordSettingsPatch} from '../src/shared/discord';

interface Store {
  getSetting(key: string): unknown;
  setSetting(key: string, value: unknown): void;
}
interface SecretStorage {
  isAsyncEncryptionAvailable(): Promise<boolean>;
  encryptStringAsync(value: string): Promise<Buffer>;
  decryptStringAsync(value: Buffer): Promise<{result: string}>;
  getSelectedStorageBackend(): string;
}
const key = 'discord-webhook-v1';
const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const invalid = () => new Error('Discord bildirim ayarı geçersiz.');
const validItemId=(id:unknown):id is number=>typeof id==='number' && Number.isSafeInteger(id) && id>0 && id<=0xffffffff;
export function webhookUrl(input: unknown): string {
  // Reconstruct a single fixed-origin execute endpoint. Never echo a rejected secret.
  const match = typeof input === 'string' && input.length <= 512 &&
    /^https:\/\/(?:(?:canary|ptb)\.)?discord(?:app)?\.com\/api\/(?:v\d{1,2}\/)?webhooks\/(\d{1,20})\/([A-Za-z0-9_-]{16,256})\/?$/.exec(input.trim());
  if (!match) throw new Error('Geçerli bir Discord Webhook URL’si girin.');
  return `https://discord.com/api/webhooks/${match[1]}/${match[2]}`;
}

function applyFlags(state: DiscordSettings, patch: Record<string, unknown>) {
  if ('digestMinutes' in patch) {
    const interval=discordDigestIntervals.find(value=>value===patch.digestMinutes);
    if(!interval)throw invalid();
    state.digestMinutes=interval;
  }
  if ('enabled' in patch) {
    if (typeof patch.enabled !== 'boolean') throw invalid();
    state.enabled = patch.enabled;
  }
  if ('kinds' in patch) {
    if (!object(patch.kinds)) throw invalid();
    for (const [kind, value] of Object.entries(patch.kinds)) {
      if (!discordKinds.some(k => k === kind) || typeof value !== 'boolean') throw invalid();
      state.kinds[kind as keyof DiscordSettings['kinds']] = value;
    }
  }
}

export class DiscordPreferences {
  private value = defaultDiscordSettings();
  private ciphertext: string | null = null;
  private writing: Promise<unknown> = Promise.resolve();
  constructor(private store: Store, private crypto: SecretStorage) {
    try {
      const saved = store.getSetting(key);
      if (!object(saved)) return;
      const next = defaultDiscordSettings();
      applyFlags(next, saved);
      if(object(saved.itemRules))for(const [id,enabled] of Object.entries(saved.itemRules)){
        if(String(Number(id))===id && validItemId(Number(id)) && typeof enabled==='boolean')next.itemRules[Number(id)]=enabled;
      }
      if (typeof saved.ciphertext === 'string' && /^[a-zA-Z0-9+/=]{4,8192}$/.test(saved.ciphertext)) {
        this.ciphertext = saved.ciphertext;
        next.hasWebhook = true;
      }
      this.value = {...next, enabled: next.enabled && next.hasWebhook};
    } catch { /* Damaged optional settings must not interrupt live analysis or startup. */ }
  }
  get digestMinutes(){return this.value.digestMinutes;}
  get settings(): DiscordSettings { return structuredClone(this.value); }
  allows(kind: keyof DiscordSettings['kinds'] | 'test',itemId?:number) {
    return (itemId===undefined || this.value.itemRules[itemId]!==false) && this.value.hasWebhook && (kind === 'test' || this.value.enabled && this.value.kinds[kind]);
  }
  pickupKind(category:'card'|'costume'|'ordinary',itemId:number,sharedSelection:boolean) {
    if(this.value.itemRules[itemId]===false)return null;
    if(this.allows('team-loot',itemId))return 'team-loot';
    if(category!=='ordinary' && this.allows(category))return category;
    return (this.value.itemRules[itemId]??(category==='ordinary' && sharedSelection)) && this.allows('selected-item')?'selected-item':null;
  }
  get enabled() { return this.value.enabled; }
  private async requireEncryption() {
    if (!await this.crypto.isAsyncEncryptionAvailable() ||
      process.platform === 'linux' && this.crypto.getSelectedStorageBackend() === 'basic_text') throw Error();
  }
  async endpoint() {
    try {
      if (!this.ciphertext) throw Error();
      await this.requireEncryption();
      return webhookUrl((await this.crypto.decryptStringAsync(Buffer.from(this.ciphertext, 'base64'))).result);
    } catch { throw new Error('Webhook güvenli depodan okunamadı. Adresi yeniden kaydedin.'); }
  }
  update(input: DiscordSettingsPatch, changed: (destinationChanged: boolean) => void): Promise<DiscordSettings> {
    const write = this.writing.then(async () => {
      if (!object(input) || Object.keys(input).some(k => !['enabled','kinds','webhook','itemRule','digestMinutes'].includes(k))) throw invalid();
      const next = this.settings;
      applyFlags(next, input);
      if('itemRule' in input){
        const rule=input.itemRule;
        if(!object(rule)||!validItemId(rule.itemId)||!(rule.enabled===null||typeof rule.enabled==='boolean'))throw invalid();
        if(rule.enabled===null)delete next.itemRules[rule.itemId];
        else next.itemRules[rule.itemId]=rule.enabled;
        if(Object.keys(next.itemRules).length>4096)throw invalid();
      }
      let encrypted = this.ciphertext;
      if ('webhook' in input) {
        if (input.webhook === null) {
          encrypted = null;
          next.enabled = false;
        } else {
          const url = webhookUrl(input.webhook);
          try {
            await this.requireEncryption();
            encrypted = (await this.crypto.encryptStringAsync(url)).toString('base64');
          } catch { throw new Error('Webhook kaydedilemedi. İşletim sisteminin güvenli deposuna erişilemiyor.'); }
        }
      }
      next.hasWebhook = !!encrypted;
      if (next.enabled && !next.hasWebhook) throw new Error('Önce bir webhook adresi kaydedin.');
      this.store.setSetting(key, {enabled: next.enabled, kinds: next.kinds, digestMinutes:next.digestMinutes, itemRules:next.itemRules, ciphertext: encrypted});
      this.ciphertext = encrypted;
      this.value = next;
      changed('webhook' in input);
      return this.settings;
    });
    this.writing = write.catch(() => {});
    return write;
  }
}
