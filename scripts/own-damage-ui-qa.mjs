import {_electron as electron} from 'playwright';
import {mkdir,writeFile} from 'node:fs/promises';
import {DatabaseSync} from 'node:sqlite';
import path from 'node:path';
import assert from 'node:assert/strict';
import {seedLiveAdventure,adventureKeys,adventurePlayers} from './live-adventure-fixtures.mjs';
import {monsterSpawn,damage,vanish} from './kill-count-fixtures.mjs';
import {status} from './assistance-fixtures.mjs';
import {wait} from './qa-wait.mjs';

// A generated profile and generated Replay packets are the only data this QA opens.
const output=path.resolve('.qa',`own-damage-ui-${Date.now()}`);await mkdir(output,{recursive:true});
const fixture=await seedLiveAdventure(output),executable=process.argv[2]?path.resolve(process.argv[2]):null;
const env={...process.env,MIDGARD_USER_DATA:fixture.profile};delete env.ELECTRON_RUN_AS_NODE;delete env.MIDGARD_DEV_URL;
const checks=[],errors=[],screenshots=[],geometry=[];let app,page;
const check=(value,label)=>{assert.ok(value,label);checks.push(label);};
const state=()=>page.evaluate(()=>window.midgard.getState());
const target=value=>value.expansion.targetHunt.targets.find(row=>row.monsterId===1313);
const own=value=>value.expansion.killCount.characters.find(row=>row.characterKey===adventureKeys[0]);
const panel=()=>page.locator('.kill-count-panel');
async function settled(minimum=0){
  await wait(page,async({key,minimum})=>{
    const value=await window.midgard.getState(),stream=value.live.streams.find(row=>row.character?.key===key);
    return value.live.streams.length===3&&value.live.streams.every(row=>row.summary&&['settled','following'].includes(row.status))&&
      !value.live.activeWorkers&&!value.live.queuedCount&&stream?.summary?.durationMs>=minimum;
  },{key:adventureKeys[0],minimum},{timeout:45000});
}
async function capture(name){
  await page.evaluate(()=>document.querySelectorAll('.assistant-flash button').forEach(button=>button.click()));
  await page.waitForTimeout(150);
  const bounds=await page.evaluate(()=>({width:innerWidth,height:innerHeight,scrollWidth:document.documentElement.scrollWidth,
    panelWidth:document.querySelector('.kill-workspace')?.getBoundingClientRect().width??0}));
  geometry.push({name,...bounds});check(bounds.width===1280&&bounds.height===800&&bounds.scrollWidth<=1281,`${name}: 1280x800 content fits without horizontal overflow`);
  await page.screenshot({path:path.join(output,name)});screenshots.push(name);
}
async function theme(value){
  await page.getByRole('button',{name:value==='dark'?'Siyah tema':'Açık tema',exact:true}).click();
  await page.waitForFunction(expected=>document.querySelector('.assistant-shell')?.getAttribute('data-theme')===expected,value);
}

try{
  app=await electron.launch({...(executable?{executablePath:executable,args:['--mute-audio']}:{args:['.','--mute-audio']}),env,timeout:30000});
  page=await app.firstWindow();page.setDefaultTimeout(15000);page.on('pageerror',error=>errors.push(error.message));page.on('console',message=>{if(message.type()==='error')errors.push(message.text());});
  await page.waitForFunction(()=>!!window.midgard);await settled(670000);
  await app.evaluate(({BaseWindow})=>{const window=BaseWindow.getAllWindows()[0];window.setMinimumSize(1000,650);window.setContentSize(1280,800);});
  const initial=await state(),initialKills=initial.expansion.killCount.totals.observedDeaths,initialTarget=target(initial).deathCount,initialOwn=own(initial).totals.observedDeaths;
  const finance=JSON.stringify(initial.expansion.finance);
  check(initial.expansion.killCount.countBasis==='own-damage'&&initial.expansion.targetHunt.countBasis==='own-damage','Production live state exposes own-damage mode for both kill and target counts');
  check(initialKills===6&&initialOwn===3,'Only the six source-proven synthetic own-damage estimates initialize the three character views');
  check((await page.locator('[data-live-global-target]').innerText()).includes('hasara göre kesim'),'Live target strip describes the damage-based estimate');

  await fixture.append(0,[
    monsterSpawn(9000,1,'Other player',0),
    monsterSpawn(9100,1313,'Mobster'),vanish(9100),
    monsterSpawn(9101,1313,'Mobster'),damage(9000,9101),vanish(9101),
    monsterSpawn(9102,1313,'Mobster'),damage(adventurePlayers[0],9102),damage(9000,9102),vanish(9102),
    monsterSpawn(9103,1313,'Mobster'),monsterSpawn(9104,1313,'Mobster'),damage(adventurePlayers[0],9104),vanish(9103),status(5,4500),
  ],730000);
  await settled(730000);const excluded=await state();
  check(excluded.expansion.killCount.totals.observedDeaths===initialKills&&own(excluded).totals.observedDeaths===initialOwn,'No-hit, other-player, mixed-attacker and same-species different-target deaths do not increase the own counter');
  check(target(excluded).deathCount===initialTarget,'Excluded deaths do not advance target timing counts');
  await fixture.append(0,[monsterSpawn(9200,1313,'Mobster'),damage(adventurePlayers[0],9200),vanish(9200),status(5,4600)],740000);
  await settled(740000);await wait(page,async expected=>(await window.midgard.getState()).expansion.killCount.totals.observedDeaths===expected,initialKills+1);
  const accepted=await state();
  check(own(accepted).totals.observedDeaths===initialOwn+1&&target(accepted).deathCount===initialTarget+1,'One own HP hit followed by that exact monster death increments own and target counters once');
  check(accepted.expansion.killCount.totals.confirmedPersonalKills===0,'Damage-based estimates are never promoted to confirmed killer evidence');
  const daily=await page.evaluate(key=>window.midgard.getKillDaily({date:'2026-11-01',characterKey:key}),adventureKeys[0]);
  const events=await page.evaluate(key=>window.midgard.getKillEvents({date:'2026-11-01',characterKey:key}),adventureKeys[0]);
  check(daily.countBasis==='own-damage'&&daily.totals.observedDeaths===initialOwn+1&&events.items.length===initialOwn+1,'Daily IPC and history IPC share the character/date own-damage filter');
  check(events.items.every(row=>row.countBasis==='own-damage'&&!row.personal)&&!events.items.some(row=>row.replayMs===730000),'History retains the estimate label and excludes every four rejected death packets');
  const analytics=await page.evaluate(key=>window.midgard.getHuntAnalytics({monsterId:1313,date:'2026-11-01',scope:{kind:'character',characterKey:key},reference:'previous-day',trendDays:7}),adventureKeys[0]);
  check(analytics.countBasis==='own-damage'&&analytics.current.observations===1,'The real analytics worker includes only the one newly tracked own-damage death');
  const db=new DatabaseSync(fixture.database,{readOnly:true});
  try{check(db.prepare('SELECT COUNT(*) n FROM kill_count_events').get().n===initialKills+5,'The immutable raw archive preserves all five appended death observations');}finally{db.close();}
  await page.evaluate(()=>window.midgard.refreshLive());await settled(740000);
  check((await state()).expansion.killCount.totals.observedDeaths===initialKills+1,'Refreshing unchanged Replay files cannot duplicate accepted own-damage deaths');

  await page.getByRole('navigation',{name:'Ana gezinme'}).getByRole('button',{name:'Kill Count',exact:true}).click();await panel().waitFor();
  await panel().getByRole('button',{name:'Tümü',exact:true}).click();await page.getByRole('combobox',{name:'Kill Count karakteri',exact:true}).selectOption(adventureKeys[0]);
  await page.waitForFunction(()=>document.querySelector('tr[data-kill-monster="1313"] .kill-count-cell strong')?.textContent==='4');
  check((await page.locator('.kill-kpis').innerText()).includes('Hasarına göre kesim'),'The main Kill Count card uses the new damage-based label');
  for(const value of ['dark','light']){await theme(value);await capture(`own-damage-kills-${value}-1280x800.png`);}
  await panel().getByRole('tab',{name:'Geçmiş',exact:true}).click();await page.waitForFunction(()=>document.querySelectorAll('tr[data-kill-event]').length===4);
  check((await page.locator('.kill-history-table').innerText()).includes('Kendi hasarın · tahmini'),'The history table explicitly identifies own-damage estimates');
  await theme('dark');await capture('own-damage-history-dark-1280x800.png');
  await panel().getByRole('tab',{name:'Canlı',exact:true}).click();await panel().getByRole('button',{name:'Günlük',exact:true}).click();
  await page.getByLabel('Kill Count günü',{exact:true}).fill('2026-11-01');await page.waitForFunction(()=>document.querySelector('tr[data-kill-monster="1313"] .kill-count-cell strong')?.textContent==='4');
  check((await page.locator('.kill-kpis').innerText()).includes('Günlük hasarına göre kesim'),'The daily UI preserves the damage-based label and filtered count');
  await theme('light');await capture('own-damage-daily-light-1280x800.png');
  check(JSON.stringify((await state()).expansion.finance)===finance,'Kill filtering and navigation preserve the private fixture finance ledger');
  check(errors.length===0,'No renderer exceptions or console errors occur');
  const report={passed:checks.length,checks,errors,screenshots,geometry,executable,counts:{initialKills,initialTarget,initialOwn,finalKills:initialKills+1,finalTarget:initialTarget+1,rawDeaths:initialKills+5},limits:'Generated private Replay data only; actual Skadi game validation and definitive killer identity are not established.'};
  await writeFile(path.join(output,'own-damage-ui-report.json'),JSON.stringify(report,null,2));console.log(JSON.stringify({output,...report},null,2));
}catch(error){
  await writeFile(path.join(output,'own-damage-ui-failure.json'),JSON.stringify({checks,errors,screenshots,failure:String(error)},null,2));
  try{await page?.screenshot({path:path.join(output,'failure.png')});}catch{}
  throw error;
}finally{await app?.close();}
