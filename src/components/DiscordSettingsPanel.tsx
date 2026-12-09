import {useEffect, useState} from 'react';
import {discordDigestIntervals, type DiscordSettings, type DiscordSettingsPatch, type DiscordKind} from '../shared/discord';
import {translate} from '../i18n/catalog';

const labels: Record<DiscordKind,string> = {
  death: 'Karakter ölümü', disconnect: 'Sunucu bağlantısı kesildi', card: 'Kart kazanımı',
  'team-loot':'Tüm ekip ganimeti', costume: 'Kostüm kazanımı', 'selected-item': 'Seçili çanta eşyaları',
  'base-level': 'Base seviye artışı', 'job-level': 'Job seviye artışı', map: 'Harita değişimi',
};
const eventGroups = [
  {title:'Anlık bildirimler', kinds:['death','disconnect','base-level','job-level']},
  {title:'Ekip özetine ekle', kinds:['team-loot','card','costume','selected-item','map']},
] as const;

export default function DiscordSettingsPanel({items}:{items?:ReadonlyMap<number,string>}={}) {
  const [settings, setSettings] = useState<DiscordSettings | null>(null);
  const [url, setUrl] = useState('');
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    let mounted = true;
    window.midgard?.getDiscordSettings().then(next => {if (mounted) setSettings(next);})
      .catch(() => {if (mounted) setError('Discord ayarları okunamadı.');});
    return () => { mounted = false; };
  }, []);
  async function save(patch: DiscordSettingsPatch) {
    if (!window.midgard || saving) return;
    setSaving(true); setFeedback(''); setError('');
    try {
      setSettings(await window.midgard.setDiscordSettings(patch));
      if ('webhook' in patch) setUrl('');
      setFeedback('Discord ayarları kaydedildi.');
    } catch (e) { setError(displayError(e)); }
    finally { setSaving(false); }
  }
  async function test() {
    if (!window.midgard || testing) return;
    setTesting(true); setFeedback(''); setError('');
    try { await window.midgard.testDiscordNotification(); setFeedback('Test bildirimi Discord’a ulaştı.'); }
    catch (e) { setError(displayError(e)); }
    finally { setTesting(false); }
  }
  return <details className="discord-settings notice-list">
    <summary><strong>Discord Entegrasyonu</strong><span>{settings?.enabled ? 'Etkin' : 'Kapalı'}</span></summary>
    <div className="discord-options">
      <p>Seçtiğiniz olaylar karakter adıyla Discord kanalınıza gönderilir. Replay dosyanız bilgisayarınızda kalır.</p>
      <form onSubmit={event => {event.preventDefault(); void save({webhook: url});}}>
        <label>Discord Webhook URL’si<input type="password" autoComplete="off" spellCheck={false}
          maxLength={512} disabled={saving || !settings} placeholder={settings?.hasWebhook ? 'Kayıtlı adresi değiştirmek için yapıştırın' : 'Webhook adresini yapıştırın'}
          value={url} onChange={event => setUrl(event.target.value)}/></label>
        <button className="button secondary" disabled={!url.trim() || saving || !settings}>Adresi kaydet</button>
        {settings?.hasWebhook && <button type="button" className="button secondary" disabled={saving}
          onClick={() => void save({webhook: null})}>Adresi kaldır</button>}
      </form>
      <label><input type="checkbox" checked={settings?.enabled ?? false} disabled={saving || !settings?.hasWebhook}
        onChange={e => void save({enabled:e.target.checked})}/>Discord bildirimlerini etkinleştir</label>
      {eventGroups.map(group=><fieldset key={group.title} disabled={saving || !settings}><legend>{translate(group.title)}</legend>
        {group.kinds.map(kind => <label key={kind}><input type="checkbox" checked={settings?.kinds[kind] ?? false}
          onChange={e => void save({kinds:{[kind]:e.target.checked}})}/>{translate(labels[kind])}</label>)}
      </fieldset>)}
      <label>Ekip özeti aralığı<select aria-label="Ekip özeti aralığı" disabled={saving || !settings} value={settings?.digestMinutes??3}
        onChange={e=>{const minutes=discordDigestIntervals.find(n=>n===Number(e.target.value));if(minutes)void save({digestMinutes:minutes});}}>
        {discordDigestIntervals.map(n=><option key={n} value={n}>{`${n} dakika`}</option>)}</select></label>
      <p>Ölüm, bağlantı kesilmesi ve seviye artışı anında bildirilir. Ganimet ve harita geçişleri tek bir ekip özetinde toplanır. Boş dönemlerde mesaj gönderilmez.</p>
      <p>Tüm ekip ganimeti açıkken Discord seçimini kapattığın eşyalar hariç her doğrulanmış alım özete girer. Değerler Finans’taki güncel ortak fiyatlarla hesaplanır.</p>
      <p>Discord seçimini çantadaki eşya adına tıklayarak değiştirebilirsin. Özel seçim yapmadığın eşyalarda genel bildirim kuralları geçerlidir.</p>
      {Object.entries(settings?.itemRules??{}).length>0&&<details><summary>Özel Discord seçimleri</summary><ul>{Object.entries(settings!.itemRules).map(([id,enabled])=><li key={id}>{items?.get(Number(id))??'#'+id} · {enabled?'Açık':'Kapalı'} <button type="button" disabled={saving} onClick={()=>void save({itemRule:{itemId:Number(id),enabled:null}})}>Genel kurala dön</button></li>)}</ul></details>}
      <p>Bağlantı kesintisi için Replay’de sunucunun oturumu sonlandırdığına dair bir kayıt gerekir.</p>
      <button className="button secondary" type="button" disabled={testing || saving || !settings?.hasWebhook || !!url.trim()}
        onClick={() => void test()}>{testing ? 'Gönderiliyor…' : 'Test Bildirimi Gönder'}</button>
      {feedback && <span role="status">{feedback}</span>}{error && <span role="alert">{error}</span>}
    </div>
  </details>;
}

function displayError(e: unknown) {
  return e instanceof Error ? e.message.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '') : 'Discord işlemi tamamlanamadı.';
}
