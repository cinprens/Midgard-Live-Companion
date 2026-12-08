import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {DiscordPreferences, webhookUrl} from '../electron/discord-settings';
import {DiscordDelivery} from '../electron/discord-delivery';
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
  it('filters before sending, allows explicit tests while disabled, and sends only message text',async()=>{
    const {delivery,request,prefs,changed}=await setup();
    delivery.enqueue('card','forbidden');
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
    await prefs.update({kinds:{card:true}},changed);
    request.mockResolvedValueOnce(Response.json({retry_after:5},{status:429}));
    delivery.enqueue('death','one');delivery.enqueue('card','two');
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
    const dead=(n:number,target=42):ReplayEvent=>({id:'p'+n,timestamp:100,timedPacketOrder:n,eventType:'player-death',confidence:'certain',targetId:target});
    const read=(packetCount:number,events:ReplayEvent[]):ParsedReplay=>({summary:{...emptySummary(),startedAt:'2026-11-20T12:00:00',playerId:42},events,packetCount,status:'supported'} as ParsedReplay);
    const a={streamId:'a',recordingId:'R'}, b={...a,streamId:'b'};
    const card={id:'verified',category:'card' as const,itemId:4317,itemName:'Mobster Card',quantity:1};
    detector.observe(read(5,[dead(5)]),a,[],'AGEL');
    detector.observe(read(5,[dead(5)]),b,[],'AGEL',send);
    detector.observe(read(6,[dead(6)]),a,[],'AGEL');
    const added=read(9,[dead(5),dead(6),dead(7,100),dead(8),{...dead(9),eventType:'disconnect'}]);
    detector.observe(added,a,[card],'AGEL',send);
    detector.observe(added,b,[card],'AGEL',send);
    detector.observe(read(20,[dead(11)]),{...a,initial:true},[],'AGEL',send);
    expect(send.mock.calls.map(c=>c[0])).toEqual(['death','disconnect','card']);
    detector.remove('a');detector.remove('b');
    detector.observe(added,a,[card],'AGEL',send);
    expect(send).toHaveBeenCalledTimes(3);
  });
});
