import {useMemo,useState} from 'react';
import {Backpack,Star} from 'lucide-react';
import type {LiveStreamState} from '../shared/types';
import type {AutoFarmPrice} from '../shared/auto-farm';
import {latestBags,bagStock} from '../domain/bag-stock';
import {financeSearchText} from '../domain/finance-view';
import FarmPriceField,{type SaveFarmPrice} from './FarmPriceField';
import {useLanguage} from '../i18n/language';
import {farmMoney} from './FinanceWorkspace';

interface Props {
  streams:LiveStreamState[];
  prices:AutoFarmPrice[];
  favorites:number[];
  ready:boolean;
  onFavorite:(id:number)=>void;
  onPrice:SaveFarmPrice;
}
export default function BagStockFinance({streams,prices,favorites,ready,onFavorite,onPrice}:Props){
  const [owner,setOwner]=useState(''),[watch,setWatch]=useState(false),[query,setQuery]=useState(''),[page,setPage]=useState(0);
  const [edit,setEdit]=useState<number|null>(null);
  const locale=useLanguage()==='en'?'en-US':'tr-TR';
  const bags=useMemo(()=>latestBags(streams),[streams]);
  const sources=useMemo(()=>owner?(bags.has(owner)?[bags.get(owner)!]:[]):[...bags.values()],[bags,owner]);
  const stock=useMemo(()=>bagStock(sources,prices),[sources,prices]);
  const tracked=useMemo(()=>new Set(favorites),[favorites]);
  const rows=useMemo(()=>{
    const term=financeSearchText(query).trim();
    return stock.items.filter(i=>(!watch||tracked.has(i.itemId))&&(!term||financeSearchText(i.itemName+' #'+i.itemId).includes(term)));
  },[stock,watch,tracked,query]);
  const pages=Math.max(1,Math.ceil(rows.length/25)),current=Math.min(page,pages-1);
  const priced=rows.filter(i=>i.unitPrice!==null),value=priced.reduce((sum,i)=>sum+i.unitPrice!*i.quantity,0);
  return <section className="finance-workspace bag-stock" aria-label="Çanta stoku">
    <header className="finance-heading"><div><h1><Backpack size={26}/> Çanta stoku</h1><p>Her karakterin son kaydındaki eşyalar ve ortak fiyatlarla tahmini değerleri.</p></div></header>
    <div className="finance-toolbar">
      <label className="finance-character-select"><span>Karakter</span><select value={owner} onChange={e=>{setOwner(e.target.value);setPage(0);setEdit(null);}}>
        <option value="">Tüm karakterler</option>{owner&&!bags.has(owner)&&<option value={owner}>Kayıt bekleniyor</option>}{[...bags].map(([key,s])=><option key={key} value={key}>{s.summary!.characterName}</option>)}</select></label>
      <label className="finance-search"><input type="search" placeholder="Eşya adı veya ID ara" aria-label="Eşya adı veya ID ara" value={query} onChange={e=>{setQuery(e.target.value);setPage(0);}}/></label>
      <button type="button" className="button secondary" aria-pressed={watch} onClick={()=>{setWatch(!watch);setPage(0);}}><Star size={15} fill={watch?'currentColor':'none'}/>Finans favorileri</button>
    </div>
    <div className="bag-stock-summary"><span>Fiyatı bilinen stok <strong>{!stock.complete || rows.length&&!priced.length?'—':farmMoney(value)}</strong></span><span>Fiyat bekleyen eşya <b>{rows.length-priced.length}</b></span><span>Çantası okunan karakter <b>{stock.complete} / {sources.length}</b></span></div>
    {sources.length>stock.complete&&<p role="status">Tam çanta listesi beklenen karakterler toplama katılmadı.</p>}
    {owner&&sources[0]?.lastSuccessfulReadAt&&<small>{sources[0].filename} · {new Date(sources[0].lastSuccessfulReadAt).toLocaleString(locale)}</small>}
    {rows.length>0?<div className="finance-table-scroll"><table className="finance-table"><thead><tr><th>Favori</th><th>Eşya</th><th>Çantadaki adet</th><th>Birim fiyat</th><th>Tahmini değer</th></tr></thead><tbody>
      {rows.slice(current*25,current*25+25).map(i=><tr key={i.itemId}><td><button type="button" className="finance-star" aria-label={i.itemName+' · Finans favorileri'} aria-pressed={tracked.has(i.itemId)} disabled={!ready} onClick={()=>onFavorite(i.itemId)}><Star size={17} fill={tracked.has(i.itemId)?'currentColor':'none'}/></button></td>
        <td><strong>{i.itemName}</strong><small> #{i.itemId}</small></td><td>{i.quantity.toLocaleString(locale)}</td>
        <td>{edit===i.itemId?<FarmPriceField item={i} onPrice={onPrice} autoFocus onSaved={()=>setEdit(null)}/>:<button type="button" className="button secondary" onClick={()=>setEdit(i.itemId)}>{i.unitPrice===null?'Fiyat gir':farmMoney(i.unitPrice)}</button>}</td>
        <td>{farmMoney(i.unitPrice===null?null:i.unitPrice*i.quantity)}</td></tr>)}
    </tbody></table></div>:<p role="status">{!stock.complete?'Bu kayıttan tam çanta listesi bekleniyor.':watch?'Finans favorilerinde bu filtreye uyan eşya yok.':'Bu görünümde eşya yok'}</p>}
    {pages>1&&<div className="finance-pagination"><button type="button" disabled={!current} onClick={()=>setPage(current-1)}>Önceki sayfa</button><span>{current+1} / {pages}</span><button type="button" disabled={current===pages-1} onClick={()=>setPage(current+1)}>Sonraki sayfa</button></div>}
  </section>;
}
