import {_electron as electron} from 'playwright';
import {build} from 'esbuild';
import {createRequire} from 'node:module';
import {spawn} from 'node:child_process';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {DatabaseSync} from 'node:sqlite';
import path from 'node:path';
import assert from 'node:assert/strict';

// Real SQLite write contention delays only a private synthetic profile. No app delay flag is used.
const output=path.resolve('.qa',`startup-window-${Date.now()}`);await mkdir(output,{recursive:true});
const executable=process.argv[2]?path.resolve(process.argv[2]):null,sourceExecutable=createRequire(import.meta.url)('electron');
const storeBundle=path.join(output,'store.cjs');
await build({entryPoints:['electron/expansion-store.ts'],outfile:storeBundle,bundle:true,platform:'node',format:'cjs',target:'node24',external:['node:*'],logLevel:'error'});
const {ExpansionStore}=createRequire(import.meta.url)(storeBundle);
const checks=[],errors=[],screenshots=[],measurements={};let app,page,secondary,releaseLock=()=>{};
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const check=(condition,label)=>{assert.ok(condition,label);checks.push(label);};
const envFor=profile=>{const env={...process.env,MIDGARD_USER_DATA:profile};delete env.ELECTRON_RUN_AS_NODE;delete env.MIDGARD_DEV_URL;return env;};
const launchOptions=profile=>({...executable?{executablePath:executable,args:['--mute-audio']}:{args:['.','--mute-audio']},env:envFor(profile),timeout:30000});
async function seed(name){
 const profile=path.join(output,name);await mkdir(profile);const database=path.join(profile,'midgard-live.sqlite'),store=new ExpansionStore(database);
 store.setSetting('qa-startup-sentinel',{preserved:true});store.autoFarm.setPrice({itemId:603,unitPrice:35000});store.close();
 const db=new DatabaseSync(database);check(db.prepare('SELECT MAX(version) n FROM expansion_migrations').get().n===13,`${name}: source database is an unmigrated synthetic schema 13`);db.close();return{profile,database};
}
function holdWrites(database){
 const db=new DatabaseSync(database);db.exec('BEGIN IMMEDIATE');let held=true,timer;
 const release=()=>{if(!held)return;held=false;clearTimeout(timer);db.exec('ROLLBACK');db.close();};
 // SQLite's production busy timeout is five seconds. Always release first, even after assertion failure.
 timer=setTimeout(release,4000);releaseLock=release;return{release,get held(){return held;}};
}
async function firstWindow(profile){
 const start=performance.now();app=await electron.launch(launchOptions(profile));page=await app.firstWindow();page.setDefaultTimeout(15000);page.on('pageerror',error=>errors.push(error.message));
 await page.locator('[data-startup-screen]').waitFor({timeout:5000});
 const state=await app.evaluate(({BaseWindow})=>{const windows=BaseWindow.getAllWindows();return windows.map(window=>({id:window.id,visible:window.isVisible(),title:window.getTitle()}));});
 check(state.length===1&&state[0].visible,'Startup immediately owns one visible native window');
 check(await page.locator('[data-startup-message]').isVisible(),'Preparation message is visible before the normal app');
 return{windowId:state[0].id,firstWindowMs:performance.now()-start};
}
async function capture(name){const file=path.join(output,name);await page.screenshot({path:file,fullPage:true});screenshots.push(file);}
async function eventual(predicate,timeout=3000){const until=Date.now()+timeout;while(Date.now()<until){if(await predicate())return;await pause(40);}throw new Error('Startup QA condition timed out');}
function verifyDatabase(database,label){const db=new DatabaseSync(database,{readOnly:true});try{
 check(db.prepare('SELECT MAX(version) n FROM expansion_migrations').get().n===14,`${label}: schema preparation completed`);
 check(db.prepare('PRAGMA quick_check').get().quick_check==='ok'&&!db.prepare('PRAGMA foreign_key_check').all().length,`${label}: database integrity and relations remain valid`);
 check(JSON.parse(db.prepare("SELECT value_json FROM expansion_settings WHERE key='qa-startup-sentinel'").get().value_json).preserved===true,`${label}: existing preference survives preparation`);
 check(db.prepare('SELECT unit_price FROM autofarm_prices WHERE item_id=603').get().unit_price===35000,`${label}: existing price survives preparation`);
}finally{db.close();}}

try{
 const ready=await seed('ready-profile'),lock=holdWrites(ready.database),first=await firstWindow(ready.profile);measurements.ready=first;
 check(lock.held,'First visible window appears while the database still blocks preparation');
 check(first.firstWindowMs<3000,'First visible window appears within three seconds of launch');
 const beat=await page.evaluate(()=>new Promise(resolve=>{const started=performance.now();let ticks=0;const timer=setInterval(()=>{if(++ticks===8){clearInterval(timer);resolve({ticks,elapsedMs:performance.now()-started});}},40);}));
 measurements.rendererHeartbeat=beat;check(beat.ticks===8&&beat.elapsedMs<1400,'Startup renderer remains responsive while preparation waits');
 const mainStart=performance.now();await app.evaluate(()=>new Promise(resolve=>setTimeout(resolve,80)));measurements.mainRoundTripMs=performance.now()-mainStart;
 check(measurements.mainRoundTripMs<1000,'Main process also responds while the worker prepares the database');
 await capture('startup-preparing.png');
 await app.evaluate(({app,BaseWindow})=>{globalThis.__startupQaSecondInstance=false;app.once('second-instance',()=>{globalThis.__startupQaSecondInstance=true;});BaseWindow.getAllWindows()[0].hide();});
 secondary=spawn(executable??sourceExecutable,executable?['--mute-audio']:[path.resolve('.'),'--mute-audio'],{env:envFor(ready.profile),windowsHide:true,stdio:'ignore'});
 const secondaryExit=new Promise((resolve,reject)=>{secondary.once('error',reject);secondary.once('exit',(code,signal)=>resolve({code,signal}));});
 await eventual(()=>app.evaluate(({BaseWindow})=>globalThis.__startupQaSecondInstance===true&&BaseWindow.getAllWindows()[0]?.isVisible()),2000);
 check(lock.held,'Second-instance focus is handled before database preparation can finish');
 const focus=await app.evaluate(({BaseWindow})=>({id:BaseWindow.getAllWindows()[0].id,focused:BaseWindow.getAllWindows()[0].isFocused(),count:BaseWindow.getAllWindows().length}));
 check(focus.id===first.windowId&&focus.count===1&&focus.focused,'A second launch focuses the existing startup window');
 const exited=await secondaryExit;secondary=null;check(exited.code===0,'The secondary process exits normally without a duplicate window');
 lock.release();await page.locator('.live-workspace').waitFor({timeout:45000});
 check(await page.locator('[data-startup-screen]').count()===0,'The startup screen becomes the normal application after preparation');
 const finished=await app.evaluate(({BaseWindow})=>BaseWindow.getAllWindows().map(window=>({id:window.id,visible:window.isVisible()})));
 check(finished.length===1&&finished[0].id===first.windowId&&finished[0].visible,'Normal UI reuses the same visible window');await capture('startup-ready.png');
 await app.close();app=null;verifyDatabase(ready.database,'Normal start');

 const closing=await seed('closing-profile'),closeLock=holdWrites(closing.database);measurements.closing=await firstWindow(closing.profile);
 await page.waitForTimeout(300);check(closeLock.held,'Close scenario begins during blocked preparation');
 const closed=app.waitForEvent('close',{timeout:15000});let ended=false;void closed.then(()=>{ended=true;});
 await app.evaluate(({BaseWindow})=>BaseWindow.getAllWindows()[0].close());await pause(200);
 check(!ended,'Closing the window waits for database preparation to finish safely');closeLock.release();await closed;app=null;
 verifyDatabase(closing.database,'Close during preparation');

 const brokenProfile=path.join(output,'broken-profile');await mkdir(brokenProfile);const brokenDatabase=path.join(brokenProfile,'midgard-live.sqlite'),brokenBytes=Buffer.from('SYNTHETIC invalid SQLite fixture');await writeFile(brokenDatabase,brokenBytes);
 await firstWindow(brokenProfile);await page.waitForFunction(()=>document.documentElement.dataset.startupState==='error');
 check((await page.locator('[data-startup-error]').innerText()).includes('file is not a database'),'Preparation failure remains visible with its real explanation');
 check((await readFile(path.join(brokenProfile,'last-startup-error.txt'),'utf8')).includes('file is not a database'),'The constant startup error file records the actual failure');
 check(await page.locator('.live-workspace').count()===0&&await page.locator('[data-startup-close]').isVisible(),'Failure stays in the startup window with an explicit close action');
 check((await readFile(brokenDatabase)).equals(brokenBytes),'A failed preparation does not replace the invalid source fixture');await capture('startup-error.png');
 const errorClosed=app.waitForEvent('close',{timeout:15000});await page.locator('[data-startup-close]').click();await errorClosed;app=null;
 check(errors.length===0,'No startup or normal renderer errors');
 const report={passed:checks.length,checks,errors,measurements,screenshots,executable,output,scope:'Private synthetic SQLite profiles only; preparation delay comes from a real short-lived SQLite lock. No production timing flag or user database changes.'};
 await writeFile(path.join(output,'startup-window-report.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report,null,2));
}catch(error){await writeFile(path.join(output,'startup-window-failure.json'),JSON.stringify({error:String(error.stack??error),checks,errors,measurements,screenshots,output},null,2));console.error(error);process.exitCode=1;}
finally{releaseLock();if(app)await app.close().catch(()=>{});}
