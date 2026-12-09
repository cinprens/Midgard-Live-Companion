import {afterEach} from 'vitest';
import {DatabaseSync} from 'node:sqlite';
import {CompactAutoFarmStore,COMPACT_FARM_SCHEMA} from '../electron/compact-farm-store';
import {NotificationEngine,type NotificationSnapshot,type AlertPreferences,type NotificationEngineOptions} from '../src/domain/notifications';
import {emptySummary,type ParsedReplay,type ReplayEvent} from '../src/parser';

const open:DatabaseSync[]=[];
afterEach(()=>{for(const db of open.splice(0))db.close();});

/** Exercise the same SQLite commit boundary as the desktop host. Compact test ticks are 2s apart. */
export class BagReceiptFixture {
  private db=new DatabaseSync(':memory:');
  private farm:CompactAutoFarmStore;
  private recordings=new Map<string,string>();
  private starts=new Map<string,string>();
  constructor(private realMilliseconds=false){
    open.push(this.db);this.db.exec(COMPACT_FARM_SCHEMA);this.farm=new CompactAutoFarmStore(this.db);this.farm.setLocalItemNames(new Map([[603,'Old Blue Box'],[746,'Glass Bead']]));
  }
  read(snapshot:NotificationSnapshot,rare?:(id:number)=>'card'|'costume'|undefined){
    const owner=snapshot.playerId??null,name=snapshot.character,id=snapshot.streamId;
    let startedAt=this.starts.get(snapshot.recordingId);
    if(!startedAt){startedAt=new Date(Date.UTC(2026,0,1+this.starts.size)).toISOString();this.starts.set(snapshot.recordingId,startedAt);}
    const scale=this.realMilliseconds?1:2000;
    let edge=0;
    const occurrences=new Map<string,number>();
    const events=snapshot.events.map((event,i)=>{
      const timestamp=event.timestamp*scale;
      const raw={...event.rawData};
      const key=JSON.stringify([event.timestamp,event.itemId,event.amount,raw.slot]);
      raw.inventoryOccurrence=(occurrences.get(key)??0)+1;occurrences.set(key,Number(raw.inventoryOccurrence));
      const proof=raw.inventoryWeightProof as {weightTimestamp:number;confirmedAt:number}|undefined;
      if(proof)raw.inventoryWeightProof={...proof,receiptTimestamp:timestamp,weightTimestamp:timestamp+proof.weightTimestamp-event.timestamp,confirmedAt:timestamp+proof.confirmedAt-event.timestamp};
      edge=Math.max(edge,timestamp,proof&&!this.realMilliseconds?timestamp+proof.confirmedAt-event.timestamp+1:0);
      return {...event,timestamp,id:event.id??'packet-'+i,rawData:raw} as ReplayEvent;
    });
    const input={filename:id+'.rrf',status:'partial',packetCount:events.length,summary:{...emptySummary(),startedAt,characterName:name,playerId:owner,durationMs:edge},events:[...events,{id:'clock',eventType:'status',timestamp:edge}]} as ParsedReplay;
    if(snapshot.incremental)input.incremental={delta:true,sequence:1,recordingStart:false,eventCount:events.length};
    const reset=this.recordings.get(id)!==snapshot.recordingId || snapshot.reset;
    this.recordings.set(id,snapshot.recordingId);
    const pickups=this.farm.observe(input,{streamId:id,sourcePath:id+'.rrf',recordingId:snapshot.recordingId,hash:'fixture',bootstrap:reset,recordingReset:reset},{key:name,name,source:'recorded',playerId:owner},rare);
    return {...snapshot,pickups};
  }
  remove(id:string){this.recordings.delete(id);this.farm.suspend(id+'.rrf');}
}
export class BagNotificationFixture extends NotificationEngine {
  private ledger:BagReceiptFixture;
  constructor(prefs?:AlertPreferences,options?:NotificationEngineOptions,native=false){super(prefs,options);this.ledger=new BagReceiptFixture(native);}
  override observe(snapshot:NotificationSnapshot & {isRareItem?:(id:number)=>boolean}){
    return super.observe(this.ledger.read(snapshot,id=>snapshot.isRareItem?.(id)?'card':undefined));
  }
  override remove(id:string){this.ledger.remove(id);super.remove(id);}
}
