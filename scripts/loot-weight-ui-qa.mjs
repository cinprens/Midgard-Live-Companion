import {_electron as electron} from 'playwright';
import {mkdir,writeFile} from 'node:fs/promises';
import {DatabaseSync} from 'node:sqlite';
import path from 'node:path';
import assert from 'node:assert/strict';
import {seedLiveAdventure,adventureKeys} from './live-adventure-fixtures.mjs';
import {cardReceived,status} from './assistance-fixtures.mjs';
import {groundOnly} from './auto-farm-fixtures.mjs';
import {wait} from './qa-wait.mjs';

// Only generated Replay bytes and a unique test profile are used.
const output=path.resolve('.qa',`loot-weight-ui-${Date.now()}`);await mkdir(output,{recursive:true});
const fixture=await seedLiveAdventure(output,{openStream:true}),executable=process.argv[2]?path.resolve(process.argv[2]):null;
const env={...process.env,MIDGARD_USER_DATA:fixture.profile};delete env.ELECTRON_RUN_AS_NODE;delete env.MIDGARD_DEV_URL;
const checks=[],errors=[],screenshots=[];let app,page;
const check=(value,label)=>{assert.ok(value,label);checks.push(label);};
const state=()=>page.evaluate(async()=>({...await window.midgard.getState(),qaNotifications:window.__lootWeightNotifications??[]}));
const own=value=>value.expansion.autoFarm.characters.find(row=>row.characterKey===adventureKeys[0]);
const stream=value=>value.live.streams.find(row=>row.character?.key===adventureKeys[0]);
const notices=value=>(value.qaNotifications??[]).filter(row=>row.itemId===603&&row.character==='Avcı Çağrı');
let initialQuantity,initialValue,initialKills,initialNotifications;
async function settle(index=0){await wait(page,async({key,packets})=>{const value=await window.midgard.getState(),source=value.live.streams.find(row=>row.character?.key===key);return source?.packetCount===packets&&!value.live.activeWorkers&&!value.live.queuedCount;},{key:adventureKeys[index],packets:fixture.entries[index].length},{timeout:45000});}
async function append(packets,time,index=0){await fixture.append(index,packets,time);await settle(index);}
async function quiet(label){const value=await state();check(own(value).totals.quantity===initialQuantity,`${label}: no loot credited`);check(notices(value).length===initialNotifications,`${label}: no obtained-item notification`);}
async function capture(name){await page.waitForTimeout(150);check(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),`${name}: no horizontal overflow`);await page.screenshot({path:path.join(output,name),fullPage:true});screenshots.push(name);}
async function launch(){app=await electron.launch({...(executable?{executablePath:executable,args:['--mute-audio']}:{args:['.','--mute-audio']}),env,timeout:45000});page=await app.firstWindow();page.setDefaultTimeout(15000);page.on('pageerror',error=>errors.push(error.message));await page.waitForFunction(()=>!!window.midgard);await page.evaluate(()=>{window.__lootWeightNotifications=[];window.midgard.onNotification(event=>window.__lootWeightNotifications.push(event));});await wait(page,async()=>{const v=await window.midgard.getState();return v.live.streams.length===3&&v.live.streams.every(s=>s.summary&&['settled','following'].includes(s.status))&&!v.live.activeWorkers&&!v.live.queuedCount;},null,{timeout:45000});}
try{
  await launch();await app.evaluate(({BaseWindow})=>BaseWindow.getAllWindows()[0].setContentSize(1280,800));
  let value=await state();initialQuantity=own(value).totals.quantity;initialValue=own(value).totals.knownValue;initialKills=value.expansion.killCount.totals.observedDeaths;initialNotifications=notices(value).length;
  check(stream(value).summary.liveTelemetry.weight===12900,'Initial own raw weight comes from generated self status packets');
  await append([groundOnly(),status(5,4900)],690000);await quiet('Ground appearance');
  await append([cardReceived(603,1,30)],700000);await quiet('Bare ACK before weight');
  value=await state();check(stream(value).summary.inventoryPendingCount>0,'Unconfirmed receipt is pending');
  await page.getByText('Ağırlık doğrulaması bekleniyor',{exact:true}).first().waitFor();
  check((await page.locator('.live-workspace').innerText()).includes('Ağırlık doğrulaması bekleniyor'),'Pending weight is explained in the live UI');
  await capture('loot-weight-pending-dark.png');
  await append([status(24,12900)],700500);await append([status(5,4901)],702000);await quiet('Unchanged weight including timeout');
  await append([cardReceived(603,1,31),status(25,200000)],703000);await append([status(5,4902)],705000);await quiet('Max weight capacity increase only');
  await append([cardReceived(603,1,32),status(24,12800)],706000);await append([status(5,4903)],708000);await quiet('Raw weight decreases');
  await append([status(24,12900)],709000);await append([cardReceived(603,1,33)],709100);await append([status(5,4904)],711000);await quiet('Old increase cannot fund a future receipt');
  await append([cardReceived(603,1,34),cardReceived(603,1,35),status(24,13000)],712000);await append([status(5,4905)],714000);await quiet('One rise cannot credit two ambiguous receipts');
  const trade=Buffer.alloc(3);trade.writeUInt16LE(0x00e7);trade[2]=3;const finish=Buffer.alloc(2);finish.writeUInt16LE(0x00ee);
  await append([trade,cardReceived(603,1,36),status(24,13100),finish],715000);await append([status(24,13100),status(5,4906)],717000);await quiet('Trade increases weight but is not farm loot');
  await append([cardReceived(603,1,37)],718000);await append([status(24,18000)],718100,1);await append([status(5,4907)],720000);await quiet('Another character weight cannot confirm this receipt');
  await append([cardReceived(603,1,38)],722000);await quiet('Valid pickup waits before confirmation');
  await append([status(24,13200)],722250);await quiet('Transfer follow-up window still open');
  await append([status(5,4908)],722500);await quiet('Inclusive transfer boundary stays pending');
  await append([status(5,4908)],722600);
  await wait(page,async({key,expected})=>{const v=await window.midgard.getState();return v.expansion.autoFarm.characters.find(c=>c.characterKey===key)?.totals.quantity===expected;},{key:adventureKeys[0],expected:initialQuantity+1});
  value=await state();check(own(value).totals.quantity===initialQuantity+1,'Delayed own weight confirms exactly one loot');check(own(value).totals.knownValue===initialValue+35000,'Only the confirmed pickup adds its configured value');
  check(notices(value).length===initialNotifications+1,'Delayed confirmation emits exactly one item notification');
  check(value.expansion.killCount.totals.observedDeaths===initialKills,'Loot verification leaves damage-based kill counts intact');
  await append([status(24,13200),status(5,4909)],724000);value=await state();check(own(value).totals.quantity===initialQuantity+1&&notices(value).length===initialNotifications+1,'Repeated weight and snapshots cannot duplicate loot or its notification');
  const calendar=await page.evaluate(()=>window.midgard.getFinanceDaily({date:'2026-11-01'}));
  check(calendar.characters.find(c=>c.characterKey===adventureKeys[0])?.totals.quantity===initialQuantity+1,'Daily finance uses the same verified receipt ledger');
  await capture('loot-weight-confirmed-dark.png');await page.getByRole('button',{name:'Açık tema',exact:true}).click();await capture('loot-weight-confirmed-light.png');
  check((await page.locator('.assistant-version').innerText()).includes('0.19.2'),'Visible application version is 0.19.2');
  const before=JSON.stringify(value.expansion.finance);await app.close();app=null;await launch();value=await state();
  check(own(value).totals.quantity===initialQuantity+1,'Restart preserves accepted receipts without duplication');check(notices(value).length===0,'Restart does not replay historical item notifications');check(JSON.stringify(value.expansion.finance)===before,'Finance ledger and preferences survive restart');
  await app.close();app=null;
  const db=new DatabaseSync(fixture.database,{readOnly:true});try{const receipts=db.prepare('SELECT quantity,decoder_revision FROM autofarm_receipts WHERE character_key=? AND event_ms>=690000 AND excluded_reason IS NULL').all(adventureKeys[0]);check(receipts.length===1&&receipts[0].quantity===1&&receipts[0].decoder_revision===3,'Persistent ledger contains only one new revision3 receipt');check(db.prepare('PRAGMA quick_check').get().quick_check==='ok'&&!db.prepare('PRAGMA foreign_key_check').all().length,'Database integrity and references remain valid');}finally{db.close();}
  check(errors.length===0,'No renderer errors');
  const report={passed:checks.length,checks,errors,screenshots,executable,output,counts:{initialQuantity,finalQuantity:initialQuantity+1},scope:'Generated Replay files and isolated test profile only; real gameplay and speaker output not verified.'};
  await writeFile(path.join(output,'loot-weight-ui-report.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report,null,2));
}catch(error){const snapshot=page?await state().catch(()=>null):null;await writeFile(path.join(output,'failure.json'),JSON.stringify({error:String(error.stack??error),checks,errors,output,snapshot},null,2));console.error(error);process.exitCode=1;}finally{if(app)await app.close().catch(()=>{});}
