import type {BagPickup} from '../src/shared/auto-farm';
import type {DiscordKind,DiscordLootKind} from '../src/shared/discord';
import type {Language} from '../src/i18n/locale';

export interface DigestOwner { key:string; name:string; preferenceKey?:string }
type Allows=(kind:DiscordKind,itemId?:number)=>boolean;
export type ItemFilterFor=(preferenceKey:string)=>(category:BagPickup['category'],itemId:number)=>boolean;
type Item={id:number;name:string;quantity:number;kind:DiscordLootKind;category:BagPickup['category'];preferenceKey:string};
type Member={name:string;items:Map<string,Item>;mapCount:number;lastMap:string};
type Correction={item:Item;quantity:number};
type ItemTotals=Map<number,{name:string;quantity:number}>;

function countItem(totals:ItemTotals,item:Item){
  const existing=totals.get(item.id);
  if(existing)existing.quantity+=item.quantity;
  else totals.set(item.id,{name:item.name,quantity:item.quantity});
}

function itemLines(totals:ItemTotals,budget:number,language:Language,num:(n:number)=>string){
  const sorted=[...totals.values()].sort((a,b)=>b.quantity-a.quantity||a.name.localeCompare(b.name,language));
  const lines:string[]=[];
  let remaining=budget;
  for(const item of sorted){
    const line=`• ${discordLabel(item.name)} × **${num(item.quantity)}**`;
    if(line.length+48>remaining)break;
    lines.push(line);remaining-=line.length+1;
  }
  const omitted=sorted.length-lines.length;
  if(omitted)lines.push(language==='en'?`… +${omitted} more item types`:`… +${omitted} eşya türü daha`);
  return lines;
}

export function discordLabel(value:string) {
  return Array.from(value.replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g,' ').trim()).slice(0,80).join('')
    .replace(/([\\*_`~|<>\[\]])/g,'\\$1');
}

/** Bounded detail in one embed. All admitted rows still contribute to the totals. */
export class TeamDigest {
  readonly start=Date.now();
  private members=new Map<string,Member>();
  // Mirrors the ledger's correction horizon (at most 4096 recent receipts per owner).
  private recent=new Map<string,Map<string,Correction>>();
  private member(owner:DigestOwner){
    let member=this.members.get(owner.key);
    if(!member){member={name:owner.name,items:new Map(),mapCount:0,lastMap:''};this.members.set(owner.key,member);}
    return member;
  }
  addPickup(owner:DigestOwner,kind:DiscordLootKind,pickup:BagPickup){
    const preferenceKey=owner.preferenceKey??owner.key;
    const member=this.member(owner),key=JSON.stringify([preferenceKey,kind,pickup.category,pickup.itemId]);
    let recent=this.recent.get(owner.key);
    if(!recent){recent=new Map();this.recent.set(owner.key,recent);}
    if(recent.has(pickup.id))return;
    let item=member.items.get(key);
    if(!item){item={id:pickup.itemId,name:pickup.itemName,quantity:0,kind,category:pickup.category,preferenceKey};member.items.set(key,item);}
    item.quantity+=pickup.quantity;
    recent.set(pickup.id,{item,quantity:pickup.quantity});
    if(recent.size>4096)recent.delete(recent.keys().next().value!);
  }
  addMap(owner:DigestOwner,map:string){const m=this.member(owner);m.mapCount++;m.lastMap=map;}
  correct(ownerKey:string,id:string){
    const recent=this.recent.get(ownerKey),receipt=recent?.get(id);
    if(receipt){receipt.item.quantity-=receipt.quantity;recent!.delete(id);}
  }
  prune(allows:Allows,itemFilterFor?:ItemFilterFor){
    const filters=new Map<string,ReturnType<ItemFilterFor>>();
    for(const [key,m] of this.members){
      for(const [id,item] of m.items){
        let filter=filters.get(item.preferenceKey);
        if(itemFilterFor&&!filter){filter=itemFilterFor(item.preferenceKey);filters.set(item.preferenceKey,filter);}
        if(!item.quantity||!(filter?filter(item.category,item.id):allows(item.kind,item.id)))m.items.delete(id);
      }
      if(!allows('map'))m.mapCount=0;
      if(!m.items.size&&!m.mapCount){this.members.delete(key);this.recent.delete(key);}
    }
    return this.members.size>0;
  }
  embed(end:number,prices:ReadonlyMap<number,number|null>,language:Language){
    const en=language==='en',fmt=new Intl.NumberFormat(en?'en-US':'tr-TR',{maximumFractionDigits:2});
    const num=(n:number)=>fmt.format(n);
    let count=0,known=0,unpriced=0;
    const teamItems:ItemTotals=new Map();
    const fields:{name:string;value:string;inline:boolean}[]=[];
    const members=[...this.members.values()].sort((a,b)=>a.name.localeCompare(b.name,language));
    const shown=members.slice(0,12);
    const fieldLimit=Math.min(1000,Math.floor(4900/Math.max(shown.length,1)));
    for(const [index,m] of members.entries()){
      let units=0,pricedValue=0,missing=0;
      const grouped:ItemTotals=new Map();
      for(const item of m.items.values()){
        units+=item.quantity;
        const price=prices.get(item.id);
        if(price==null)missing+=item.quantity;else pricedValue+=item.quantity*price;
        countItem(teamItems,item);
        if(index<shown.length)countItem(grouped,item);
      }
      count+=units;known+=pricedValue;unpriced+=missing;
      if(index>=shown.length)continue;
      const name=discordLabel(m.name)||(en?'Character':'Karakter');
      const lines=[en?`**${num(units)} items** · ${num(pricedValue)} Zeny priced`:`**${num(units)} adet** · ${num(pricedValue)} Zeny bilinen değer`];
      if(m.mapCount)lines.push(en?`Maps · ${num(m.mapCount)} changes · latest ${discordLabel(m.lastMap)}`:`Harita · ${num(m.mapCount)} geçiş · son ${discordLabel(m.lastMap)}`);
      lines.push(...itemLines(grouped,fieldLimit-name.length-lines.join('\n').length,language,num));
      fields.push({name,value:lines.join('\n'),inline:false});
    }
    const period=`<t:${Math.floor(this.start/1000)}:t> – <t:${Math.floor(end/1000)}:t>`;
    const totals=en?`**Team total** · ${num(count)} items\n**Known value** · ${num(known)} Zeny\n**Unpriced** · ${num(unpriced)} items`:
      `**Ekip toplamı** · ${num(count)} adet\n**Bilinen değer** · ${num(known)} Zeny\n**Fiyatı eksik** · ${num(unpriced)} adet`;
    const extra=members.length-shown.length;
    const breakdown=teamItems.size?'\n\n'+(en?'**Team loot**':'**Ekibin topladıkları**')+'\n'+itemLines(teamItems,520,language,num).join('\n'):'';
    return {title:en?'MIDGARD · Team report':'MIDGARD · Ekip raporu',color:0x43745e,
      description:period+'\n\n'+totals+(extra?(en?`\n+${extra} more characters included in totals`:`\n+${extra} karakter daha toplama dahil`):'')+breakdown,
      fields,footer:{text:en?'Discord selections · Estimates at current Finance prices':'Discord seçimleri · Finans fiyatlarıyla tahmini değer'}};
  }
}
