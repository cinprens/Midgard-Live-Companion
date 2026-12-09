import {_electron as electron} from 'playwright';
import {readFile,writeFile,stat} from 'node:fs/promises';
import {DatabaseSync} from 'node:sqlite';
import path from 'node:path';
import {createHash} from 'node:crypto';
const output=path.resolve(process.argv[2]),baseline=JSON.parse(await readFile(path.join(output,'copy-report.json'),'utf8'));
const profile=path.join(output,'profile'),database=path.join(profile,'midgard-live.sqlite');
const env={...process.env,MIDGARD_USER_DATA:profile};delete env.ELECTRON_RUN_AS_NODE;delete env.MIDGARD_DEV_URL;
const checks=[],messages=[],errors=[];let app,page,failure;
const check=(value,label)=>{if(!value)throw new Error(label);checks.push(label);};
const started=Date.now();let firstVisibleMs;
try{
 app=await electron.launch({args:['.','--mute-audio'],env,timeout:45000});page=await app.firstWindow();page.on('pageerror',error=>errors.push(error.message));
 await page.locator('[data-startup-screen]').waitFor({timeout:10000});firstVisibleMs=Date.now()-started;
 check(await app.evaluate(({BaseWindow})=>BaseWindow.getAllWindows()[0].isVisible()),'Startup window is visible before the large migration finishes');
 await page.screenshot({path:path.join(output,'startup-visible.png')});
 const deadline=Date.now()+240000;let beats=0;
 while(Date.now()<deadline){
  const view=await page.evaluate(()=>({state:document.documentElement.dataset.startupState,message:document.querySelector('[data-startup-message]')?.textContent,error:document.querySelector('[data-startup-error]')?.textContent,ready:!!document.querySelector('.assistant-shell')})).catch(error=>String(error).includes('Execution context was destroyed')?{ready:false}:Promise.reject(error));
  if(view.state==='error')throw new Error(view.error);
  if(view.ready)break;
  if(view.message&&!messages.includes(view.message)){messages.push(view.message);console.log(view.message);}
  beats++;await page.waitForTimeout(300);
 }
 await page.locator('.assistant-shell').waitFor({timeout:5000});check(beats>2,'Renderer responds repeatedly while the large database is prepared');check(messages.length>=3,'Real storage preparation stages are visible');
 const value=await page.evaluate(()=>window.midgard.getState());
 check(value.expansion.killCount.totals.observedDeaths===baseline.acceptedKills,'Real-copy accepted kill totals preserved');check(value.expansion.autoFarm.totals.quantity===baseline.lootQuantity,'Real-copy loot totals preserved');check(!value.expansion.error,'Real-copy main screen has no data-processing error');
 await page.screenshot({path:path.join(output,'main-open.png'),fullPage:true});check(errors.length===0,'No renderer errors');
 await app.close();app=null;
 const db=new DatabaseSync(database,{readOnly:true});try{
  check(db.prepare('SELECT MAX(version) n FROM expansion_migrations').get().n===14,'Real-copy migration commits schema14');
  check(db.prepare('PRAGMA quick_check').get().quick_check==='ok'&&db.prepare('PRAGMA foreign_key_check').all().length===0,'Real-copy integrity verified after worker/main handoff');
  const preserved=Object.fromEntries(['autofarm_prices','item_prices','finance_transactions','finance_expenses','farm_sessions','kill_experience_rates','kill_experience_penalties'].map(table=>[table,db.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all()]));
  check(createHash('sha256').update(JSON.stringify(preserved)).digest('hex')===baseline.preservationHash,'Real-copy prices, manual finances and rates unchanged');
 }finally{db.close();}
}catch(error){failure=String(error.stack??error);if(page&&!page.isClosed())await page.screenshot({path:path.join(output,'startup-failure.png')}).catch(()=>{});process.exitCode=1;}
finally{if(app)await app.close().catch(()=>{});const report={success:!failure,checks,passed:checks.length,firstVisibleMs,totalMs:Date.now()-started,messages,errors,failure,afterBytes:(await stat(database)).size,sourceReadOnly:true,productionChanges:false};await writeFile(path.join(output,'startup-ui-report.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report,null,2));}
