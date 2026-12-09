import {_electron as electron} from 'playwright';
import {mkdir,writeFile,open} from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import {assistanceReplay,status} from './assistance-fixtures.mjs';
import {bagBaseline,cardReceived} from './auto-farm-fixtures.mjs';
import {mobDeath} from './kill-count-fixtures.mjs';
import {wait} from './qa-wait.mjs';

// Run manually after building: node scripts/hotfix-live-ui-qa.mjs [path-to-exe]
// Only generated Replay files and this newly created profile are ever opened.
const output=path.resolve('.qa',`hotfix-live-ui-${Date.now()}`),profile=path.join(output,'profile'),sourceDirectory=path.join(output,'sources');
await mkdir(profile,{recursive:true});await mkdir(sourceDirectory,{recursive:true});
const executable=process.argv[2]?path.resolve(process.argv[2]):null;
const names=['QA Depo İzci','QA Depo İzci','QA Dağ Bekçisi'],players=[42,42,43];
const files=names.map((_,index)=>path.join(sourceDirectory,`SYNTHETIC-hotfix-${index+1}.rrf`));
const timed=(time,packets)=>packets.map(data=>({time,data}));
const zeroUnknown=()=>{const packet=Buffer.alloc(20);packet.writeUInt16LE(0x08ae);return packet;};
const entries=names.map((_,index)=>[
  ...timed(0,bagBaseline()),
  ...timed(1000,[status(6,5000),status(5,4100+index*100)]),
  {time:0,data:zeroUnknown()},
  ...timed(2000,[status(5,4250+index*100)]),
  ...timed(10000+index*1000,mobDeath(1000+index,1313,'Mobster',players[index])),
  ...timed(20000+index*1000,[cardReceived(501,3+index,7),cardReceived(999999,1,8)]),
  ...timed(60000+index*1000,[status(5,4250+index*100)])
]);
function fixture(index){
  // Preserve physical order: sorting would erase the exact normal -> zero -> normal regression.
  const bytes=assistanceReplay({character:names[index],player:players[index],packets:entries[index].map(entry=>entry.data)});
  let cursor=352;
  for(const entry of entries[index]){bytes.writeInt32LE(entry.time,cursor+4);cursor+=10+entry.data.length;}
  return bytes;
}
async function rewrite(index){
  const bytes=fixture(index),handle=await open(files[index],'r+');
  try{await handle.write(bytes,0,bytes.length,0);await handle.truncate(bytes.length);}finally{await handle.close();}
}
for(let index=0;index<files.length;index++)await writeFile(files[index],fixture(index));
await writeFile(path.join(profile,'live-preferences.json'),JSON.stringify({version:1,sources:[],manualBindings:[],soundPaths:{},alerts:{muted:true,selectedCardIds:[],selectedMonsterIds:[1313],cityMaps:['prontera'],volume:0,weightThreshold:65,enabled:{death:false,weight:false,card:false,city:false,level:false,monster:false}}}));
const env={...process.env,MIDGARD_USER_DATA:profile};delete env.ELECTRON_RUN_AS_NODE;delete env.MIDGARD_DEV_URL;
let app,page,phase='setup';
const checks=[],rendererErrors=[],screenshots=[],geometry=[],snapshots={},fieldTraversals=[];
const check=(condition,label,evidence='real-parser')=>{assert.ok(condition,label);checks.push({label,evidence});};
const getState=()=>page.evaluate(()=>window.midgard.getState());
const detail=()=>page.locator('.live-detail');
const streamFor=(state,index)=>state.live.streams.find(stream=>stream.sourcePath===files[index]);
const snapshotOf=state=>({streams:state.live.streams.map(stream=>({id:stream.id,filename:stream.filename,status:stream.status,packetCount:stream.packetCount,eventCount:stream.eventCount,lastSuccessfulReadAt:stream.lastSuccessfulReadAt,lastActivityAt:stream.lastActivityAt,hp:stream.summary?.liveTelemetry?.hp,durationMs:stream.summary?.durationMs,diagnostics:stream.diagnostics})),farm:state.expansion.autoFarm.totals,rawDeaths:state.expansion.killCount.totals.observedDeaths,target:state.expansion.targetHunt?.targets});
async function saveScreenshot(name){const file=path.join(output,`${name}.png`);await page.screenshot({path:file,fullPage:true});screenshots.push({name,file,phase});}
async function clearFlashes(){await page.evaluate(()=>document.querySelectorAll('.assistant-flash button').forEach(button=>button.click()));}
async function noScroll(label,evidence='ui-only-fixture'){
  await page.waitForTimeout(80);
  const value=await page.evaluate(()=>{
    const shown=node=>!!node.getClientRects().length&&getComputedStyle(node).visibility!=='hidden';
    const rectangle=node=>{const r=node.getBoundingClientRect();return{left:r.left,right:r.right,top:r.top,bottom:r.bottom,width:node.clientWidth,scrollWidth:node.scrollWidth,height:node.clientHeight,scrollHeight:node.scrollHeight};};
    const nodes=[...document.querySelectorAll('.live-workspace,.live-content,.live-detail,.live-roster-panel,.live-source-field,.live-character-row,.live-character-card-body')].filter(shown);
    const panes=nodes.map(node=>({selector:node.className,...rectangle(node)}));
    const controls=[...document.querySelectorAll('.live-workspace button,.live-workspace input,.live-workspace select')].filter(shown).map(node=>({label:node.getAttribute('aria-label')||node.textContent?.trim(),...rectangle(node)}));
    const field=document.querySelector('.live-source-field'),paragraph=field?.querySelector('p');
    return{viewport:{width:innerWidth,height:innerHeight,scrollWidth:document.documentElement.scrollWidth,scrollHeight:document.documentElement.scrollHeight},panes,controls,fieldText:paragraph?{...rectangle(paragraph),parentBottom:field.getBoundingClientRect().bottom}:null};
  });
  geometry.push({label,evidence,...value});
  const view=value.viewport;
  const fits=view.scrollWidth<=view.width+1&&view.scrollHeight<=view.height+1&&value.panes.every(item=>item.scrollWidth<=item.width+1&&item.scrollHeight<=item.height+1)&&value.controls.every(item=>item.left>=-1&&item.top>=-1&&item.right<=view.width+1&&item.bottom<=view.height+1)&&(!value.fieldText||value.fieldText.bottom<=value.fieldText.parentBottom+1);
  if(!fits)await writeFile(path.join(output,'scroll-failure.json'),JSON.stringify(geometry.at(-1),null,2));
  check(fits,`${label}: document, panes, text and controls fit without scrolling`,evidence);
}
async function selectFirst(){
  const button=page.getByRole('button',{name:`${names[0]} ayrıntılarını aç`,exact:true});
  await button.click();await detail().waitFor();
  await detail().getByRole('button',{name:'Kaynak bilgileri',exact:true}).click();
  const stream=streamFor(await getState(),0);
  await page.getByRole('combobox',{name:'Karakter kaynağı',exact:true}).selectOption(stream.id);
  await detail().getByRole('button',{name:'Özete dön',exact:true}).click();
}
async function collectSourcePages(label,expected,evidence='ui-only-fixture'){
  const pages=[];
  for(let index=0;index<10000;index++){
    const fieldLabel=await detail().locator('.live-source-field>span').textContent(),value=await detail().locator('.live-source-field>p').textContent();
    pages.push({label:fieldLabel,value});
    await noScroll(`${label} source page ${index+1}`,evidence);
    const next=detail().getByRole('button',{name:'Sonraki kaynak ayrıntısı',exact:true});
    if(await next.isDisabled())break;
    const previous=await detail().locator('.live-source-pagination>span').textContent();
    await next.click();await page.waitForFunction(previous=>document.querySelector('.live-source-pagination>span')?.textContent!==previous,previous);
    assert.ok(index<9999,'Diagnostic pagination did not terminate');
  }
  const originalLabel=label=>label.replace(/ \(\d+\/\d+\)$/u,'');
  const assembled=new Map();for(const field of pages){const key=originalLabel(field.label);assembled.set(key,(assembled.get(key)??'')+field.value);}
  check(pages[0]?.label.startsWith('Okuma durdu')&&pages[0]?.value.includes('Kayıt çözümlenemedi'),`${label}: source details begin with the plain Turkish error`,evidence);
  check(assembled.get('Son başarılı okuma')?.length>0,`${label}: last successful read is directly accessible`,evidence);
  check(assembled.get('Açıklama 1')===expected,`${label}: every Unicode diagnostic character and newline is accessible losslessly`,evidence);
  check(assembled.get('Dosya')===path.basename(files[0])&&assembled.get('Kaynak yolu')===files[0]&&assembled.has('Son dosya değişimi')&&assembled.has('Okunan konum'),`${label}: source metadata remains reachable through bounded pages`,evidence);
  fieldTraversals.push({label,evidence,pages,assembled:Object.fromEntries(assembled)});
}
async function theme(value){await page.getByRole('button',{name:`${value} tema`,exact:true}).click();await page.waitForTimeout(80);}
async function injectFixture(state){
  // Main also publishes once a second while sources are paused. Replace only this
  // isolated window's renderer update payloads, leaving getState/parser data real.
  await app.evaluate(({BaseWindow},state)=>{
    const contents=BaseWindow.getAllWindows()[0].contentView.children[0].webContents;
    contents.__hotfixQaFixture=state;
    if(!contents.__hotfixQaOriginalSend){
      contents.__hotfixQaOriginalSend=contents.send;
      contents.send=function(channel,...args){return this.__hotfixQaOriginalSend.call(this,channel,...(channel==='midgard:update'?[this.__hotfixQaFixture]:args));};
    }
    contents.send('midgard:update',state);
  },state);
}
async function modes(label,evidence,unicode){
  await noScroll(`${label} summary`,evidence);await saveScreenshot(`${label}-summary`);
  await detail().getByRole('button',{name:'Kaynak bilgileri',exact:true}).click();
  await noScroll(`${label} source`,evidence);await saveScreenshot(`${label}-source-first`);
  check((await detail().locator('.live-source-field').innerText()).includes('Okuma durdu'),`${label}: opening source details immediately shows the error`,evidence);
  if(unicode)await collectSourcePages(label,unicode,evidence);
  await detail().getByRole('button',{name:'Karakter eşleştirme',exact:true}).click();
  await noScroll(`${label} binding`,evidence);await saveScreenshot(`${label}-binding`);
  await detail().getByRole('button',{name:'Özete dön',exact:true}).click();
}

try{
  app=await electron.launch({...(executable?{executablePath:executable,args:['--mute-audio']}:{args:['.','--mute-audio']}),env,timeout:30000});
  page=await app.firstWindow();page.setDefaultTimeout(15000);page.on('pageerror',error=>rendererErrors.push({phase,message:error.message,stack:error.stack}));
  await page.waitForFunction(()=>!!window.midgard);await page.locator('.live-workspace').waitFor();
  await page.evaluate(()=>window.midgard.setAlertPreferences({muted:true,volume:0}));
  await app.evaluate(({dialog},paths)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:paths});},files);
  await page.evaluate(()=>window.midgard.addLiveFiles());
  await wait(page,async expected=>{const state=await window.midgard.getState();return state.live.streams.length===3&&state.live.streams.every((stream,index)=>stream.summary&&['following','settled'].includes(stream.status)&&stream.lastSuccessfulReadAt&&stream.packetCount===expected[index]);},entries.map(items=>items.length),{timeout:45000});
  phase='real-parser-ready';const initial=await getState();snapshots.initial=snapshotOf(initial);
  await page.waitForFunction(()=>document.querySelectorAll('.live-character-row').length===2&&document.querySelector('.live-workspace')?.getAttribute('data-live-read-health')==='ready');
  check(files.every((_,index)=>streamFor(initial,index).summary.liveTelemetry.hp===4250+index*100),'Normal → 0x08AE@0 → normal physical packet order retains each following HP sample');
  check(initial.live.streams.every(stream=>stream.diagnostics.some(text=>text.includes('ZERO_TIME_UNKNOWN_PACKET'))),'Each tolerated zero-time frame is recorded diagnostically');
  check(initial.expansion.killCount.totals.observedDeaths===3,'All three real synthetic histories retain their raw observed deaths after the zero-time frame');
  check(await page.locator('.live-character-row').count()===2,'Two sources belonging to one character form one row');
  check(await page.locator('.live-workspace').getAttribute('data-live-read-health')==='ready','Healthy real parser snapshots produce ready source coverage');
  await page.evaluate(()=>window.midgard.setFarmPrice({itemId:501,unitPrice:500}));
  await selectFirst();
  const beforeAppend=await getState(),previousStamp=streamFor(beforeAppend,0).lastSuccessfulReadAt;
  entries[0].push(...timed(200000,[status(5,3900)]),...timed(210000,mobDeath(2000,1313,'Mobster',players[0])),...timed(220000,[cardReceived(501,2,7)]),...timed(240000,[status(5,3750)]));
  await rewrite(0);
  await wait(page,async expected=>{const state=await window.midgard.getState(),source=state.live.streams.find(stream=>stream.sourcePath===expected.file);return source?.summary?.liveTelemetry?.hp===3750&&source.packetCount===expected.packets&&state.expansion.killCount.totals.observedDeaths===expected.kills&&state.expansion.autoFarm.totals.quantity===expected.quantity;},{file:files[0],packets:entries[0].length,kills:beforeAppend.expansion.killCount.totals.observedDeaths+1,quantity:beforeAppend.expansion.autoFarm.totals.quantity+2},{timeout:45000});
  const progressed=await getState();snapshots.progressed=snapshotOf(progressed);
  check(streamFor(progressed,0).lastSuccessfulReadAt!==previousStamp,'New accepted data advances lastSuccessfulReadAt after the tolerated zero-time control frame');
  await page.waitForFunction(()=>document.querySelector('.live-detail .live-detail-meter')?.textContent?.includes('75'));
  check((await detail().innerText()).includes('75'),'The selected real source updates its open HP panel to 75 percent');
  await saveScreenshot('real-parser-ready');

  phase='real-parser-partial-error';
  const frozen=new Map(progressed.live.streams.map(stream=>[stream.id,{stamp:stream.lastSuccessfulReadAt,hp:stream.summary.liveTelemetry.hp,packets:stream.packetCount}]));
  entries[0].push({time:0,data:status(5,123)});await rewrite(0);
  await wait(page,async file=>{const stream=(await window.midgard.getState()).live.streams.find(stream=>stream.sourcePath===file);return stream?.status==='error'&&stream.diagnostics.some(text=>text.includes('INVALID_TIMESTAMP_ORDER'));},files[0],{timeout:45000});
  await page.waitForFunction(()=>document.querySelector('.live-workspace')?.getAttribute('data-live-read-health')==='partial');
  const partial=await getState(),partialSource=streamFor(partial,0);snapshots.partialError=snapshotOf(partial);
  check(partialSource.lastSuccessfulReadAt===frozen.get(partialSource.id).stamp&&partialSource.summary.liveTelemetry.hp===3750&&partialSource.packetCount===frozen.get(partialSource.id).packets,'A supported status packet with regressed time remains a real parser error and preserves its last accepted frontier');
  check(partial.expansion.autoFarm.totals.quantity===progressed.expansion.autoFarm.totals.quantity&&partial.expansion.killCount.totals.observedDeaths===progressed.expansion.killCount.totals.observedDeaths,'The rejected supported frame adds neither farm income nor observed deaths');
  check((await detail().innerText()).includes('1 kaynak eksik')&&!(await detail().innerText()).includes('Son doğru özet'),'A failed selected source does not falsely freeze its healthy sibling aggregate');
  await clearFlashes();await noScroll('real-partial-error-current-size','real-parser');await saveScreenshot('real-parser-partial-error');

  phase='real-parser-all-error';
  for(const index of [1,2]){entries[index].push({time:0,data:status(5,123)});await rewrite(index);}
  await wait(page,async()=>{const state=await window.midgard.getState();return state.live.streams.every(stream=>stream.status==='error'&&stream.diagnostics.some(text=>text.includes('INVALID_TIMESTAMP_ORDER')));},null,{timeout:45000});
  await page.waitForFunction(()=>document.querySelector('.live-workspace')?.getAttribute('data-live-read-health')==='stopped');
  const stopped=await getState();snapshots.allError=snapshotOf(stopped);
  check(stopped.live.streams.every(stream=>stream.lastSuccessfulReadAt===frozen.get(stream.id).stamp&&stream.summary.liveTelemetry.hp===frozen.get(stream.id).hp),'All real source failures preserve lastSuccessfulReadAt and last valid HP');
  check((await detail().innerText()).includes('Son doğru özet')&&(await page.locator('.live-heading').innerText()).includes('Son doğru veriler gösteriliyor'),'All-source failure is explained on the first view while retained totals remain visible');
  check((await detail().innerText()).includes('Son doğru:')&&!(await detail().innerText()).includes('Son dosya değişimi'),'Summary freshness uses successful parsing rather than the recent file timestamp');
  await saveScreenshot('real-parser-all-error');
  for(const [width,height]of [[1100,720],[1100,820],[1480,1000]]){
    await app.evaluate(({BaseWindow},size)=>BaseWindow.getAllWindows()[0].setSize(...size),[width,height]);
    for(const value of ['Siyah','Açık']){await theme(value);await modes(`real-${value==='Siyah'?'dark':'light'}-${width}x${height}`,'real-parser');}
  }
  await wait(page,async()=>{const state=await window.midgard.getState();return state.live.streams.every(stream=>stream.status==='error');});
  const afterGeometry=await getState();
  check(afterGeometry.live.streams.every(stream=>stream.status==='error'&&stream.lastSuccessfulReadAt===frozen.get(stream.id).stamp),'The supported timestamp-regression negative example remains stopped without fake freshness during UI checks');

  // The remaining phase proves only renderer layout and lossless diagnostic access.
  // Pause our isolated real sources so retry publications cannot replace the UI-only fixture.
  for(const source of stopped.live.streams)await page.evaluate(id=>window.midgard.controlLive(id,'pause'),source.id);
  phase='ui-only-baseline-wait';
  const baselineFixture=structuredClone(stopped);baselineFixture.live.streams.forEach(stream=>{stream.status='following';stream.diagnostics=[];});streamFor(baselineFixture,0).summary.inventoryBaselineKnown=false;
  await injectFixture(baselineFixture);
  await page.waitForFunction(()=>document.querySelector('.live-farm-summary')?.textContent?.includes('Çanta eşitlemesi bekleniyor'));
  check(await page.locator('.live-workspace').getAttribute('data-live-read-health')==='ready'&&!(await page.locator('.live-heading').innerText()).includes('okunamıyor'),'Unknown bag baseline alone does not become a reader failure','ui-only-fixture');
  phase='ui-only-long-unicode';
  const unicode='SYNTHETIC UI-ONLY: Çok uzun çanta tanısı — İı Şş Ğğ Çç Öö Üü 🎒 👩‍💻 漢字\n\n'+('Aynı köprüde iki görevli: eşitleme ayrıntısı; su damlası 💧 ve tohum 🌱.\n'.repeat(14));
  const fixtureState=structuredClone(stopped),fixtureSource=streamFor(fixtureState,0);
  fixtureSource.diagnostics=[unicode,'SYNTHETIC UI-ONLY: Son geçerli özet korunuyor.'];
  fixtureSource.summary.inventoryBaselineKnown=false;
  await injectFixture(fixtureState);
  await page.waitForFunction(()=>document.querySelector('.live-farm-summary')?.textContent?.includes('Çanta eşitlemesi bekleniyor'));
  check((await detail().innerText()).includes('Çanta eşitlemesi bekleniyor'),'Unknown bag baseline is visible independently of reader failure','ui-only-fixture');
  await writeFile(path.join(output,'ui-only-fixture.json'),JSON.stringify({scope:'Renderer-only fixture replaces this isolated window\'s midgard:update payloads after pausing synthetic sources; getState remains real and this is not parser evidence.',baselineFixture,state:fixtureState},null,2));
  for(const [width,height]of [[1100,720],[1100,820],[1480,1000]]){
    await app.evaluate(({BaseWindow},size)=>BaseWindow.getAllWindows()[0].setSize(...size),[width,height]);
    for(const value of ['Siyah','Açık']){
      await theme(value);
      await detail().getByRole('button',{name:'Kaynak bilgileri',exact:true}).click();
      const picker=page.getByRole('combobox',{name:'Karakter kaynağı',exact:true});
      const sibling=streamFor(fixtureState,1);await picker.selectOption(sibling.id);await picker.selectOption(fixtureSource.id);
      check(await detail().getAttribute('data-live-source')===fixtureSource.id,`${width}x${height} ${value}: explicit multi-source selection retains the requested file`,'ui-only-fixture');
      await detail().getByRole('button',{name:'Özete dön',exact:true}).click();
      await modes(`fixture-${value==='Siyah'?'dark':'light'}-${width}x${height}`,'ui-only-fixture',unicode);
    }
  }
  check(rendererErrors.length===0,'No renderer errors in either evidence phase','mixed');
  const report={output,profile,executable:executable??'source electron .',passed:checks.length,checks,rendererErrors,screenshots,geometry,fieldTraversals,snapshots,scope:{realParser:'Generated RRF files preserve physical normal -> 0x08AE@0 -> normal order, then append a supported status packet at regressed time zero. All reader/status/frontier/farm/kill assertions before fixture injection use genuine parser state.',uiOnly:'Long Unicode diagnostics and unknown bag baseline replace only this isolated window\'s midgard:update payloads after pausing synthetic sources. getState/parser data is not replaced. These assertions prove renderer behavior and geometry, not parsing.',safety:'Fresh MIDGARD_USER_DATA profile, generated files only, --mute-audio plus muted/zero-volume preferences. No real user profile, application instance or game Replay is accessed.'}};
  await writeFile(path.join(output,'hotfix-live-ui-report.json'),JSON.stringify(report,null,2));
  console.log(JSON.stringify({output,passed:checks.length,rendererErrors:rendererErrors.length,geometryChecks:geometry.length,screenshots:screenshots.length,unicodeTraversals:fieldTraversals.length},null,2));
}catch(error){
  await writeFile(path.join(output,'failure.json'),JSON.stringify({phase,error:String(error),stack:error.stack,checks,rendererErrors,geometry,fieldTraversals,snapshots},null,2));
  try{await saveScreenshot('failure');}catch{}
  throw error;
}finally{
  try{await app?.evaluate(({BaseWindow})=>{const contents=BaseWindow.getAllWindows()[0]?.contentView.children[0]?.webContents;if(contents?.__hotfixQaOriginalSend){contents.send=contents.__hotfixQaOriginalSend;delete contents.__hotfixQaOriginalSend;delete contents.__hotfixQaFixture;}});}catch{}
  await app?.close();
}
