import {describe,expect,it} from 'vitest';
import {latestBags,bagStock} from '../src/domain/bag-stock';
import {bagOwner} from '../src/shared/bag-owner';
import type {LiveStreamState} from '../src/shared/types';
const start='2026-12-09T12:00:00';
const bag=(name:string,startedAt:string,amount:number|undefined,elapsed=100)=>({
  packetCount:10,summary:{characterName:name,playerId:101,startedAt,durationMs:elapsed,
    inventory:amount===undefined?undefined:[{slot:4,itemId:611,itemName:'Magnifier',amount},{slot:5,itemId:611,itemName:'Magnifier',amount:1}]},
}) as LiveStreamState;

describe('finance bag stock',()=>{
  it('counts each physical slot once per owner and chooses the latest recording over old, copied or shorter reads',()=>{
    const latest=bag('Ahmet',start,418,1000);
    const sources=[bag('Ahmet',start,418,0),latest,bag('Ahmet',start,418,1000),bag('Ahmet','2026-12-08T20:00:00',800,999999),bag('Other',start,2)];
    const bags=latestBags(sources);
    expect(bags.size).toBe(2);
    const own=bagStock([latest],[]);
    expect(own.items).toEqual([{itemId:611,itemName:'Magnifier',quantity:419,unitPrice:null}]);
    const total=bagStock([...bags.values()],[{itemId:611,unitPrice:10,updatedAt:''}]);
    expect(total.items[0]).toMatchObject({quantity:422,unitPrice:10});
  });
  it('does not carry an old bag into a newer incomplete recording or mistake an unknown balance for zero',()=>{
    const latest=latestBags([bag('Ahmet',start,418),bag('Ahmet','2026-12-09T13:00:00',undefined)]);
    expect(bagStock([...latest.values()],[])).toEqual({items:[],complete:0});
    const empty=bag('Ahmet',start,undefined);empty.summary!.inventory=[];
    expect(bagStock([empty],[])).toEqual({items:[],complete:1});
  });
  it('keeps characters apart even when a source label is reused',()=>{
    const alias={source:'manual',key:'manual:shared',name:'Shared label',playerId:null} as const;
    expect(bagOwner(bag('Ahmet',start,418).summary,alias).key).not.toBe(bagOwner(bag('Other',start,2).summary,alias).key);
  });
});
