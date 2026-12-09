import {_electron as electron} from 'playwright';
import path from 'node:path';
import {mkdir, writeFile, readFile, open, readdir, stat} from 'node:fs/promises';
import {assistanceReplay, baselinePackets, alertPackets, syntheticWav, status, cardReceived} from './assistance-fixtures.mjs';
import {wait} from './qa-wait.mjs';

// This script uses generated fixtures exclusively. Do not add real Replay files here.
const output = path.resolve('.qa', `assistance-ui-${Date.now()}`), sources = path.join(output, 'sources'), profile = path.join(output, 'profile');
await mkdir(sources, {recursive:true}); await mkdir(profile, {recursive:true});
const characters = ['QA Çağrı Şövalye', 'QA İpek Büyücü', 'QA Özgür Rahip'];
const files = characters.map((_, i) => path.join(sources, `SYNTHETIC-character-${i + 1}.rrf`));
for (let i = 0; i < files.length; i++) await writeFile(files[i], assistanceReplay({character:characters[i], player:42 + i}));
const sound = path.join(sources, 'SYNTHETIC-card.wav'); await writeFile(sound, syntheticWav());
const sentinelPath = path.join(profile, 'midgard-replay.sqlite'), sentinel = Buffer.from('Synthetic legacy archive sentinel: must never be opened as SQLite or changed.');
await writeFile(sentinelPath, sentinel); const sentinelBefore = await stat(sentinelPath);
const env = {...process.env, MIDGARD_USER_DATA:profile}; delete env.ELECTRON_RUN_AS_NODE; delete env.MIDGARD_DEV_URL;
let app; const checks = [], errors = [];
const assert = (value, message) => { if (!value) throw new Error(message); checks.push(message); };
const stateOf = page => page.evaluate(() => window.midgard.getState());
const received = page => page.evaluate(() => window.__qaNotifications);
const stubDialog = (application, paths) => application.evaluate(({dialog}, filePaths) => { dialog.showOpenDialog = async () => ({canceled:false, filePaths}); }, paths);
async function launch() {
  const value = await electron.launch({...(process.argv[2] ? {executablePath:path.resolve(process.argv[2]), args:[]} : {args:['.']}), env, timeout:30000});
  const page = await value.firstWindow(); page.on('pageerror', error => errors.push(error.message));
  await page.waitForFunction(() => !!window.midgard); await page.waitForSelector('h1');
  await page.evaluate(() => {
    window.__qaNotifications = []; window.midgard.onNotification(notification => window.__qaNotifications.push(notification));
    window.__qaAudio = {buffers:0, oscillators:0};
    window.__qaToastTimers = new Set();
    const schedule = window.setTimeout, cancel = window.clearTimeout;
    window.setTimeout = function (callback, delay, ...args) { let timer; timer = schedule.call(window, (...values) => { window.__qaToastTimers.delete(timer); callback(...values); }, delay, ...args); if (delay === 8000) window.__qaToastTimers.add(timer); return timer; };
    window.clearTimeout = function (timer) { window.__qaToastTimers.delete(timer); return cancel.call(window, timer); };
    const proto = AudioContext.prototype, buffer = proto.createBufferSource, oscillator = proto.createOscillator;
    proto.createBufferSource = function (...args) { const source = buffer.apply(this, args), start = source.start; source.start = function (...args) { window.__qaAudio.buffers++; return start.apply(this, args); }; return source; };
    proto.createOscillator = function (...args) { const source = oscillator.apply(this, args), start = source.start; source.start = function (...args) { window.__qaAudio.oscillators++; return start.apply(this, args); }; return source; };
  });
  return {app:value, page};
}
async function settled(page, count = 3) {
  await wait(page, async count => { const state = await window.midgard.getState(); return state.live.streams.length === count && !state.live.activeWorkers && !state.live.queuedCount && state.live.streams.every(stream => stream.summary && stream.readPosition === stream.fileSize && stream.status === 'settled'); }, count, {timeout:30000});
}
async function checkNoArchive(page, label) {
  const state = await stateOf(page);
  assert(state.records.length === 0 && state.jobs.length === 0 && state.folderFiles.length === 0, `${label}: no archive records, analysis jobs or historical folder entries`);
  assert(state.assistance.liveOnly && state.settings.databasePath === 'Kayıt tutulmuyor', `${label}: live-only state is explicit`);
}
async function checkPreferences() {
  const prefs = JSON.parse(await readFile(path.join(profile, 'live-preferences.json'), 'utf8'));
  const allowed = ['version', 'alerts', 'sources', 'manualBindings', 'soundPaths', 'gameLevelSound'];
  assert(Object.keys(prefs).every(key => allowed.includes(key)), 'Saved preferences contain only allowlisted preference keys');
  assert(Object.keys(prefs.alerts).sort().join() === ['enabled', 'weightThreshold', 'selectedCardIds', 'cityMaps', 'volume', 'muted'].sort().join(), 'Saved alert preferences contain no telemetry or activity');
  assert(prefs.sources.length === 3 && prefs.sources.every(file => files.includes(file)), 'Only the three synthetic source paths are remembered');
  assert(prefs.soundPaths.card === sound, 'Custom audio is remembered by path without copying audio bytes');
  const serialized = JSON.stringify(prefs);
  assert(!/data:audio|packet-|player-death|exp-gain|baseExpGained|lastBaseExpGain|eventCount|notifications|events|timeline|history/.test(serialized), 'No audio payload, event, EXP statistic or notification history is persisted');
  const names = await readdir(profile);
  assert(names.filter(name => /\.(sqlite|db)(-|$)|journal|wal$|shm$/i.test(name)).join() === 'midgard-replay.sqlite', 'No new SQLite database, journal, WAL or shared memory file is created');
  const after = await stat(sentinelPath);
  assert((await readFile(sentinelPath)).equals(sentinel) && after.mtimeMs === sentinelBefore.mtimeMs, 'Legacy SQLite sentinel remains byte-for-byte and timestamp unchanged');
}
async function growFixture(file, value) {
  const handle = await open(file, 'r+');
  try { await handle.write(value.subarray(352), 0, value.length - 352, 352); await handle.write(value.subarray(0, 352), 0, 352, 0); await handle.sync(); }
  finally { await handle.close(); }
}
try {
  let launched = await launch(); app = launched.app; let page = launched.page;
  assert((await page.locator('h1').innerText()).replace(/\s+/g, ' ').trim() === 'MIDGARD LIVE', 'Live assistant is the initial screen');
  let state = await stateOf(page);
  assert(state.assistance.preferences.weightThreshold === 65 && state.assistance.preferences.selectedCardIds.includes(4317) && state.assistance.preferences.cityMaps.includes('prontera'), 'Fresh profile defaults include 65% weight, Mobster Card and town maps');
  await stubDialog(app, files); await page.getByRole('button', {name:'Dosya seç', exact:true}).first().click(); await settled(page);
  await checkNoArchive(page, 'After settled snapshots');
  state = await stateOf(page);
  assert(new Set(state.live.streams.map(stream => stream.id)).size === 3 && state.live.streams.every(stream => stream.compatibility === 'skadi-unverified'), 'Three independent streams retain unverified Skadi status');
  assert((await received(page)).length === 0, 'First full recording snapshots are silent baselines');
  assert((await page.locator('[data-stream-id]').count()) === 3 && characters.every(name => state.live.streams.some(stream => stream.character.name === name)), 'Three Turkish character names render without corruption');
  assert(state.live.bufferedBytes <= state.live.limits.memoryBudgetBytes, 'Concurrent stream buffers respect the runtime memory budget');
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'Live view has no horizontal overflow at the native window size');
  await page.screenshot({path:path.join(output, 'live-baseline.png'), fullPage:true});
  await app.evaluate(({BaseWindow}) => BaseWindow.getAllWindows()[0].setSize(1280, 900));
  await page.waitForTimeout(200);
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'Live view has no horizontal overflow at 1280 pixels');
  await page.screenshot({path:path.join(output, 'live-baseline-1280.png'), fullPage:true});
  await page.getByRole('button', {name:'Bildirim ayarları', exact:true}).click();
  await stubDialog(app, [sound]); await page.locator('.assistant-alert-row.card').getByRole('button', {name:'Ses seç', exact:true}).click();
  await page.waitForFunction(() => document.body.innerText.includes('SYNTHETIC-card.wav'));
  await page.getByRole('button', {name:'Seçili kart bildirimi sesini dene', exact:true}).click();
  await wait(page, () => window.__qaAudio.buffers === 1);
  assert((await received(page)).some(notification => notification.streamId === 'sound-test' && notification.type === 'card'), 'Custom card audio test emits a clearly marked synthetic notification');
  assert((await page.evaluate(() => window.__qaAudio)).buffers === 1, 'Selected WAV decodes and starts Web Audio buffer playback');
  const beforeMute = await page.evaluate(() => window.__qaAudio.buffers);
  await page.getByRole('button', {name:'Sessiz moda geç', exact:true}).click();
  await page.getByRole('button', {name:'Seçili kart bildirimi sesini dene', exact:true}).click(); await page.waitForTimeout(300);
  assert(await page.evaluate(before => window.__qaAudio.buffers === before, beforeMute), 'Muted notifications keep visual delivery without starting audio');
  await page.getByRole('button', {name:'Sesi etkinleştir', exact:true}).click();
  await wait(page, async () => !(await window.midgard.getState()).assistance.preferences.muted);
  await page.screenshot({path:path.join(output, 'notification-settings.png'), fullPage:true});
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'Notification settings have no horizontal overflow at 1280 pixels');
  await app.evaluate(({BaseWindow}) => BaseWindow.getAllWindows()[0].setSize(1480, 980));
  await page.waitForTimeout(200);
  await page.screenshot({path:path.join(output, 'notification-settings-1480.png'), fullPage:true});
  await page.getByRole('button', {name:/^Canlı takip/}).click();
  await page.evaluate(() => { window.__qaNotifications = []; });
  const changedPackets = [...baselinePackets(), ...alertPackets(42)];
  await growFixture(files[0], assistanceReplay({character:characters[0], packets:changedPackets}));
  await wait(page, () => window.__qaNotifications.length >= 5); await settled(page);
  const alerts = await received(page), firstId = (await stateOf(page)).live.streams.find(stream => stream.sourcePath === files[0]).id;
  assert(alerts.length === 5 && new Set(alerts.map(notification => notification.type)).size === 5, 'Appended own death, 65% weight, selected card, town return and level-up each notify once');
  assert(alerts.every(notification => notification.streamId === firstId && notification.character === characters[0]), 'Alerts stay isolated to the changed character');
  assert(alerts.find(notification => notification.type === 'card').message.includes('Kaynağı doğrulanmadı'), 'Card receipt does not claim a confirmed ground drop');
  state = await stateOf(page); const telemetry = state.live.streams.find(stream => stream.id === firstId).summary.liveTelemetry;
  assert(telemetry.lastBaseExpGain === 321 && telemetry.lastJobExpGain === 123 && telemetry.baseExpGained === 321 && telemetry.jobExpGained === 123, 'Explicit personal Base/Job EXP gains are available in live telemetry');
  await page.waitForTimeout(3200);
  assert((await received(page)).length === 5, 'Repeated polling and settled analysis do not repeat alerts');
  await checkNoArchive(page, 'After new live events'); await checkPreferences();
  await page.screenshot({path:path.join(output, 'live-alerts.png'), fullPage:true});
  // A second growth from another owner proves per-stream weight/card state isolation.
  await growFixture(files[1], assistanceReplay({character:characters[1], player:43, packets:[...baselinePackets(), status(24, 66000), cardReceived(4317, 2)]}));
  await wait(page, () => window.__qaNotifications.length >= 7); await settled(page);
  assert((await received(page)).slice(5).every(notification => notification.character === characters[1]), 'Another character can independently cross weight and receive the selected card');
  await page.evaluate(async () => { await window.midgard.setAlertPreferences({muted:true}); for (let i = 0; i < 30; i++) await window.midgard.testAlert('card'); });
  await page.waitForTimeout(100);
  assert(await page.evaluate(() => document.querySelectorAll('.assistant-flash').length === 4 && window.__qaToastTimers.size === 4), 'Notification bursts retain at most four visible alerts and four expiry timers');
  await page.getByRole('button', {name:'Uyarıyı kapat', exact:true}).first().click();
  assert(await page.evaluate(() => document.querySelectorAll('.assistant-flash').length === 3 && window.__qaToastTimers.size === 3), 'Manual dismissal clears the matching alert expiry timer');
  await page.waitForTimeout(8200);
  assert(await page.evaluate(() => document.querySelectorAll('.assistant-flash').length === 0 && window.__qaToastTimers.size === 0), 'Expired notification bursts leave no orphan alert timer or visible history');
  await page.evaluate(() => window.midgard.setAlertPreferences({muted:false}));
  await app.close(); app = null;
  launched = await launch(); app = launched.app; page = launched.page; await settled(page);
  await page.waitForTimeout(1500); await checkNoArchive(page, 'After restart');
  assert((await received(page)).length === 0, 'Restart restores preferences and silently baselines existing recordings');
  assert((await page.locator('[data-stream-id]').count()) === 3, 'All three selected sources are restored without an archive');
  await checkPreferences();
  assert(!errors.length, 'No renderer errors occur');
  const report = {passed:checks.length, checks, errors, fixture:'Generated protocol packets only; no real Skadi replay or game session copied.', limits:'Web Audio start calls verified. Physical speaker output and live Skadi packet compatibility are not established.'};
  await writeFile(path.join(output, 'assistance-ui-report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify({output, ...report}, null, 2));
} catch (error) {
  await writeFile(path.join(output, 'assistance-ui-failure.json'), JSON.stringify({checks, errors, failure:String(error)}, null, 2));
  throw error;
} finally { await app?.close(); }
