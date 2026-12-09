import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {DiscordPreferences, webhookUrl} from '../electron/discord-settings';
import {DiscordDelivery} from '../electron/discord-delivery';
import {TeamDigest} from '../electron/discord-digest';
import type {BagPickup} from '../src/shared/auto-farm';
import {DiscordEvents} from '../electron/discord-events';
import {emptySummary} from '../src/parser/analysis';
import type {ParsedReplay, ReplayEvent} from '../src/parser/types';
import {defaultDiscordSettings} from '../src/shared/discord';

const url = new URL(['api', 'webhooks', '1', 'test-only-placeholder'].join('/'), 'https://discord.com').href;
const noop=()=>{};
function fixture() {
  const db=new Map<string,unknown>();
  const store={getSetting:(k:string)=>db.get(k),setSetting:(k:string,v:unknown)=>{db.set(k,v);}};
  const crypto={isAsyncEncryptionAvailable:async()=>true,getSelectedStorageBackend:()=>'gnome_libsecret',
    encryptStringAsync:vi.fn(async (_s:string)=>Buffer.from('simulated ciphertext')),
    decryptStringAsync:vi.fn(async (_b:Buffer)=>({result:url}))};
  const prefs=new DiscordPreferences(store,crypto);
  return {db,store,crypto,prefs};
}

describe('Discord configuration',()=>{
  it('starts silent, stores only encrypted bytes and returns only nonsecret settings',async()=>{
    const {store,db,crypto,prefs}=fixture();
    expect(prefs.settings).toEqual(defaultDiscordSettings());
    await prefs.update({webhook:url,kinds:{death:true}},noop);
    const enabled=await prefs.update({enabled:true},noop);
    expect(JSON.stringify([...db.values()])).not.toContain('test-only');
    expect(JSON.stringify(enabled)).not.toContain('webhooks');
    expect(crypto.encryptStringAsync).toHaveBeenCalledWith(url);
    const restored=new DiscordPreferences(store,crypto);
    expect(restored.settings).toEqual(enabled);
    expect(await restored.endpoint()).toBe(url);
    expect(restored.allows('death')).toBe(true);
    expect(restored.allows('card')).toBe(false);
    expect(await restored.update({webhook:null},noop)).toMatchObject({enabled:false,hasWebhook:false});
  });
  it('uses item overrides independently of local sounds and restores a shared choice after reset',async()=>{
    const {prefs,store,crypto}=fixture();
    await prefs.update({webhook:url,enabled:true,kinds:{card:true,'selected-item':true}},noop);
    expect(prefs.pickupKind('ordinary',611,false)).toBeNull();
    await prefs.update({itemRule:{itemId:611,enabled:true}},noop);
    expect(prefs.pickupKind('ordinary',611,false)).toBe('selected-item');
    expect(prefs.pickupKind('ordinary',645,false)).toBeNull();
    await prefs.update({itemRule:{itemId:4317,enabled:false}},noop);
    expect(prefs.pickupKind('card',4317,true)).toBeNull();
    expect(new DiscordPreferences(store,crypto).allows('card',4317)).toBe(false);
    await prefs.update({itemRule:{itemId:4317,enabled:null}},noop);
    expect(prefs.pickupKind('card',4317,true)).toBe('card');
    await prefs.update({enabled:false},noop);
    expect(prefs.pickupKind('ordinary',611,true)).toBeNull();
    await expect(prefs.update({itemRule:{itemId:-1,enabled:true}},noop)).rejects.toThrow();
  });
  it('requires at least three minutes, restores interval settings and honors exclusions in the all-team scope',async()=>{
    const {prefs,store,crypto}=fixture();
    expect(prefs.digestMinutes).toBe(3);
    for(const minutes of [0,2,3.5,Infinity,'3'])await expect(prefs.update({digestMinutes:minutes as 3},noop)).rejects.toThrow();
    await prefs.update({webhook:url,enabled:true,digestMinutes:10,kinds:{'team-loot':true}},noop);
    expect(new DiscordPreferences(store,crypto).digestMinutes).toBe(10);
    expect(prefs.pickupKind('ordinary',611,false)).toBe('team-loot');
    await prefs.update({itemRule:{itemId:611,enabled:false}},noop);
    expect(prefs.pickupKind('ordinary',611,true)).toBeNull();
  });
  it('rejects insecure destinations, invalid patches and plaintext fallback without changing saved settings',async()=>{
    const {db,prefs,crypto}=fixture();
    for(const invalid of [url.replace('https:','http:'),url.replace('discord.com','discord.com.example'),
      url.replace('discord.com','bad@discord.com'),url+'?token=oops',url+'/messages/1',url+'#bad'])
      expect(()=>webhookUrl(invalid)).toThrow('Geçerli');
    await expect(prefs.update({enabled:true},noop)).rejects.toThrow('Önce');
    await expect(prefs.update({kinds:{death:1} as never},noop)).rejects.toThrow('geçersiz');
    crypto.isAsyncEncryptionAvailable=async()=>false;
    await expect(prefs.update({webhook:url},noop)).rejects.toThrow('güvenli');
    expect(crypto.encryptStringAsync).not.toHaveBeenCalled();
    expect(db.size).toBe(0);
  });
  it('merges overlapping saves and keeps committed state on disk failure',async()=>{
    const {store,prefs}=fixture();
    await Promise.all([prefs.update({webhook:url},noop),prefs.update({enabled:true,kinds:{map:true}},noop)]);
    store.setSetting=()=>{throw Error('disk');};
    await expect(prefs.update({webhook:null},noop)).rejects.toThrow();
    expect(prefs.allows('map')).toBe(true);
  });
});

describe('Discord delivery',()=>{
  beforeEach(()=>vi.useFakeTimers());
  afterEach(()=>vi.useRealTimers());
  async function setup() {
    const {prefs}=fixture();
    await prefs.update({webhook:url,enabled:true,kinds:{death:true}},noop);
    const request=vi.fn<typeof fetch>().mockImplementation(async()=>new Response(null,{status:204}));
    const delivery=new DiscordDelivery(prefs,request);
    const changed=(destination:boolean)=>delivery.settingsChanged(destination);
    return {delivery,request,prefs,changed};
  }
  const alpha={key:'recorded:1:Alpha',name:'Alpha'},beta={key:'recorded:2:Beta',name:'Beta'};
  const loot=(id:string,itemId=611,quantity=1,itemName='Magnifier'):BagPickup=>({id,itemId,quantity,itemName,category:'ordinary'});
  it('sends an urgent death during the collection window and then a single priced team report',async()=>{
    const {prefs}=fixture();
    await prefs.update({webhook:url,enabled:true,kinds:{death:true,'team-loot':true,map:true}},noop);
    const prices=new Map([[611,20],[99,0]]);
    const request=vi.fn<typeof fetch>().mockImplementation(async()=>new Response(null,{status:204}));
    const delivery=new DiscordDelivery(prefs,request,{prices:()=>prices,language:()=>'tr'});
    const pickup=loot('a',611,2);
    delivery.pickup(alpha,'team-loot',pickup);delivery.pickup(alpha,'team-loot',pickup);
    delivery.pickup(alpha,'team-loot',loot('b',611,3));delivery.pickup(beta,'team-loot',loot('c',611,4));
    delivery.pickup(beta,'team-loot',loot('d',123,7,'Spore'));delivery.pickup(beta,'team-loot',loot('e',99,2,'Free'));
    delivery.map(alpha,'payon');delivery.map(alpha,'geffen');
    await vi.advanceTimersByTimeAsync(60000);delivery.enqueue('death','Alpha öldü.');
    await vi.advanceTimersByTimeAsync(1);expect(request).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String(request.mock.calls[0][1]?.body)).content).toBe('Alpha öldü.');
    prices.set(611,100);
    await vi.advanceTimersByTimeAsync(119998);expect(request).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);expect(request).toHaveBeenCalledTimes(2);
    const body=JSON.parse(String(request.mock.calls[1][1]?.body)),embed=body.embeds[0];
    expect(body).not.toHaveProperty('flags');expect(body.allowed_mentions).toEqual({parse:[]});
    expect(embed.description).toContain('18 adet');expect(embed.description).toContain('900 Zeny');expect(embed.description).toContain('7 adet');
    expect(embed.description).toContain('Magnifier × **9**');
    expect(embed.fields.map((f:{name:string})=>f.name)).toEqual(['Alpha','Beta']);
    expect(embed.fields[0].value).toContain('Magnifier × **5**');expect(embed.fields[0].value).toContain('2 geçiş · son geffen');
    await vi.advanceTimersByTimeAsync(600000);expect(request).toHaveBeenCalledTimes(2);delivery.close();
  });
  it('applies late corrections and removes disabled items, destinations and empty reports',async()=>{
    const {delivery,prefs,changed,request}=await setup();
    await prefs.update({kinds:{'selected-item':true}},changed);
    delivery.pickup(alpha,'selected-item',loot('transfer'));delivery.correct(alpha.key,'transfer');
    delivery.pickup(alpha,'selected-item',loot('disabled',501));await prefs.update({itemRule:{itemId:501,enabled:false}},changed);
    await vi.advanceTimersByTimeAsync(180000);expect(request).not.toHaveBeenCalled();
    delivery.pickup(alpha,'selected-item',loot('old'));await prefs.update({webhook:url},changed);
    await vi.advanceTimersByTimeAsync(180000);expect(request).not.toHaveBeenCalled();
    delivery.pickup(alpha,'selected-item',loot('new'));delivery.close();
    await vi.advanceTimersByTimeAsync(180000);expect(request).not.toHaveBeenCalled();
  });
  it('keeps late reports three minutes apart after throttling, gives an urgent event priority and skips empty periods',async()=>{
    const {delivery,prefs,changed,request}=await setup();
    await prefs.update({kinds:{'team-loot':true}},changed);
    delivery.pickup(alpha,'team-loot',loot('first'));
    request.mockResolvedValueOnce(Response.json({retry_after:100},{status:429}));
    await vi.advanceTimersByTimeAsync(180000);
    delivery.pickup(beta,'team-loot',loot('second',611,3));delivery.enqueue('death','urgent');
    await vi.advanceTimersByTimeAsync(100002);
    const bodies=()=>request.mock.calls.map(c=>JSON.parse(String(c[1]?.body)));
    expect(bodies().map(b=>b.content??b.embeds[0].fields[0].name)).toEqual(['Alpha','urgent','Alpha']);
    await vi.advanceTimersByTimeAsync(179990);expect(request).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(12);expect(bodies().at(-1).embeds[0].fields[0].name).toBe('Beta');
    delivery.close();
  });
  it('moves a pending deadline when the user chooses a longer interval',async()=>{
    const {delivery,prefs,changed,request}=await setup();await prefs.update({kinds:{map:true}},changed);
    delivery.map(alpha,'geffen');await vi.advanceTimersByTimeAsync(120000);
    await prefs.update({digestMinutes:5},changed);await vi.advanceTimersByTimeAsync(179999);
    expect(request).not.toHaveBeenCalled();await vi.advanceTimersByTimeAsync(1);expect(request).toHaveBeenCalledTimes(1);
    delivery.close();
  });
  it('uses the current selection of each character before posting a pending pickup',async()=>{
    const {prefs}=fixture(),selected=new Set(['profile-A','profile-B']);
    await prefs.update({webhook:url,enabled:true,kinds:{'selected-item':true}},noop);
    const request=vi.fn<typeof fetch>().mockResolvedValue(new Response(null,{status:204}));
    const delivery=new DiscordDelivery(prefs,request,{prices:()=>new Map(),language:()=>'tr',
      itemFilterFor:key=>(category,id)=>prefs.pickupKind(category,id,selected.has(key))!==null});
    delivery.pickup({...alpha,preferenceKey:'profile-A'},'selected-item',loot('a'));
    delivery.pickup({...beta,preferenceKey:'profile-B'},'selected-item',loot('b'));
    selected.delete('profile-A');delivery.settingsChanged(false);
    await vi.advanceTimersByTimeAsync(180000);
    const body=JSON.parse(String(request.mock.calls[0][1]?.body));
    expect(body.embeds[0].fields.map((f:{name:string})=>f.name)).toEqual(['Beta']);
    expect(body.embeds[0].description).toContain('Ekip toplamı** · 1 adet');
    delivery.close();
  });
  it('fits a single Discord embed for large parties and counts every hidden line in its totals',()=>{
    const digest=new TeamDigest();
    for(let c=0;c<30;c++)for(let i=0;i<80;i++){
      digest.addPickup({key:String(c),name:'💰'.repeat(80)+c},'team-loot',loot(c+'-'+i,100+i,1,'*'.repeat(80)));
    }
    const embed=digest.embed(Date.now(),new Map(),'en');
    expect(embed.description).toContain('2,400 items');expect(embed.description).toContain('18 more characters');
    expect(embed.fields.length).toBeLessThanOrEqual(25);
    expect(embed.fields.every(f=>f.name.length<=256&&f.value.length<=1024)).toBe(true);
    expect(embed.title.length+embed.description.length+embed.footer.text.length+
      embed.fields.reduce((n,f)=>n+f.name.length+f.value.length,0)).toBeLessThanOrEqual(6000);
  });
  it('filters before sending, allows explicit tests while disabled, and sends only message text',async()=>{
    const {delivery,request,prefs,changed}=await setup();
    delivery.enqueue('job-level','forbidden');
    delivery.enqueue('death','AGEL öldü.');
    expect(request).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(request).toHaveBeenCalledTimes(1);
    const [to,options]=request.mock.calls[0];
    expect(to).toBe(url+'?wait=true');
    expect(options?.redirect).toBe('error');
    expect(JSON.parse(String(options?.body))).toEqual({content:'AGEL öldü.',flags:4,allowed_mentions:{parse:[]}});
    await prefs.update({enabled:false},changed);
    delivery.enqueue('death','silent');
    const test=delivery.test('test');
    await vi.advanceTimersByTimeAsync(1);await test;
    expect(request).toHaveBeenCalledTimes(2);
    delivery.close();
  });
  it('serializes requests, respects fractional retry_after and waits for the bucket reset',async()=>{
    const {delivery,request}=await setup();
    request.mockResolvedValueOnce(Response.json({retry_after:2.5,global:true},{status:429,headers:{'Retry-After':'1'}}))
      .mockResolvedValueOnce(new Response(null,{status:204,headers:{'x-ratelimit-remaining':'0','x-ratelimit-reset-after':'1.5'}}));
    delivery.enqueue('death','one');
    const test=delivery.test('two');
    await vi.advanceTimersByTimeAsync(2499);
    expect(request).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1500);
    expect(request).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(2);await test;
    expect(request.mock.calls.map(c=>JSON.parse(String(c[1]?.body)).content)).toEqual(['one','one','two']);
    delivery.close();
  });
  it('discards disabled or rotated queued events while rate limited',async()=>{
    const {delivery,request,prefs,changed}=await setup();
    await prefs.update({kinds:{'job-level':true}},changed);
    request.mockResolvedValueOnce(Response.json({retry_after:5},{status:429}));
    delivery.enqueue('death','one');delivery.enqueue('job-level','two');
    await vi.advanceTimersByTimeAsync(1);
    await prefs.update({kinds:{death:false}},changed);
    await prefs.update({kinds:{death:true}},changed);
    await vi.advanceTimersByTimeAsync(5100);
    expect(request.mock.calls.map(c=>JSON.parse(String(c[1]?.body)).content)).toEqual(['one','two']);
    delivery.enqueue('death','old destination');
    await prefs.update({webhook:url},changed);
    await vi.advanceTimersByTimeAsync(1);
    expect(request).toHaveBeenCalledTimes(2);
    delivery.close();
  });
  it('stops on revoked webhook and retries no ambiguous delivery after an offline error',async()=>{
    const {delivery,request,prefs,changed}=await setup();
    request.mockRejectedValueOnce(Error(url));
    const failed=expect(delivery.test('test')).rejects.toThrow('Discord’a ulaşılamadı');
    await vi.advanceTimersByTimeAsync(16_000);await failed;
    expect(request).toHaveBeenCalledTimes(1);
    request.mockResolvedValueOnce(new Response(null,{status:404}));
    delivery.enqueue('death','revoked');
    await vi.advanceTimersByTimeAsync(1);
    await expect(delivery.test('test')).rejects.toThrow('reddetti');
    delivery.enqueue('death','no repeat');
    expect(request).toHaveBeenCalledTimes(2);
    await prefs.update({webhook:url},changed);
    delivery.enqueue('death','replacement');
    await vi.advanceTimersByTimeAsync(1);
    expect(request).toHaveBeenCalledTimes(3);delivery.close();
  });
  it('bounds pending notifications, expires stale events and stops requests on shutdown',async()=>{
    const {delivery,request}=await setup();
    request.mockResolvedValueOnce(Response.json({retry_after:200},{status:429}));
    for(let i=0;i<70;i++)delivery.enqueue('death','one');
    await expect(delivery.test('overflow')).rejects.toThrow('dolu');
    await vi.advanceTimersByTimeAsync(201_000);
    expect(request).toHaveBeenCalledTimes(1);
    const pending=expect(delivery.test('closing')).rejects.toThrow('iptal');
    delivery.close();await pending;
  });
});

describe('Discord live observation',()=>{
  it('skips historical, duplicate and foreign events across mirrored files and disabled periods',()=>{
    const detector=new DiscordEvents(),send=vi.fn();
    const sink={instant:send,map:vi.fn(),pickup:(p:BagPickup)=>send(p.category)};
    const dead=(n:number,target=42):ReplayEvent=>({id:'p'+n,timestamp:100,timedPacketOrder:n,eventType:'player-death',confidence:'certain',targetId:target});
    const read=(packetCount:number,events:ReplayEvent[]):ParsedReplay=>({summary:{...emptySummary(),startedAt:'2026-11-20T12:00:00',playerId:42},events,packetCount,status:'supported'} as ParsedReplay);
    const a={streamId:'a',recordingId:'R'}, b={...a,streamId:'b'};
    const card={id:'verified',category:'card' as const,itemId:4317,itemName:'Mobster Card',quantity:1};
    detector.observe(read(5,[dead(5)]),a,[],'AGEL');
    detector.observe(read(5,[dead(5)]),b,[],'AGEL',sink);
    detector.observe(read(6,[dead(6)]),a,[],'AGEL');
    const added=read(9,[dead(5),dead(6),dead(7,100),dead(8),{...dead(9),eventType:'disconnect'}]);
    detector.observe(added,a,[card],'AGEL',sink);
    detector.observe(added,b,[card],'AGEL',sink);
    detector.observe(read(20,[dead(11)]),{...a,initial:true},[],'AGEL',sink);
    expect(send.mock.calls.map(c=>c[0])).toEqual(['death','disconnect','card']);
    detector.remove('a');detector.remove('b');
    detector.observe(added,a,[card],'AGEL',sink);
    expect(send).toHaveBeenCalledTimes(3);
  });
});
