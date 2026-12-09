import { _electron as electron } from 'playwright';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { mkdir, writeFile, readFile, open, rename } from 'node:fs/promises';
import { assistanceReplay, baselinePackets, status, mobDeath } from './kill-count-fixtures.mjs';
import { bagBaseline, cardReceived } from './auto-farm-fixtures.mjs';
import { expReceived, syntheticWav } from './assistance-fixtures.mjs';
import { wait } from './qa-wait.mjs';

// HitMonster #30001 is a generated test label, not a claimed Skadi ID mapping.
const output = path.resolve('.qa', `target-hunt-ui-${Date.now()}`), sources = path.join(output, 'sources'), profile = path.join(output, 'profile');
await mkdir(sources, { recursive: true }); await mkdir(profile, { recursive: true });
const names = ['QA Av Çağrı', 'QA Av İpek', 'QA Av Özgür'], players = [42, 43, 44], hitMonster = 30001;
const files = names.map((_, index) => path.join(sources, `SYNTHETIC-target-hunt-${index + 1}.rrf`));
const timed = (time, packets) => packets.map(data => ({ time, data }));
const baseline = () => baselinePackets().filter(packet => packet.readUInt16LE(0) !== 0x00b0 || ![1, 2, 22, 23].includes(packet.readUInt16LE(2)));
const entries = players.map(player => [
  ...timed(0, [...baseline(), ...bagBaseline()]),
  ...timed(10000, mobDeath(1000, 1313, 'Mobster', player)),
  ...timed(250000, mobDeath(1001, 1313, 'Mobster', player)),
  ...timed(310000, mobDeath(2000, hitMonster, 'HitMonster', player)),
  ...timed(610000, mobDeath(1002, 1313, 'Mobster', player)),
  ...timed(670000, [status(5, 10000)]),
]);
function fixture(index) {
  const ordered = [...entries[index]].sort((left, right) => left.time - right.time);
  const bytes = assistanceReplay({ character: names[index], player: players[index], jobClassId: 8, baseLevel: 30, jobLevel: 10, packets: ordered.map(entry => entry.data) });
  let cursor = 352;
  for (const entry of ordered) { bytes.writeInt32LE(entry.time, cursor + 4); cursor += 10 + entry.data.length; }
  return bytes;
}
for (let index = 0; index < files.length; index++) await writeFile(files[index], fixture(index));
const monsterSound = path.join(sources, 'SYNTHETIC-target-monster.wav'), cardSound = path.join(sources, 'SYNTHETIC-preserved-card.wav');
await writeFile(monsterSound, syntheticWav()); await writeFile(cardSound, syntheticWav());
await writeFile(path.join(profile, 'live-preferences.json'), JSON.stringify({ version: 1, sources: [], manualBindings: [], soundPaths: { monster: monsterSound, card: cardSound }, alerts: { enabled: { death: true, weight: true, card: true, city: true, level: true, monster: true }, selectedCardIds: [4317], selectedMonsterIds: [1313], cityMaps: ['prontera'], weightThreshold: 67, volume: 43, muted: true } }));
const env = { ...process.env, MIDGARD_USER_DATA: profile }; delete env.ELECTRON_RUN_AS_NODE; delete env.MIDGARD_DEV_URL;
const checks = [], errors = [], screenshots = []; let app, page;
const assert = (value, message) => { if (!value) throw new Error(message); checks.push(message); };
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const stateOf = () => page.evaluate(() => window.midgard.getState());
const huntOf = state => state.expansion.targetHunt;
const targetOf = (state, id) => huntOf(state).targets.find(target => target.monsterId === id);
const panel = () => page.locator('.kill-count-panel');
const row = id => panel().locator(`[data-hunt-monster="${id}"]`);
async function pinTarget(id) { await panel().getByRole('combobox', {name:'Sabit hedef seç',exact:true}).selectOption(String(id)); }
async function launch() {
  app = await electron.launch({ ...(process.argv[2] ? { executablePath: path.resolve(process.argv[2]), args: [] } : { args: ['.'] }), env, timeout: 30000 });
  page = await app.firstWindow(); page.setDefaultTimeout(12000); page.on('pageerror', error => errors.push(error.message));
  await page.waitForFunction(() => !!window.midgard); await page.waitForSelector('.assistant-shell');
  await page.evaluate(() => { window.__huntNotices = []; window.midgard.onNotification(value => window.__huntNotices.push(value)); window.midgard.onExpansionNotification(value => window.__huntNotices.push(value)); });
}
async function go(name) { await page.getByRole('navigation', { name: 'Ana gezinme' }).getByRole('button', { name: name === 'Canlı takip' ? /^Canlı takip/ : name, exact: name !== 'Canlı takip' }).click(); }
async function waitTarget(id, values) {
  await wait(page, async ({ id, values }) => { const target = (await window.midgard.getState()).expansion.targetHunt?.targets.find(target => target.monsterId === id); return !!target && Object.entries(values).every(([key, value]) => target[key] === value); }, { id, values });
}
async function waitParsed(index, bytes) {
  await wait(page, async ({ file, hash, size, packets }) => { const stream = (await window.midgard.getState()).live.streams.find(stream => stream.sourcePath.toLowerCase() === file); return stream?.contentHash === hash && stream.fileSize === size && stream.readPosition === size && stream.packetCount === packets; }, { file: files[index].toLowerCase(), hash: sha(bytes), size: bytes.length, packets: entries[index].length });
}
async function append(index, additions, destination = files[index], ingest = true) {
  entries[index].push(...additions); const bytes = fixture(index), handle = await open(destination, 'r+');
  try { await handle.write(bytes.subarray(352), 0, bytes.length - 352, 352); await handle.write(bytes.subarray(0, 352), 0, 352, 0); await handle.sync(); } finally { await handle.close(); }
  if (ingest && destination === files[index]) await waitParsed(index, bytes);
}
async function settle() {
  await wait(page, async () => { const state = await window.midgard.getState(); return state.live.streams.length === 3 && !state.live.activeWorkers && !state.live.queuedCount && state.live.streams.every(stream => stream.summary && stream.status === 'settled'); });
}
async function screenshot(name) { const file = `${name}.png`; await page.screenshot({ path: path.join(output, file), fullPage: true }); screenshots.push(file); }
async function noExperienceUi(label) {
  assert(await page.locator('.character-exp, .kill-exp-config, [data-kill-exp-summary], [data-exp-hour]').count() === 0 && !/\b(?:EXP|XP)\b/iu.test(await page.locator('body').innerText()), `${label}: no raw or estimated XP panel, editor, penalty or text is visible`);
  assert(await page.getByRole('switch', { name: 'Seviye atlayınca', exact: true }).count() === 0 && await page.getByRole('button', { name: 'Seviye atlayınca sesini dene', exact: true }).count() === 0, `${label}: level/XP alert controls are absent`);
}
function preservedRows() {
  const db = new DatabaseSync(path.join(profile, 'midgard-live.sqlite'), { readOnly: true });
  try { return { rates: db.prepare('SELECT * FROM kill_experience_rates ORDER BY character_key,monster_id').all(), penalties: db.prepare('SELECT * FROM kill_experience_penalties ORDER BY character_key').all(), tracks: db.prepare("SELECT * FROM expansion_settings WHERE key='job-tracks'").all() }; } finally { db.close(); }
}
try {
  await launch();
  assert((await page.getByRole('navigation', { name: 'Ana gezinme' }).getByRole('button').allTextContents()).length === 4, 'The existing four-page navigation remains intact');
  await go('Kill Count'); await noExperienceUi('Kill Count before sources');
  await panel().getByText('Hedefleri düzenle', { exact: true }).click();
  await panel().getByLabel('Bildirim yaratık kimliği', { exact: true }).fill(String(hitMonster));
  await panel().getByRole('button', { name: 'Yaratık ekle', exact: true }).click();
  await wait(page, async id => (await window.midgard.getState()).assistance.preferences.selectedMonsterIds.includes(id), hitMonster);
  await waitTarget(hitMonster, { deathCount: 0, lastIntervalMs: null, averageIntervalMs: null, sinceLastDeathMs: null });
  await pinTarget(hitMonster);
  assert(await row(hitMonster).locator('[data-hunt-metric="average-interval"]').innerText() === '—', 'A selected target with no observations shows an unknown average instead of zero');
  await go('Canlı takip');
  await app.evaluate(({ dialog }, filePaths) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths }); }, files);
  await page.getByRole('button', { name: 'Dosya seç', exact: true }).first().click();
  for (let index = 0; index < files.length; index++) await waitParsed(index, fixture(index));
  await settle(); await waitTarget(1313, { deathCount: 3, completedIntervals: 2, lastIntervalMs: 360000, averageIntervalMs: 300000, sinceLastDeathMs: 60000 });
  await waitTarget(hitMonster, { deathCount: 1, completedIntervals: 0, lastIntervalMs: null, averageIntervalMs: null });
  let state = await stateOf(); const key = state.live.streams.find(stream => stream.sourcePath === files[0]).character.key;
  assert(Object.keys(state.expansion.experience).length === 0 && !Object.prototype.hasOwnProperty.call(state.expansion, 'killExperience'), 'Application state omits estimated XP and exposes no active raw XP tracker');
  assert(huntOf(state).session.sources.length === 3 && targetOf(state, 1313).rawObservations === 9 && targetOf(state, 1313).duplicateCandidates === 6, 'Three Replay histories share three Mobster death candidates rather than multiplying them to nine');
  assert(targetOf(state, hitMonster).rawObservations === 3 && targetOf(state, hitMonster).duplicateCandidates === 2, 'Three copies of the first HitMonster observation remain one estimated death');
  assert(huntOf(state).session.matchingWindowMs === 1500 && huntOf(state).session.coverage.availableSources === 3, 'Automatic target timing reports its three-source coverage and approximate matching window');
  await noExperienceUi('Live tracking'); assert(await page.locator('[data-target-hunt]').count() > 0, 'Live tracking exposes automatic global target timing');
  await go('Kill Count');
  await pinTarget(1313);
  assert((await row(1313).locator('[data-hunt-metric="last-interval"]').innerText()).includes('6 dk') && (await row(1313).locator('[data-hunt-metric="average-interval"]').innerText()).includes('5 dk') && (await row(1313).locator('[data-hunt-metric="since-last"]').innerText()).includes('1 dk'), 'Mobster deaths at 10/250/610 seconds and edge 670 display last 6 min, average 5 min and since-last 1 min');
  await pinTarget(hitMonster);
  assert(await row(hitMonster).locator('[data-hunt-metric="last-interval"]').innerText() === '—' && await row(hitMonster).locator('[data-hunt-metric="average-interval"]').innerText() === '—', 'One HitMonster observation cannot manufacture an inter-death interval or average');
  assert((await panel().getByRole('combobox',{name:'Sabit hedef seç',exact:true}).locator('option:checked').innerText()).includes('HitMonster'), 'The custom synthetic target label comes from an observed generated entity, not a fabricated server mapping');
  assert(await panel().getByRole('button', { name: /başlat|Party olarak/i }).count() === 0 && await panel().getByRole('checkbox', { name: /^Party karakteri:/ }).count() === 0, 'Target timing starts automatically without a manual session or party source builder');
  await pinTarget(1313);
  await panel().getByRole('combobox', { name: 'Kill Count karakteri', exact: true }).selectOption(key);
  assert(await row(1313).locator('[data-hunt-metric="deaths"]').innerText() === '3', 'Changing the character filter does not filter the global target pool');
  await page.waitForTimeout(2100); assert(targetOf(await stateOf(), 1313).deathCount === 3 && targetOf(await stateOf(), 1313).sinceLastDeathMs === 60000, 'Unchanged snapshots neither repeat observations nor invent wall-clock Replay progress');
  const legacyConfig = { enabled: { 'base-level': true, 'job-level': true, 'base-90': true, 'job-90': true, 'valuable-item': false, 'item-value': false, 'hourly-goal': false, 'exp-idle': true }, allowEstimated: true, itemValueThreshold: 100000, hourlyGoal: 1000000, expIdleMinutes: 1, cooldownSeconds: 1, legacy: { enabled: { level: true } } };
  await page.evaluate(({ key, config }) => window.midgard.setCharacterAlerts(key, config), { key, config: legacyConfig });
  await append(0, timed(700000, [status(11, 41), status(55, 21), expReceived(100, 'base', 42), expReceived(50, 'job', 42), status(1, 4800), status(22, 5000), status(2, 950), status(23, 1000)]));
  assert(!await page.evaluate(() => window.__huntNotices.some(value => ['level', 'base-level', 'job-level', 'base-90', 'job-90', 'exp-idle'].includes(value.type))), 'New raw EXP and level packets produce no XP or level notifications even with old enabled preferences');
  const streamId = state.live.streams.find(stream => stream.sourcePath === files[0]).id;
  for (const method of ['setKillExperienceRate', 'setKillExperiencePenalty', 'controlKillExperience', 'calibrateExp', 'setExpJobTrack']) {
    assert(await page.evaluate(async ({ method, key, streamId }) => { const fn = window.midgard[method]; if (typeof fn !== 'function') return true; const args = method === 'setKillExperienceRate' ? [{ characterKey: key, monsterId: 1313, baseExp: 100, jobExp: 50 }] : method === 'setKillExperiencePenalty' ? [{ characterKey: key, percent: 5 }] : method === 'controlKillExperience' ? [{ characterKey: key, streamId, recordingId: 'synthetic-retired', action: 'start' }] : method === 'calibrateExp' ? [{ streamId, kind: 'base', percent: 50 }] : [streamId, 'second']; try { await fn(...args); return false; } catch { return true; } }, { method, key, streamId }), `Retired ${method} IPC is absent or rejects new edits`);
  }
  const xpDb = new DatabaseSync(state.expansion.databasePath, { readOnly: true });
  try { assert(Number(xpDb.prepare('SELECT COUNT(*) n FROM character_exp_events').get().n) === 0 && Number(xpDb.prepare('SELECT COUNT(*) n FROM character_exp_snapshots').get().n) === 0 && Number(xpDb.prepare('SELECT COUNT(*) n FROM kill_experience_rates').get().n) === 0 && Number(xpDb.prepare('SELECT COUNT(*) n FROM kill_experience_penalties').get().n) === 0, 'Raw EXP packets and rejected legacy IPC operations create no new XP observations, rates or penalties'); } finally { xpDb.close(); }
  await append(0, timed(720000, [cardReceived(501, 2), status(5, 10000)]));
  await wait(page, async () => (await window.midgard.getState()).expansion.autoFarm.items.find(item => item.itemId === 501)?.quantity === 2);
  await go('Finans'); await noExperienceUi('Finance');
  await page.getByRole('textbox',{name:'Eşya adı veya ID ara',exact:true}).fill('501'); await page.locator('tr[data-farm-item-id="501"] .finance-item-link').click();
  const priceField = page.locator('.finance-detail input[data-price-item-id="501"]'); await priceField.fill('777'); await priceField.press('Enter');
  await wait(page, async () => (await window.midgard.getState()).expansion.autoFarm.prices.some(price => price.itemId === 501 && price.unitPrice === 777));
  assert((await stateOf()).expansion.autoFarm.totals.knownValue === 1554, 'Existing automatic Finance still values two generated bag receipts at the saved shared price');
  await go('Bildirim ayarları'); await noExperienceUi('Notification settings');
  assert(await page.getByRole('button', { name: 'Seçili yaratık ölümü sesini dene', exact: true }).count() === 1 && await page.getByRole('button', { name: 'Karakter öldüğünde sesini dene', exact: true }).count() === 1, 'Monster and character-death sound controls remain accessible');
  const selectedSound = await page.evaluate(() => window.midgard.getAlertSound('monster'));
  assert(sha(Buffer.from(selectedSound.dataUrl.split(',')[1], 'base64')) === sha(await readFile(monsterSound)), 'The saved generated monster WAV remains the actual loaded sound');
  await append(0, timed(1000000, mobDeath(3000, 1313, 'Mobster', 42)));
  await append(1, timed(800000, mobDeath(3001, 1313, 'Mobster', 43)));
  await append(2, timed(900000, mobDeath(3002, 1313, 'Mobster', 44)));
  await waitTarget(1313, { deathCount: 6, completedIntervals: 5, lastIntervalMs: 100000, averageIntervalMs: 198000 });
  assert(/12:16:40/.test(targetOf(await stateOf(), 1313).lastDeathAt), 'Out-of-order source arrival recomputes chronological gaps and retains the latest actual Replay death time');
  await append(2, timed(1100000, mobDeath(4000, hitMonster, 'HitMonster', 44)));
  await waitTarget(hitMonster, { deathCount: 2, completedIntervals: 1, lastIntervalMs: 790000, averageIntervalMs: 790000 });
  assert(targetOf(await stateOf(), 1313).deathCount === 6, 'A second target has its own death intervals and does not change Mobster counts');
  await go('Kill Count');
  const viewport = await page.context().newCDPSession(page);
  try {
    for (const theme of ['light', 'dark']) {
      await page.getByRole('button', { name: theme === 'dark' ? 'Siyah tema' : 'Açık tema', exact: true }).click();
      for (const width of [1480, 1100]) {
        await viewport.send('Emulation.clearDeviceMetricsOverride'); await app.evaluate(({ BaseWindow }, width) => BaseWindow.getAllWindows()[0].setSize(width, 980), width);
        await page.waitForFunction(width => innerWidth >= width - 40 && innerWidth <= width, width);
        assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${theme}: global hunt timing fits native ${width}px without overflow`); await screenshot(`hunt-${theme}-${width}`);
      }
      await viewport.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: false }); await page.waitForFunction(() => innerWidth === 390);
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${theme}: hunt timing fits the simulated 390px viewport`); await screenshot(`hunt-${theme}-390-simulated`); await viewport.send('Emulation.clearDeviceMetricsOverride');
    }
  } finally { await viewport.send('Emulation.clearDeviceMetricsOverride'); await viewport.detach(); }
  const beforeGap = targetOf(await stateOf(), 1313), absent = `${files[2]}.temporarily-missing`; await rename(files[2], absent);
  await wait(page, async () => (await window.midgard.getState()).expansion.targetHunt.session.coverage.partial);
  assert(targetOf(await stateOf(), 1313).continuityBroken && targetOf(await stateOf(), 1313).sinceLastDeathMs === null && targetOf(await stateOf(), 1313).lastIntervalMs === null, 'Losing a source immediately makes current last-interval and since-last unknown instead of implying complete continuity');
  await append(0, timed(1200000, mobDeath(5000, 1313, 'Mobster', 42)));
  await waitTarget(1313, { deathCount: 7, lastIntervalMs: null, completedIntervals: beforeGap.completedIntervals });
  assert(targetOf(await stateOf(), 1313).averageIntervalMs === beforeGap.averageIntervalMs, 'The first death after a coverage gap creates no cross-gap interval and retains earlier valid averages');
  await rename(absent, files[2]); await waitParsed(2, fixture(2)); await settle();
  await wait(page, async () => !(await window.midgard.getState()).expansion.targetHunt.session.coverage.partial);
  const beforeRestart = huntOf(await stateOf()), databasePath = (await stateOf()).expansion.databasePath;
  await app.close(); app = null;
  const legacyDb = new DatabaseSync(databasePath);
  legacyDb.prepare('INSERT INTO kill_experience_rates VALUES(?,?,?,?,?) ON CONFLICT(character_key,monster_id) DO UPDATE SET base_exp=excluded.base_exp,job_exp=excluded.job_exp,updated_at=excluded.updated_at').run(key, 1313, 100, 50, '2026-11-01T00:00:00.000Z');
  legacyDb.prepare('INSERT INTO kill_experience_penalties VALUES(?,?,?) ON CONFLICT(character_key) DO UPDATE SET percent=excluded.percent,updated_at=excluded.updated_at').run(key, 5, '2026-11-01T00:00:00.000Z');
  legacyDb.prepare('INSERT INTO expansion_settings VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json').run('job-tracks', JSON.stringify({ [key]: 'second' })); legacyDb.close();
  const oldRows = JSON.stringify(preservedRows());
  await launch(); for (let index = 0; index < files.length; index++) await waitParsed(index, fixture(index)); await settle();
  assert(targetOf(await stateOf(), 1313).deathCount === 7 && targetOf(await stateOf(), hitMonster).deathCount === 2, 'Restart preserves hunt observations without replaying file history');
  assert(targetOf(await stateOf(), 1313).completedIntervals === beforeRestart.targets.find(target => target.monsterId === 1313).completedIntervals && targetOf(await stateOf(), 1313).continuityBroken && targetOf(await stateOf(), 1313).sinceLastDeathMs === null && targetOf(await stateOf(), 1313).lastIntervalMs === null, 'Restart preserves completed historical intervals while immediately hiding current last-interval and since-last until continuity returns');
  await append(0, timed(1300000, mobDeath(6000, 1313, 'Mobster', 42)));
  await waitTarget(1313, { deathCount: 8, lastIntervalMs: null, completedIntervals: beforeRestart.targets.find(target => target.monsterId === 1313).completedIntervals });
  assert(targetOf(await stateOf(), 1313).averageIntervalMs === beforeRestart.targets.find(target => target.monsterId === 1313).averageIntervalMs, 'The first fresh death after restart never bridges the application gap or changes earlier valid averages');
  assert(JSON.stringify(preservedRows()) === oldRows, 'Hidden legacy XP rates, penalty preferences and job-track settings remain byte-equivalent as stored rows');
  for (const name of ['Canlı takip', 'Finans', 'Kill Count', 'Bildirim ayarları']) { await go(name); await noExperienceUi(`${name} after restart`); }
  const finalState = await stateOf(), preferences = JSON.parse(await readFile(path.join(profile, 'live-preferences.json'), 'utf8'));
  assert(finalState.expansion.autoFarm.items.find(item => item.itemId === 501)?.quantity === 2 && finalState.expansion.autoFarm.prices.some(price => price.itemId === 501 && price.unitPrice === 777), 'Restart preserves existing Finance quantities and shared prices');
  assert(preferences.soundPaths.monster === monsterSound && preferences.soundPaths.card === cardSound && preferences.alerts.muted && preferences.alerts.volume === 43 && preferences.alerts.weightThreshold === 67 && preferences.alerts.selectedCardIds.join() === '4317' && preferences.alerts.selectedMonsterIds.join() === `1313,${hitMonster}`, 'Sound files, volume, mute, weight, cards and the two target choices remain saved');
  assert(!errors.length, 'No renderer errors occur');
  const report = { passed: checks.length, checks, errors, screenshots, fixture: 'Three generated Replay histories and an isolated MIDGARD_USER_DATA profile. Mobster ID1313 is the existing app target; HitMonster ID30001 is a synthetic label only. Timed deaths use exact generated Replay timestamps.', limits: 'Intervals describe observed Replay deaths, not verified personal kills or a server respawn guarantee. Three-source deduplication is approximate within the displayed window. Since-last uses active Replay progression, not wall time. Mobile layout is a viewport simulation; physical audio and NSIS installation are separate.', executable: process.argv[2] ? path.resolve(process.argv[2]) : 'source electron .' };
  await writeFile(path.join(output, 'target-hunt-ui-report.json'), JSON.stringify(report, null, 2)); console.log(JSON.stringify({ output, ...report }, null, 2));
} catch (error) {
  let diagnostic; try { const state = await stateOf(); diagnostic = { hunt: state.expansion?.targetHunt, streams: state.live?.streams.map(stream => ({ filename: stream.filename, status: stream.status, fileSize: stream.fileSize, readPosition: stream.readPosition, packetCount: stream.packetCount, contentHash: stream.contentHash })) }; } catch {}
  await writeFile(path.join(output, 'target-hunt-ui-failure.json'), JSON.stringify({ checks, errors, failure: String(error), stack: error?.stack, diagnostic }, null, 2)); try { await page?.screenshot({ path: path.join(output, 'failure.png'), fullPage: true }); } catch {} throw error;
} finally { await app?.close(); }
