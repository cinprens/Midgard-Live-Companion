import { _electron as electron } from 'playwright';
import path from 'node:path';
import { mkdir, writeFile } from 'node:fs/promises';
import { syntheticReplay } from './live-fixtures.mjs';
import { wait } from './qa-wait.mjs';

const output = path.resolve('.qa', `live-design-${Date.now()}`);
const sources = path.join(output, 'sources');
await mkdir(sources, { recursive: true });
const files = [];
for (let index = 0; index < 3; index++) {
  const file = path.join(sources, index === 0 ? 'SYNTHETIC-İzmir-ışık-çığ-özgür-şövalye.rrf' : `SYNTHETIC-design-${index}.rrf`);
  await writeFile(file, syntheticReplay({ character: index ? `QA Karakter ${index}` : '' }));
  files.push(file);
}
const env = { ...process.env, MIDGARD_USER_DATA: path.join(output, 'profile') };
delete env.ELECTRON_RUN_AS_NODE;
const executable = process.argv[2] ? path.resolve(process.argv[2]) : null;
const app = await electron.launch({ ...(executable ? { executablePath: executable } : {}), args: executable ? [] : ['.'], env, timeout: 30000 });
const checks = [];
const errors = [];
const layouts = [];
const assert = (value, name) => { if (!value) throw new Error(name); checks.push(name); };
const turkishName = 'Işık Çığ Özgür Şövalye';
try {
  const page = await app.firstWindow();
  page.on('pageerror', error => errors.push(error.message));
  await page.waitForFunction(() => Boolean(window.midgard));
  await page.getByRole('button', { name: 'MIDGARD LIVE', exact: true }).click();
  await app.evaluate(({ dialog }, paths) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: paths }); }, files);
  await page.getByRole('button', { name: 'Kayıt ekle (.rrf)', exact: true }).click();
  await wait(page, async () => {
    const current = await window.midgard.getState();
    return current.live?.streams.length === 3 && current.live.streams.every(stream => stream.summary?.itemObservations?.obtainedQuantity === 2);
  });
  const state = await page.evaluate(() => window.midgard.getState());
  const first = state.live.streams.find(stream => stream.filename === path.basename(files[0]));
  assert(Boolean(first), 'Turkish characters in the replay filename survive native file access');
  const card = page.locator(`[data-stream-id="${first.id}"]`);
  assert(await page.locator('[data-stream-id]').count() === 3, 'Three independent character cards are visible');
  assert(await page.locator('[data-stream-id] details[open]').count() === 0, 'Character settings and technical details are collapsed by default');
  for (const label of ['Bu ekran neyi gösteriyor?', 'Gelişmiş izleme bilgileri', 'Karakterleri karşılaştır']) {
    const summary = page.locator('summary').filter({ hasText: label }).first();
    assert(await summary.evaluate(element => { const details = element.closest('details'); return Boolean(details && !details.open); }), `${label} is collapsed by default`);
  }
  const bindingSummary = card.locator('summary').filter({ hasText: 'Karakteri eşleştir' });
  assert(!await card.getByRole('textbox', { name: 'Manuel karakter adı' }).isVisible(), 'Character mapping input is hidden until requested');
  await bindingSummary.click();
  await card.getByRole('textbox', { name: 'Manuel karakter adı' }).fill(turkishName);
  await card.getByRole('button', { name: 'Eşleştir', exact: true }).click();
  await wait(page, async id => (await window.midgard.getState()).live.streams.find(stream => stream.id === id)?.character?.name === 'Işık Çığ Özgür Şövalye', first.id);
  assert((await card.innerText()).includes(turkishName), 'Turkish dotted and dotless I plus ÇĞÖŞÜ survive the IPC and SQLite round trip');
  if (await bindingSummary.evaluate(element => element.closest('details')?.open)) await bindingSummary.click();

  const search = page.getByRole('textbox', { name: 'Akış ara' });
  await search.fill('IŞIK');
  await page.waitForFunction(() => document.querySelectorAll('[data-stream-id]').length === 1);
  assert((await page.locator('[data-stream-id]').innerText()).includes(turkishName), 'Turkish uppercase search matches dotless ı correctly');
  await search.fill(turkishName.normalize('NFD'));
  await page.waitForFunction(() => document.querySelectorAll('[data-stream-id]').length === 1);
  assert((await page.locator('[data-stream-id]').innerText()).includes(turkishName), 'Decomposed Unicode search matches the stored Turkish name');
  await search.fill('');
  await page.waitForFunction(() => document.querySelectorAll('[data-stream-id]').length === 3);

  const technicalSummary = card.locator('summary').filter({ hasText: 'Kayıt ayrıntıları' });
  await technicalSummary.click();
  assert(await technicalSummary.evaluate(element => element.closest('details')?.open), 'Per-record technical details open on request');
  await technicalSummary.click();
  await card.getByRole('button', { name: 'Duraklat', exact: true }).click();
  await wait(page, async id => (await window.midgard.getState()).live.streams.find(stream => stream.id === id)?.status === 'paused', first.id);
  assert(await card.getByRole('button', { name: 'Devam et', exact: true }).isVisible(), 'Pause action changes to an understandable resume action');
  await card.getByRole('button', { name: 'Devam et', exact: true }).click();
  await wait(page, async id => (await window.midgard.getState()).live.streams.find(stream => stream.id === id)?.summary?.itemObservations?.obtainedQuantity === 2, first.id);
  assert((await page.evaluate(() => window.midgard.getState())).live.streams.every(stream => stream.summary?.drops === null), 'Visual loot focus does not invent personal drop ownership');
  assert((await page.locator('.page-live').innerText()).includes('Doğrulanmadı'), 'Unverified statistics remain visibly labelled');

  const images = await page.locator('.page-live .content img').evaluateAll(elements => elements.map(element => ({ src: element.getAttribute('src'), loaded: element.complete && element.naturalWidth > 0 })));
  assert(images.length > 0 && images.every(image => image.loaded), 'Original local visual assets load successfully');
  assert(images.every(image => !/^https?:/i.test(image.src ?? '')), 'Character visuals work without remote image requests');
  const typography = await page.locator('[data-stream-id]').evaluateAll(cards => {
    const readable = [];
    for (const card of cards) for (const element of card.querySelectorAll('h3,p,button,summary,input')) {
      if (!element.getClientRects().length || (!element.textContent?.trim() && element.tagName !== 'INPUT')) continue;
      readable.push({ tag: element.tagName, text: element.textContent?.trim().slice(0, 90), size: parseFloat(getComputedStyle(element).fontSize) });
    }
    return readable;
  });
  assert(typography.length > 0 && typography.every(item => item.size >= 12), 'Visible character text and controls use at least 12px type');
  const characterTitles = typography.filter(item => item.tag === 'H3');
  assert(characterTitles.length === 3 && characterTitles.every(item => item.size >= 18), 'Character names use readable display type');
  const body = await page.locator('.page-live').innerText();
  assert(!body.includes('\uFFFD') && !/Ã.|Ä.|Å./u.test(body), 'No replacement glyphs or common UTF-8 mojibake appear');

  for (const [width, height] of [[1480, 980], [1100, 720]]) {
    await app.evaluate(({ BaseWindow }, size) => BaseWindow.getAllWindows()[0].setContentSize(size.width, size.height), { width, height });
    await page.waitForTimeout(350);
    const layout = await page.evaluate(() => ({ width: innerWidth, height: innerHeight, scrollWidth: document.documentElement.scrollWidth, overflow: document.documentElement.scrollWidth > innerWidth }));
    layouts.push(layout);
    assert(!layout.overflow, `No horizontal page overflow at ${layout.width}×${layout.height}`);
    await page.screenshot({ path: path.join(output, `live-${width}x${height}-cards.png`) });
    await page.evaluate(() => scrollTo(0, 0));
    await page.screenshot({ path: path.join(output, `live-${width}x${height}.png`), fullPage: true });
    await page.screenshot({ path: path.join(output, `live-${width}x${height}-viewport.png`) });
  }
  assert(errors.length === 0, 'No renderer JavaScript errors');
  await writeFile(path.join(output, 'live-design-report.json'), JSON.stringify({ passed: checks.length, checks, errors, layouts, typography, assets: images, fixture: 'Synthetic protocol fixtures and explicit manual Turkish name; no Skadi compatibility claim.' }, null, 2));
  console.log(JSON.stringify({ output, passed: checks.length, checks, errors, layouts }, null, 2));
} finally { await app.close(); }
