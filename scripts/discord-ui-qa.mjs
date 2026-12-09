import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtempDisposable, readFile, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {setTimeout as delay} from 'node:timers/promises';
import electron from 'electron';
import {adventureNames, adventurePlayers, seedLiveAdventure} from './live-adventure-fixtures.mjs';
import {ownDeath, status} from './assistance-fixtures.mjs';

const endpoint = new URL(['api', 'webhooks', '1', 'synthetic-discord-transport-test'].join('/'), 'https://discord.com').href;
async function until(check,description) {
  const end=Date.now()+35000;
  do {const result=await check();if(result)return result;await delay(100);} while(Date.now()<end);
  throw Error(description);
}

async function exercise(profile, file, updated, secondRun) {
  const {app,webContents}=electron;
  await app.whenReady();
  const view=await until(()=>webContents.getAllWebContents().find(w=>/\/dist\/index\.html/i.test(w.getURL()) && !w.isLoading()),'Main view unavailable');
  const evaluate=(fn,...args)=>view.executeJavaScript('('+fn.toString()+')(...'+JSON.stringify(args)+')',true);
  const settings=()=>evaluate(()=>window.midgard.getDiscordSettings());
  await until(()=>evaluate(async()=>window.midgard && (await window.midgard.getState()).live.streams.filter(s=>s.summary).length===3),'Replay streams unavailable');
  const click=async(text,root='body')=>{
    await until(()=>evaluate((text,root)=>{
      const button=[...document.querySelectorAll(root+' button')].find(b=>b.textContent.trim()===text&&!b.disabled);
      if(button)button.click();return !!button;
    },text,root),'Button unavailable: '+text);
  };
  const toggle=async(text)=>await until(()=>evaluate(text=>{
    const input=[...document.querySelectorAll('.discord-settings label')].find(l=>l.textContent.trim()===text)?.querySelector('input');
    if(!input||input.disabled)return false;input.click();return true;
  },text),'Checkbox unavailable: '+text);
  await click('Bildirim ayarları');
  await evaluate(()=>document.querySelector('.discord-settings summary').click());
  const messages=async()=>(await readFile(path.join(profile,'test-messages.ndjson'),'utf8')).split('\n').filter(Boolean).map(line=>JSON.parse(line));

  if(!secondRun){
    assert.deepEqual(await settings().then(s=>[s.enabled,s.hasWebhook]),[false,false]);
    await until(()=>evaluate(()=>document.querySelector('.discord-settings input[type=password]')?.disabled===false),'Settings unavailable');
    const intervals=await evaluate(()=>[...document.querySelectorAll('.discord-settings select option')].map(o=>o.textContent));
    assert.deepEqual(intervals,['3 dakika','5 dakika','10 dakika','15 dakika']);
    await evaluate(url=>{
      const input=document.querySelector('.discord-settings input[type=password]');
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,url);
      input.dispatchEvent(new Event('input',{bubbles:true}));
    },endpoint);
    await click('Adresi kaydet','.discord-settings');
    await until(async()=>{const s=await settings();return s.hasWebhook;},'Webhook was not stored');
    assert.equal(await evaluate(()=>document.querySelector('.discord-settings input[type=password]').value),'');
    await click('Test Bildirimi Gönder','.discord-settings');
    await until(()=>evaluate(()=>document.querySelector('.discord-settings [role=status]')?.textContent.includes('Discord’a ulaştı')),'Test did not reach transport');
    await toggle('Karakter ölümü');
    await toggle('Discord bildirimlerini etkinleştir');
    await until(async()=>{const s=await settings();return s.enabled&&s.kinds.death;},'Preferences not saved');
    await writeFile(file,await readFile(updated));
    await until(async()=>(await messages()).length>=2,'Live death was not delivered');
    await evaluate(()=>window.midgard.refreshLive());
    const sent=await messages();
    assert.equal(sent.length,2);assert.equal(sent[1].content,adventureNames[0]+' öldü.');
    assert.deepEqual(sent[1].allowed_mentions,{parse:[]});
  } else {
    const s=await settings();
    assert.ok(s.enabled&&s.hasWebhook&&s.kinds.death&&!s.kinds['base-level']);
    assert.deepEqual(Object.keys(s).sort(),['digestMinutes','enabled','hasWebhook','itemRules','kinds']);
    assert.equal((await messages()).length,2);
    await click('Test Bildirimi Gönder','.discord-settings');
    await until(async()=>(await messages()).length===3,'Restored webhook failed');
    await click('Adresi kaldır','.discord-settings');
    await until(async()=>!(await settings()).hasWebhook,'Removal failed');
  }
  app.quit();
}

async function run() {
  await using scratch=await mkdtempDisposable(path.join(tmpdir(),'midgard-discord-'));
  const fixture=await seedLiveAdventure(scratch.path,{experience:true,openStream:true});
  const file=fixture.files[0],initial=await readFile(file);
  const updated=path.join(scratch.path,'new-replay.rrf');
  await fixture.append(0,[status(11,12),ownDeath(adventurePlayers[0])],Math.max(...fixture.entries[0].map(e=>e.time))+2000);
  await writeFile(updated,await readFile(file));await writeFile(file,initial);
  const requests=path.join(fixture.profile,'test-messages.ndjson');
  await writeFile(requests,'');
  // Replace only the transport before loading the production Electron main process.
  const wrapper=path.join(scratch.path,'offline-app.cjs');
  await writeFile(wrapper,`
    global.fetch = async (url, options) => {
      if (url !== ${JSON.stringify(endpoint+'?wait=true')}) throw Error('Unexpected destination');
      require('node:fs').appendFileSync(${JSON.stringify(requests)}, options.body + '\\n');
      return Response.json({id:'synthetic'});
    };
    require(${JSON.stringify(path.resolve('dist-electron/main.cjs'))});
    import(${JSON.stringify(import.meta.url)}).catch(error=>{console.error(error);require('electron').app.exit(1);});
  `);
  async function launch(secondRun) {
    const env={...process.env,MIDGARD_USER_DATA:fixture.profile,DISCORD_QA_ARGS:JSON.stringify([fixture.profile,file,updated,secondRun])};
    delete env.ELECTRON_RUN_AS_NODE;delete env.MIDGARD_DEV_URL;
    const flags=process.argv.slice(2).filter(arg=>['--no-sandbox','--headless'].includes(arg));
    const child=spawn(electron,[wrapper,...flags,'--user-data-dir='+fixture.profile,'--disable-gpu','--mute-audio','--replace-live-sources',
      ...fixture.files.map(f=>'--live-file='+f)],{env,windowsHide:true,stdio:'inherit'});
    const exit=new Promise((resolve,reject)=>{child.once('exit',resolve);child.once('error',reject);});
    try {assert.equal(await Promise.race([exit,delay(90000,'timeout',{ref:false})]),0);}
    finally {if(child.exitCode===null){child.kill();await exit;}}
  }
  await launch(false);
  const db=new DatabaseSync(fixture.database,{readOnly:true});
  try {
    const row=db.prepare("SELECT value_json FROM expansion_settings WHERE key='discord-webhook-v1'").get();
    assert.ok(JSON.parse(row.value_json).ciphertext);
    assert.equal(row.value_json.includes('synthetic-discord-transport-test'),false);
  } finally {db.close();}
  await launch(true);
  console.log('Passed: settings UI, OS encryption, explicit test, live death filtering, duplicate suppression, relaunch and removal.');
}
if(process.versions.electron) await exercise(...JSON.parse(process.env.DISCORD_QA_ARGS));
else await run();
