import {spawn} from 'node:child_process';
import {createHash} from 'node:crypto';
import {mkdir,mkdtemp,readFile,stat,writeFile} from 'node:fs/promises';
import {DatabaseSync} from 'node:sqlite';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright';
import {extractFile} from '@electron/asar';
import {seedLiveAdventure,adventureNames,adventureKeys,adventurePlayers} from './live-adventure-fixtures.mjs';
import {mobDeath,monsterSpawn,damage,vanish} from './kill-count-fixtures.mjs';
import {wait} from './qa-wait.mjs';

// Own launcher, fresh generated profile and private DevToolsActivePort only.
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const executable=path.resolve(process.argv[2]??path.join(root,'release','solo-experience-0.19.0','MIDGARD-LIVE-0.19.0-x64-Portable.exe'));
const expectedVersion=process.argv[3]??'0.19.0';
await mkdir(path.join(root,'.qa'),{recursive:true});
const output=await mkdtemp(path.join(root,'.qa','solo-experience-portable-'));
const reportFile=path.join(output,'portable-exp-report.json'),screenshotFile=path.join(output,'portable-exp-daily-2026-11-01.png');
const checks=[],rendererErrors=[],payloadChecks=[];
const startedAt=new Date().toISOString(),started=performance.now();
let fixture,launcher,launcherExitPromise,launcherExit,browser,page,archivePath,version,failure,processOutput='',screenshotWritten=false,archiveBefore;
const clean=value=>String(value).replace(/data:[^\s"']+/g,'[data URL omitted]').slice(-1600);
const check=(condition,label)=>{if(!condition)throw new Error(label);checks.push(label);};
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const near=(actual,expected)=>typeof actual==='number'&&Math.abs(actual-expected)<=Math.max(1e-7,Math.abs(expected)*1e-10);
const delay=milliseconds=>new Promise(resolve=>setTimeout(resolve,milliseconds));
const inside=(parent,target)=>{const relative=path.relative(parent,target);return relative!==''&&!path.isAbsolute(relative)&&relative!=='..'&&!relative.startsWith(`..${path.sep}`);};
async function bounded(operation,milliseconds,label){let timer;try{return await Promise.race([operation,new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error(`${label} timed out`)),milliseconds);})]);}finally{clearTimeout(timer);}}
async function connectOwnedBrowser(){
  const endpoint=path.join(fixture.profile,'DevToolsActivePort'),deadline=Date.now()+45000;let last='Private endpoint not ready';
  while(Date.now()<deadline){
    if(launcherExit?.error)throw new Error(launcherExit.error);
    try{
      const lines=(await readFile(endpoint,'utf8')).trim().split(/\r?\n/),port=Number(lines[0]),route=lines[1];
      if(!Number.isInteger(port)||port<1||port>65535||!/^\/devtools\/browser\/[a-zA-Z0-9-]+$/.test(route??''))throw new Error('Private endpoint not ready');
      return await chromium.connectOverCDP(`ws://127.0.0.1:${port}${route}`,{timeout:5000});
    }catch(error){last=clean(error.message);}
    await delay(150);
  }
  throw new Error(`Owned Portable endpoint unavailable: ${last}`);
}
async function findOwnedPage(){const deadline=Date.now()+30000;while(Date.now()<deadline){for(const context of browser.contexts())for(const candidate of context.pages())if(/^file:.*\/app\.asar\/dist\/index\.html(?:\?|$)/i.test(candidate.url()))return candidate;await delay(120);}throw new Error('Owned Portable page did not appear');}
const state=()=>page.evaluate(()=>window.midgard.getState());
const period=(scopeMode='daily',date='2026-11-01')=>page.evaluate(query=>window.midgard.getSoloExperienceDaily(query),{scopeMode,date});
const character=value=>value.expansion.killExperience.characters.find(item=>item.characterKey===adventureKeys[0]);
const current=value=>character(value)?.session;
const card=()=>page.getByRole('article',{name:`${adventureNames[0]} EXP kazanımı`,exact:true});
async function waitCurrent(expected){await wait(page,async({key,expected})=>{const session=(await window.midgard.getState()).expansion.killExperience.characters.find(item=>item.characterKey===key)?.session;return session&&Object.entries(expected).every(([field,value])=>session[field]===value);},{key:adventureKeys[0],expected});}
async function chooseDay(date){
  await page.getByRole('group',{name:'EXP dönemi',exact:true}).getByRole('button',{name:'Günlük',exact:true}).click();
  await page.getByLabel('EXP günü',{exact:true}).fill(date);
  await page.locator(`.solo-exp-history[data-solo-period="daily"][data-solo-date="${date}"][aria-busy="false"]`).waitFor();
}
function preservedArchive(){
  const db=new DatabaseSync(fixture.database,{readOnly:true});
  try{return JSON.stringify({finance:db.prepare('SELECT * FROM finance_transactions ORDER BY id').all(),prices:db.prepare('SELECT * FROM autofarm_prices ORDER BY item_id').all(),receipts:db.prepare('SELECT * FROM autofarm_receipts ORDER BY id').all(),totals:db.prepare('SELECT * FROM autofarm_item_totals ORDER BY character_key,item_id').all(),settings:db.prepare("SELECT * FROM expansion_settings WHERE key IN ('finance-view','kill-view','live-view','ui-theme','character-alerts','job-tracks') ORDER BY key").all()});}
  finally{db.close();}
}
const shutdown={pageClosed:false,browserDisconnected:false,launcherExited:false,launcherExitCode:null,launcherSignal:null,problems:[]};

try{
  check((await stat(executable)).isFile(),'The requested actual Portable executable exists');
  fixture=await seedLiveAdventure(output,{experience:true});
  const env={...process.env,MIDGARD_USER_DATA:fixture.profile};delete env.ELECTRON_RUN_AS_NODE;delete env.MIDGARD_DEV_URL;
  launcher=spawn(executable,['--remote-debugging-port=0','--mute-audio','--replace-live-sources',...fixture.files.map(file=>`--live-file=${file}`)],{env,cwd:root,windowsHide:true,stdio:['ignore','pipe','pipe']});
  launcherExitPromise=new Promise(resolve=>{launcher.once('exit',(code,signal)=>{launcherExit={code,signal};resolve(launcherExit);});launcher.once('error',error=>{launcherExit={code:null,signal:null,error:clean(error.message)};resolve(launcherExit);});});
  const collect=chunk=>{processOutput=clean(processOutput+chunk.toString('utf8'));};launcher.stdout.on('data',collect);launcher.stderr.on('data',collect);
  browser=await connectOwnedBrowser();page=await findOwnedPage();page.setDefaultTimeout(15000);
  page.on('pageerror',error=>rendererErrors.push(clean(error.message)));page.on('crash',()=>rendererErrors.push('Owned Portable renderer crashed'));
  await page.waitForSelector('.assistant-shell');await page.waitForFunction(()=>typeof window.midgard?.getSoloExperienceDaily==='function');
  const applicationUrl=new URL(page.url());applicationUrl.search='';applicationUrl.hash='';
  const pageFile=fileURLToPath(applicationUrl),marker=`${path.sep}app.asar${path.sep}`,archiveIndex=pageFile.toLowerCase().indexOf(marker.toLowerCase());
  check(archiveIndex>=0,'The controlled actual Portable page runs from app.asar');archivePath=pageFile.slice(0,archiveIndex+marker.length-1);
  check(inside(path.resolve(os.tmpdir()),path.resolve(archivePath)),'The actual Portable runs from its own temporary extraction');
  version=JSON.parse(extractFile(archivePath,'package.json').toString('utf8')).version;
  check(version===expectedVersion&&(await page.locator('.assistant-version').innerText()).includes(expectedVersion),`Actual Portable metadata and visible version are ${expectedVersion}`);
  const html=extractFile(archivePath,'dist/index.html').toString('utf8'),assets=[...html.matchAll(/(?:src|href)=["']\.\/(assets\/[^"']+\.(?:js|css))["']/g)].map(match=>`dist/${match[1]}`);
  check(assets.some(file=>file.endsWith('.js'))&&assets.some(file=>file.endsWith('.css')),'The running Portable references packaged JavaScript and stylesheet assets');
  for(const file of [...new Set(['dist-electron/main.cjs','dist-electron/preload.cjs','dist-electron/hunt-analytics-worker.cjs','dist-electron/parser-worker.cjs','dist-electron/bridge-worker.cjs','dist/index.html',...assets])]){
    const actual=sha(extractFile(archivePath,path.normalize(file))),expected=sha(await readFile(path.join(root,file)));
    check(actual===expected,`Running Portable payload matches current build: ${file}`);payloadChecks.push({file,sha256:actual,matchesCurrentBuild:true});
  }
  await wait(page,async()=>{const live=(await window.midgard.getState()).live;return live.streams.length===3&&live.streams.every(stream=>stream.summary&&['settled','following'].includes(stream.status))&&!live.activeWorkers&&!live.queuedCount;},null,{timeout:45000});
  const before=await state(),finance=JSON.stringify(before.expansion.finance),alerts=JSON.stringify(before.assistance.preferences);archiveBefore=preservedArchive();
  check(path.resolve(before.assistance.preferencesPath).toLowerCase()===path.join(fixture.profile,'live-preferences.json').toLowerCase()&&inside(fixture.profile,before.expansion.databasePath)&&before.live.streams.every(stream=>inside(path.join(output,'sources'),stream.sourcePath)),'Actual Portable uses only its generated private profile and synthetic Replay files');
  check(before.live.streams.every(stream=>stream.summary.liveTelemetry.baseLevel===10&&stream.summary.liveTelemetry.jobLevel===5),'Packaged parser reads Base 10 and Job 5 from generated Replay metadata');
  await page.getByRole('navigation',{name:'Ana gezinme'}).getByRole('button',{name:'EXP Kazanımı',exact:true}).click();
  await page.getByRole('button',{name:'Solo tahmini',exact:true}).click();await page.locator('.solo-exp-workspace').waitFor();
  check((await page.locator('.solo-exp-heading').innerText()).includes('tahmini solo EXP'),'The actual Portable labels the optional solo estimate');
  await page.getByRole('combobox',{name:'EXP karakteri',exact:true}).selectOption(adventureKeys[0]);
  await page.getByRole('textbox',{name:'Yaratık kimliği',exact:true}).fill('1313');
  await page.getByRole('textbox',{name:'Yaratık Base EXP',exact:true}).fill('3289');await page.getByRole('textbox',{name:'Yaratık Job EXP',exact:true}).fill('606');
  await page.getByRole('button',{name:'EXP değerlerini kaydet',exact:true}).click();
  await wait(page,async key=>{const rate=(await window.midgard.getState()).expansion.killExperience.characters.find(item=>item.characterKey===key)?.rates.find(rate=>rate.monsterId===1313);return rate?.baseExp===3289&&rate.jobExp===606;},adventureKeys[0]);
  await page.getByRole('button',{name:'Solo ölçümü başlat',exact:true}).click();await waitCurrent({status:'running',observedDeaths:0});
  check(current(await state()).base.gained===0,'Starting through the packaged UI excludes the existing Replay history');
  await fixture.append(0,mobDeath(29000,1313,'Mobster',adventurePlayers[0]),730000);
  await wait(page,async({key,count})=>{const value=await window.midgard.getState(),stream=value.live.streams.find(item=>item.character?.key===key);return stream?.packetCount===count&&!value.live.activeWorkers&&!value.live.queuedCount;},{key:adventureKeys[0],count:fixture.entries[0].length},{timeout:45000});
  await waitCurrent({status:'running',observedDeaths:1});
  const earned=current(await state());
  check(earned.attributionPolicy==='own-damage-v1','The packaged session identifies its own-damage counting policy');
  await fixture.append(0,[...mobDeath(29990,1313,'Other attacker',999),monsterSpawn(29991,1313,'Mixed attackers'),damage(adventurePlayers[0],29991),damage(999,29991),vanish(29991),monsterSpawn(29992,1313,'Unattributed death'),vanish(29992)],730000);
  await wait(page,async({key,count})=>{const value=await window.midgard.getState(),stream=value.live.streams.find(item=>item.character?.key===key);return stream?.packetCount===count&&!value.live.activeWorkers&&!value.live.queuedCount;},{key:adventureKeys[0],count:fixture.entries[0].length},{timeout:45000});
  check(current(await state()).observedDeaths===1&&current(await state()).base.gained===3289,'The actual Portable excludes other, mixed and unattributed deaths from solo EXP');
  check(earned.mode==='single'&&earned.durationMs===60000&&earned.base.gained===3289&&earned.job.gained===606,'One fresh generated monster death produces 3289 Base and 606 Job over one minute of Replay time');
  check(near(earned.soloProgress.base.perHour,197340)&&near(earned.soloProgress.job.perHour,36360),'Actual Portable hourly values use gross gain divided by observed Replay duration');
  check(earned.soloReference.baseLevel===10&&earned.soloReference.jobLevel===5&&near(earned.soloProgress.base.percent,3289/12400*100)&&near(earned.soloProgress.job.percent,606/1250*100),'Actual Portable gain percentages use the frozen automatic level requirements, not current EXP');
  check((await state()).expansion.killExperience.characters.filter(item=>item.characterKey!==adventureKeys[0]).every(item=>!item.session),'The other two characters do not inherit the selected character EXP session');
  await page.locator('.solo-exp-current-tracks [data-solo-percent="base"]').waitFor();
  check((await page.locator('.solo-exp-current-tracks [data-solo-percent="base"]').innerText()).includes('+%26,52'),'The packaged current-session view renders the expected percentage equivalent');
  const dated=await period(),all=await period('all'),empty=await period('daily','2026-11-02');
  check(dated.timeZone==='Europe/Istanbul'&&dated.totals.observedDeaths===1&&dated.totals.durationMs===60000&&dated.totals.base.gained===3289&&dated.totals.job.gained===606&&dated.undatedObservedDeaths===0,'Daily API attributes only the fresh gain to the fixture Istanbul day');
  check(all.totals.observedDeaths===1&&all.totals.base.gained===3289&&all.totals.job.gained===606,'All-time API preserves the same single fresh gain without history backfill');
  check(!empty.totals.hasData&&empty.totals.observedDeaths===0&&empty.totals.durationMs===0&&empty.totals.base.knownGained===0,'An unrecorded day remains empty rather than inheriting all-time gains');
  await chooseDay('2026-11-01');await page.waitForFunction(name=>[...document.querySelectorAll('.solo-exp-character')].find(node=>node.getAttribute('aria-label')===name)?.querySelector('[data-solo-gained="base"]')?.textContent?.includes('3.289'),`${adventureNames[0]} EXP kazanımı`);
  check((await card().locator('[data-solo-gained="job"]').innerText()).includes('606'),'Packaged daily cards display the independently recorded Base and Job gains');
  await chooseDay('2026-11-02');
  check((await card().innerText()).includes('Bu kapsamda kayıt yok')&&(await card().locator('[data-solo-gained="base"]').innerText()).includes('—'),'Packaged empty-day UI visibly distinguishes no data from zero gain');
  await page.getByRole('group',{name:'EXP dönemi',exact:true}).getByRole('button',{name:'Tümü',exact:true}).click();await page.locator('.solo-exp-history[data-solo-period="all"][aria-busy="false"]').waitFor();
  check((await card().locator('[data-solo-gained="base"]').innerText()).includes('3.289'),'Switching back to Tümü restores the archived gain in the actual Portable');
  await chooseDay('2026-11-01');
  await page.evaluate(()=>document.querySelectorAll('.assistant-flash button').forEach(button=>button.click()));
  check(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'The actual Portable EXP page fits its viewport horizontally');
  await page.screenshot({path:screenshotFile,fullPage:true});screenshotWritten=true;
  const after=await state();
  check(JSON.stringify(after.expansion.finance)===finance&&JSON.stringify(after.assistance.preferences)===alerts,'EXP controls preserve the financial ledger and notification preferences');
  check(Object.keys(after.expansion.experience??{}).length===0&&after.live.streams.every(stream=>{
    const original=before.live.streams.find(item=>item.character?.key===stream.character?.key)?.summary.liveTelemetry;
    return original&&['currentBaseExp','currentJobExp','nextBaseExp','nextJobExp','baseExpGained','jobExpGained'].every(key=>stream.summary.liveTelemetry[key]===original[key]);
  }),'Estimated gains do not enable measured EXP features or change actual fixture EXP and requirement telemetry');
  check(rendererErrors.length===0,'The actual Portable renderer reports no errors');
}catch(error){failure={name:error?.name??'Error',message:clean(error?.message??error)};if(page&&!page.isClosed())try{await page.screenshot({path:path.join(output,'failure.png'),fullPage:true});}catch{}}
finally{
  if(page)try{if(!page.isClosed())await bounded(page.close({runBeforeUnload:false}),6000,'Owned Portable page close');shutdown.pageClosed=page.isClosed();}catch(error){shutdown.problems.push(clean(error.message));}
  if(browser)try{if(browser.isConnected())await bounded(browser.close(),6000,'Owned CDP browser disconnect');shutdown.browserDisconnected=!browser.isConnected();}catch(error){shutdown.browserDisconnected=!browser.isConnected();if(!shutdown.browserDisconnected)shutdown.problems.push(clean(error.message));}
  if(launcherExitPromise)try{const result=launcherExit??await bounded(launcherExitPromise,20000,'Owned Portable launcher exit');shutdown.launcherExited=true;shutdown.launcherExitCode=result.code;shutdown.launcherSignal=result.signal;if(result.error)shutdown.problems.push(result.error);if(!failure&&result.code!==0)failure={name:'PortableExitError',message:`Owned Portable launcher exit code: ${result.code??'unknown'}`};}catch(error){shutdown.problems.push(clean(error.message));if(!failure)failure={name:'PortableShutdownError',message:clean(error.message)};}
  if(launcher&&!shutdown.launcherExited){launcher.stdout?.destroy();launcher.stderr?.destroy();launcher.unref();}
}
if(!failure&&shutdown.launcherExited)try{
  check(preservedArchive()===archiveBefore,'After Portable shutdown finance, shared prices, item history and Finance/Kill/Live settings remain unchanged');
  const db=new DatabaseSync(fixture.database,{readOnly:true});
  try{
    check(db.prepare('SELECT MAX(version) version FROM expansion_migrations').get()?.version===13,'The private actual Portable database uses schema 13');
    check(db.prepare('PRAGMA quick_check').get()?.quick_check==='ok'&&db.prepare('PRAGMA foreign_key_check').all().length===0,'The private Portable database passes integrity and foreign-key checks');
    const awards=db.prepare('SELECT base_exp,job_exp FROM solo_experience_calendar_awards').all();
    check(awards.length===1&&awards[0].base_exp===3289&&awards[0].job_exp===606,'The daily archive persists exactly one frozen Base/Job award after shutdown');
  }finally{db.close();}
}catch(error){failure={name:error.name,message:clean(error.message)};}
const report={startedAt,completedAt:new Date().toISOString(),durationMs:Math.round(performance.now()-started),passed:checks.length,success:!failure&&rendererErrors.length===0,checks,rendererErrors,payloadChecks,executable,version,archivePath,profile:fixture?.profile,screenshot:screenshotWritten?path.basename(screenshotFile):null,shutdown,failure:failure??null,processOutputTail:failure?processOutput:undefined,scope:'Actual Portable only, fresh private MIDGARD_USER_DATA, synthetic Replay append and catalog. CDP discovery reads only this profile DevToolsActivePort; no other endpoints or processes are searched or terminated.',limits:'Verifies packaged solo estimates and daily persistence with generated data; not real Skadi EXP, verified personal kills, or an NSIS installation.'};
await writeFile(reportFile,JSON.stringify(report,null,2),{flag:'wx'});
console.log(JSON.stringify({output,report:reportFile,passed:report.passed,success:report.success,rendererErrors:rendererErrors.length,payloadMatches:payloadChecks.length,launcherExitCode:shutdown.launcherExitCode,failure:report.failure},null,2));
if(!report.success)process.exitCode=1;
