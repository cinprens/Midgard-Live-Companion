import type {LiveStreamState} from '../shared/types';
import type {AutoFarmPrice} from '../shared/auto-farm';

/** The last recorded state per owner. Same-account characters and mirrored recordings stay distinct. */
export function latestBags(streams:readonly LiveStreamState[]){
  const bags=new Map<string,LiveStreamState>();
  for(const stream of streams){
    const s=stream.summary;
    if(!s?.characterName || !s.playerId || !s.startedAt)continue;
    const key=JSON.stringify([s.playerId,s.characterName]);
    const previous=bags.get(key)?.summary;
    if(!previous || s.startedAt>previous.startedAt! || (s.startedAt===previous.startedAt &&
      (s.durationMs>previous.durationMs || (s.durationMs===previous.durationMs && stream.packetCount>(bags.get(key)?.packetCount??0)))))bags.set(key,stream);
  }
  return bags;
}
export function bagStock(bags:readonly LiveStreamState[],prices:readonly AutoFarmPrice[]) {
  const byId=new Map<number,{itemId:number;itemName:string;quantity:number;unitPrice:number|null}>();
  const amounts=new Map(prices.map(p=>[p.itemId,p.unitPrice]));
  let complete=0;
  for(const stream of bags){
    const inventory=stream.summary?.inventory;
    if(inventory===undefined)continue;
    complete++;
    for(const item of inventory){
      const row=byId.get(item.itemId);
      if(row)row.quantity+=item.amount;
      else byId.set(item.itemId,{itemId:item.itemId,itemName:item.itemName,quantity:item.amount,unitPrice:amounts.get(item.itemId)??null});
    }
  }
  const items=[...byId.values()].sort((a,b)=>a.itemName.localeCompare(b.itemName)||a.itemId-b.itemId);
  return {complete,items};
}
