import type {DiscordLootKind} from '../src/shared/discord';
import type {BagPickup} from '../src/shared/auto-farm';
import type {Language} from '../src/i18n/locale';
import type {DiscordPreferences} from './discord-settings';
import {TeamDigest,type DigestOwner,type ItemFilterFor} from './discord-digest';

export type InstantKind='death'|'disconnect'|'base-level'|'job-level';
interface Immediate {
  kind:InstantKind|'test';
  content:string;
  expires:number;
  finish?:(problem?:string)=>void;
}
interface Report {kind:'report';digest:TeamDigest;end:number}
type Message=Immediate|Report;
interface ReportContext {prices:()=>ReadonlyMap<number,number|null>;language:()=>Language;itemFilterFor?:ItemFilterFor}
const maxQueue=64,lifetime=120_000;
const cancelled='Discord gönderimi iptal edildi.';
const expired='Bildirim bekleme süresi doldu.';
const unavailable='Discord’a ulaşılamadı. Bağlantınızı kontrol edin.';
const badWebhook='Discord webhook adresini reddetti. Adresi kontrol edip yeniden kaydedin.';
function milliseconds(value:unknown){
  if((typeof value!=='number'&&typeof value!=='string')||value==='')return 0;
  const seconds=Number(value);
  return Number.isFinite(seconds)&&seconds>0?Math.ceil(seconds*1000):0;
}

/** One rate-limited connection. Urgent messages can wake a sleeping report timer. */
export class DiscordDelivery {
  private queue:Immediate[]=[];
  private pending?:TeamDigest;
  private retryReport?:Report;
  private lastReportAt=-Infinity;
  private timer?:ReturnType<typeof setTimeout>;
  private wakeAt=Infinity;
  private active?:{message:Message;controller:AbortController};
  private blockedUntil=0;
  private rejected=false;
  private closed=false;
  constructor(private prefs:Pick<DiscordPreferences,'allows'|'endpoint'|'digestMinutes'>,private request:typeof fetch=fetch,
    private context:ReportContext={prices:()=>new Map(),language:()=>'tr'}){}

  enqueue(kind:InstantKind,content:string){this.add({kind,content,expires:Date.now()+lifetime});}
  test(content:string){
    return new Promise<void>((resolve,reject)=>this.add({kind:'test',content,expires:Date.now()+lifetime,
      finish:problem=>problem?reject(new Error(problem)):resolve()}));
  }
  pickup(owner:DigestOwner,kind:DiscordLootKind,item:BagPickup){
    if(this.closed||this.rejected||!this.prefs.allows(kind,item.itemId))return;
    (this.pending??=new TeamDigest()).addPickup(owner,kind,item);
    this.schedule();
  }
  map(owner:DigestOwner,map:string){
    if(this.closed||this.rejected||!this.prefs.allows('map'))return;
    (this.pending??=new TeamDigest()).addMap(owner,map);
    this.schedule();
  }
  correct(ownerKey:string,id:string){
    this.pending?.correct(ownerKey,id);
    this.retryReport?.digest.correct(ownerKey,id);
    if(this.active?.message.kind==='report')this.active.message.digest.correct(ownerKey,id);
  }
  private add(message:Immediate){
    if(this.closed||!this.prefs.allows(message.kind)){message.finish?.(cancelled);return;}
    if(this.rejected){message.finish?.(badWebhook);return;}
    if(this.queue.length>=maxQueue){message.finish?.('Discord bildirim kuyruğu dolu.');return;}
    this.queue.push(message);this.schedule();
  }
  private keepDigest(digest:TeamDigest){
    return digest.prune((kind,id)=>this.prefs.allows(kind,id),this.context.itemFilterFor);
  }
  private keep(message:Message){
    return message.kind==='report'?this.keepDigest(message.digest):this.prefs.allows(message.kind);
  }
  settingsChanged(destinationChanged:boolean){
    if(destinationChanged)this.rejected=false;
    const keep=(message:Message)=>!this.closed&&!destinationChanged&&this.keep(message);
    this.queue=this.queue.filter(message=>{if(keep(message))return true;message.finish?.(cancelled);return false;});
    if(this.pending&&(this.closed||destinationChanged||!this.keepDigest(this.pending)))this.pending=undefined;
    if(this.retryReport&&!keep(this.retryReport))this.retryReport=undefined;
    if(this.active&&!keep(this.active.message))this.active.controller.abort();
    clearTimeout(this.timer);this.timer=undefined;this.schedule();
  }
  close(){this.closed=true;this.settingsChanged(true);}
  private reportDue(){
    if(this.retryReport)return this.blockedUntil;
    if(!this.pending)return Infinity;
    const interval=this.prefs.digestMinutes*60000;
    return Math.max(this.pending.start,this.lastReportAt)+interval;
  }
  private schedule(){
    if(this.closed||this.active)return;
    const at=this.queue.length?Math.min(this.blockedUntil,this.queue[0].expires):Math.max(this.blockedUntil,this.reportDue());
    if(!Number.isFinite(at)||(this.timer&&this.wakeAt<=at))return;
    clearTimeout(this.timer);this.wakeAt=at;
    this.timer=setTimeout(()=>{this.timer=undefined;void this.run();},Math.min(0x7fffffff,Math.max(0,at-Date.now())));
  }
  private take(now:number):Message|undefined{
    if(this.queue.length)return this.queue.shift();
    if(now<this.reportDue()||now<this.blockedUntil)return;
    if(this.retryReport){const report=this.retryReport;this.retryReport=undefined;return report;}
    if(!this.pending)return;
    const report:Report={kind:'report',digest:this.pending,end:now};this.pending=undefined;return report;
  }
  private async run(){
    const message=this.take(Date.now());
    if(!message){this.schedule();return;}
    const finish=message.kind==='report'?undefined:message.finish;
    const controller=new AbortController();
    this.active={message,controller};
    const timeout=setTimeout(()=>controller.abort(),10_000);
    let attempted=false;
    try{
      if(message.kind!=='report'&&message.expires<=Date.now()){finish?.(expired);return;}
      if(!this.keep(message)){finish?.(cancelled);return;}
      if(this.rejected){finish?.(badWebhook);return;}
      if(Date.now()<this.blockedUntil){
        if(message.kind==='report')this.retryReport=message;else this.queue.unshift(message);
        return;
      }
      let url:string;
      try{url=await this.prefs.endpoint();}
      catch{finish?.('Webhook güvenli depodan okunamadı. Adresi yeniden kaydedin.');return;}
      if(controller.signal.aborted||!this.keep(message)){finish?.(cancelled);return;}
      const body=message.kind==='report'
        ?{embeds:[message.digest.embed(message.end,this.context.prices(),this.context.language())]}
        :{content:message.content,flags:4};
      attempted=true;
      const response=await this.request(url+'?wait=true',{method:'POST',redirect:'error',credentials:'omit',signal:controller.signal,
        headers:{'Content-Type':'application/json'},body:JSON.stringify({...body,allowed_mentions:{parse:[]}})});
      const reset=milliseconds(response.headers.get('x-ratelimit-reset-after'));
      if(response.headers.get('x-ratelimit-remaining')==='0')this.blockedUntil=Math.max(this.blockedUntil,Date.now()+(reset||1000));
      if(response.status===429){
        attempted=false;
        const header=milliseconds(response.headers.get('retry-after')),data=await response.json().catch(()=>null);
        this.blockedUntil=Math.max(this.blockedUntil,Date.now()+(Math.max(header,milliseconds(data?.retry_after),reset)||1000));
        if(!controller.signal.aborted&&this.keep(message)){
          if(message.kind==='report')this.retryReport=message;else this.queue.unshift(message);
        }else finish?.(cancelled);
        return;
      }
      void response.body?.cancel().catch(()=>{});
      if(controller.signal.aborted){finish?.(cancelled);return;}
      if(response.ok){finish?.();return;}
      if(response.status===401||response.status===403||response.status===404){
        this.rejected=true;this.pending=undefined;this.retryReport=undefined;finish?.(badWebhook);
      }else{this.blockedUntil=Math.max(this.blockedUntil,Date.now()+15_000);finish?.(unavailable);}
    }catch{
      this.blockedUntil=Math.max(this.blockedUntil,Date.now()+15_000);finish?.(unavailable);
    }finally{
      if(message.kind==='report'&&attempted)this.lastReportAt=Date.now();
      clearTimeout(timeout);this.active=undefined;this.schedule();
    }
  }
}
