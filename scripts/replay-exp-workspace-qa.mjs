import assert from 'node:assert/strict';
import {mkdir, mkdtempDisposable, readFile, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {_electron as electron} from 'playwright';
import {assistanceReplay, expReceived, status} from './assistance-fixtures.mjs';
import {adventureNames, adventurePlayers, seedLiveAdventure} from './live-adventure-fixtures.mjs';
import {wait} from './qa-wait.mjs';

await using work = await mkdtempDisposable(path.join(tmpdir(), 'midgard-replay-exp-'));
const balances = {base:12450, requiredBase:20000, job:8750, requiredJob:12000};
const fixture = await seedLiveAdventure(work.path, {experience:true, openStream:true,
  recordingDay:'2026-11-15', startingExp:balances});
const folder = path.dirname(fixture.files[0]);
for (const [index, base, job] of [[0, 12047, 8674], [1, 12480, 8750]]) {
  const earlier = assistanceReplay({character:adventureNames[index], player:adventurePlayers[index],
    baseLevel:10, jobLevel:5, jobClassId:1, recordingDay:'2026-11-14', startingExp:{...balances, base, job}});
  await writeFile(path.join(folder, 'archive-' + index + '.rrf'), earlier);
}
const configPath = path.join(fixture.profile, 'live-preferences.json');
const config = JSON.parse(await readFile(configPath,'utf8'));
await writeFile(configPath, JSON.stringify({...config, replayFolder:folder, sources:[]}));
const env = {...process.env, MIDGARD_USER_DATA:fixture.profile};
delete env.ELECTRON_RUN_AS_NODE;
delete env.MIDGARD_DEV_URL;
const arg = key => process.argv.find(value => value.startsWith('--'+key+'='))?.split('=').slice(1).join('=');
const executable = arg('exe');
const app = await electron.launch(executable
  ? {executablePath:path.resolve(executable), args:['--mute-audio'], env}
  : {args:['.', '--mute-audio'], env});
const page = await app.firstWindow();
const errors = [];
page.on('pageerror', error => errors.push(error.message));
page.setDefaultTimeout(20000);
try {
  const nav = page.getByRole('navigation', {name:'Ana gezinme'});
  await nav.getByRole('button', {name:'EXP Kazanımı',exact:true}).click();
  const roster = page.locator('.replay-exp-roster');
  const cards = adventureNames.map(name => page.getByRole('article',{name:name+' Replay EXP',exact:true}));
  const metric = (i,track,kind) => cards[i].locator('[data-exp-track="'+track+'"] [data-exp-gain="'+kind+'"]');
  for (const card of cards) await card.waitFor();
  assert.equal(await roster.locator('.replay-exp-card').count(),3);
  assert.equal(await page.getByRole('textbox',{name:'Yaratık Base EXP'}).isVisible(),false);
  await metric(0,'base','interval').filter({hasText:'403'}).waitFor();
  await metric(0,'job','interval').filter({hasText:'76'}).waitFor();
  assert.match(await metric(1,'base','interval').innerText(),/[-−]30/);
  assert.match(await metric(1,'job','interval').innerText(),/0/);
  await metric(2,'base','unknown').waitFor();
  assert.equal(await cards[2].locator('[data-exp-track="base"] [data-exp-remaining]').innerText().then(s => s.includes('7.550')),true);
  await wait(page, async () => (await window.midgard.getState()).live.discovery.candidateCount===5);
  for (const [index, player] of adventurePlayers.entries()) {
    await fixture.append(index, [status(5,4500+index)], 705000);
  }
  await wait(page, async () => (await window.midgard.getState()).live.streams.filter(s=>s.summary).length===3, null, {timeout:45000});
  await fixture.append(0,[expReceived(403,'base',adventurePlayers[0]),expReceived(76,'job',adventurePlayers[0]),
    expReceived(700,'base',adventurePlayers[1]),status(22,balances.requiredBase),status(23,balances.requiredJob),
    status(1,12853),status(2,8826)],720000);
  await metric(0,'base','award').filter({hasText:'403'}).waitFor();
  await metric(0,'job','award').filter({hasText:'76'}).waitFor();
  await cards[0].locator('[data-exp-track="base"] [data-exp-remaining]').filter({hasText:'7.147'}).waitFor();
  assert.equal(await page.evaluate(async()=>(await window.midgard.getState()).expansion.killExperience === undefined), true);
  const shot = arg('screenshot');
  if (shot) {
    await mkdir(path.dirname(path.resolve(shot)),{recursive:true});
    await page.evaluate(()=>document.fonts.ready);
    await page.screenshot({path:shot, animations:'disabled'});
  }
  for (const width of [1100,620,390]) {
    await page.setViewportSize({width,height:900});
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth+1));
    assert.ok(await roster.locator('.replay-exp-card').evaluateAll(nodes=>nodes.every(n=>n.scrollWidth<=n.clientWidth+1)));
  }
  await page.setViewportSize({width:1320,height:900});
  assert.equal(await page.getByRole('button',{name:'Solo tahmini',exact:true}).count(),0);
  await fixture.append(2,[status(11,11),status(22,22000)],750000);
  const base = cards[2].locator('[data-exp-track="base"]');
  await base.getByText('Kayıt başından seviye atlamaya').waitFor();
  await metric(2,'base','threshold').filter({hasText:'7.550'}).waitFor();
  await fixture.append(2,[status(11,12),status(22,24000)],1350000);
  await fixture.append(2,[status(5,4200)],1650000);
  await base.getByText('İki seviye arası süre').waitFor();
  assert.match(await base.locator('dl').innerText(),/10 dk/);
  await base.getByText('Süreye göre tahmini ilerleme').waitFor();
  await metric(2,'base','threshold').filter({hasText:'29.550'}).waitFor();
  const capFile=path.join(folder,'level-limit.rrf');
  await writeFile(capFile,assistanceReplay({character:'Sınır Kontrolü',player:9876,baseLevel:80,jobLevel:50,
    jobClassId:2,recordingDay:'2026-11-20'}));
  const capped=page.getByRole('article',{name:'Sınır Kontrolü Replay EXP',exact:true});
  await capped.locator('[data-exp-at-cap="base"]').waitFor();
  await capped.locator('[data-exp-at-cap="job"]').waitFor();
  assert.equal(await capped.locator('[data-exp-remaining], progress').count(),0);
  assert.deepEqual(errors,[]);
  console.log('Archive-only startup, three characters, signed/zero/missing values, live personal EXP, remaining EXP, narrow layout, automatic single-recording level timing and automatic cap recognition verified.');
} catch (error) {
  console.error(await page.locator('.replay-exp-card').allTextContents());
  console.error(await page.evaluate(async()=>(await window.midgard.getState()).live.streams.map(s=>s.summary?.liveTelemetry)));
  throw error;
} finally { await app.close(); }
