import {useEffect, useState} from 'react';
import {discordKinds, type DiscordSettings, type DiscordSettingsPatch, type DiscordKind} from '../shared/discord';
import {translate} from '../i18n/catalog';

const labels: Record<DiscordKind,string> = {
  death: 'Karakter ölümü', disconnect: 'Sunucu bağlantısı kesildi', card: 'Kart kazanımı',
  costume: 'Kostüm kazanımı', 'selected-item': 'Seçili diğer eşyalar',
  'base-level': 'Base seviye artışı', 'job-level': 'Job seviye artışı', map: 'Harita değişimi',
};

export default function DiscordSettingsPanel() {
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
      <fieldset disabled={saving || !settings}><legend>Discord’a gönderilecek olaylar</legend>
        {discordKinds.map(kind => <label key={kind}><input type="checkbox" checked={settings?.kinds[kind] ?? false}
          onChange={e => void save({kinds:{[kind]:e.target.checked}})}/>{translate(labels[kind])}</label>)}
      </fieldset>
      <p>Kart, kostüm ve seçili eşya bildirimleri çantaya giriş doğrulandığında gönderilir. Seçili eşyaları genel bildirim kurallarından yönetebilirsiniz.</p>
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
