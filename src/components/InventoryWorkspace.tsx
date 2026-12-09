import {memo, useEffect, useMemo, useState} from 'react';
import {Backpack, BookOpen, Check, ChevronLeft, ChevronRight, CircleDot, FlaskConical, Footprints, Gem, HatGlasses, Layers, PackageOpen, ScrollText, Search, Shield, Shirt, Star, Swords, Volume2, VolumeX} from 'lucide-react';
import type {AnalysisSummary, LiveStreamState} from '../shared/types';
import {liveSourceGroupKey, liveSourceIssue} from '../domain/live-workspace';
import {liveStatusPresentation} from '../domain/live-presentation';
import {useLanguage} from '../i18n/language';
import type {AlertPreferences} from '../domain/notifications';
import {targetIsActive} from '../domain/alert-targets';
import type {DiscordSettings} from '../shared/discord';
import {rareDropCategory} from '../shared/rare-drop';
import './InventoryWorkspace.css';

type Item = NonNullable<AnalysisSummary['inventory']>[number];
type Filter = 'all' | 'worn' | 'usable' | 'gear' | 'other' | 'favorite';
const filters: {id: Filter; label: string}[] = [
  {id:'all',label:'Tüm eşyalar'}, {id:'worn',label:'Takılı'}, {id:'usable',label:'Kullanılabilir'},
  {id:'gear',label:'Ekipman'}, {id:'other',label:'Diğer'}, {id:'favorite',label:'Özel sekme'},
];
const positions: [number, string][] = [
  [1,'Alt başlık'],[2,'Sağ el'],[4,'Pelerin'],[8,'Sol aksesuar'],[16,'Zırh'],[32,'Sol el'],
  [64,'Ayakkabı'],[128,'Sağ aksesuar'],[256,'Üst başlık'],[512,'Orta başlık'],
  [1024,'Üst kostüm'],[2048,'Orta kostüm'],[4096,'Alt kostüm'],[8192,'Kostüm pelerini'],
  [32768,'Mühimmat'],[65536,'Gölge zırh'],[131072,'Gölge silah'],[262144,'Gölge kalkan'],
  [524288,'Gölge ayakkabı'],[1048576,'Sağ gölge aksesuar'],[2097152,'Sol gölge aksesuar'],
];
const group = (item: Pick<Item,'itemType'>) => {
  if(item.itemType===undefined) return undefined;
  if([0,2,11,18].includes(item.itemType)) return 'usable';
  if([4,5,8,10,12].includes(item.itemType)) return 'gear';
  return 'other';
};
function matches(item: Item, filter: Filter) {
  if(filter==='all') return true;
  if(filter==='favorite') return item.favorite===true;
  if(filter==='worn') return !!item.wearState;
  return group(item)===filter;
}
function characterName(stream:LiveStreamState){
  return stream.summary?.characterName ?? stream.character?.name ?? stream.filename;
}
const PAGE_SIZE=18;
function itemArt(itemType:Item['itemType'], location:number, itemId:number) {
  if(itemId===28621) return BookOpen;
  if(itemId===611 || itemId===12325) return Search;
  if(itemType===5) return Swords;
  if(location & 0x300000 || location & 0x88) return CircleDot;
  if(location & 0x1f01) return HatGlasses;
  if(location & 64) return Footprints;
  if(itemType===4 || itemType===12) return Shirt;
  if(itemType===6) return ScrollText;
  if(itemType===3) return Gem;
  if(itemType===0 || itemType===2 || itemType===11 || itemType===18) return FlaskConical;
  return Backpack;
}

// IPC may provide new row objects for unchanged items. Compare their scalar display fields.
const InventoryCard=memo(function InventoryCard({slot,itemId,itemName,amount,itemType,wearState,favorite,locale,selected,onChoose}:Item & {locale:string;selected:boolean;onChoose:(id:number)=>void}) {
  const kind=group({itemType}), label=filters.find(f=>f.id===kind)?.label;
  const Icon=itemArt(itemType,wearState??0,itemId);
  const location=wearState?positions.filter(([bit])=>(wearState & bit)!==0).map(([,name])=>name).join(' · '):'';
  return <li className="bag-item" data-kind={kind} data-worn={!!wearState} data-inventory-item={itemId}>
    <div className="bag-item-emblem" aria-hidden="true"><Icon size={22} strokeWidth={1.65}/></div>
    <div className="bag-item-body"><button type="button" className="bag-item-name" aria-expanded={selected} aria-controls="bag-item-actions" onClick={()=>onChoose(itemId)}>{itemName}</button>
      <small>{label && <>{label} · </>}#{itemId}</small>
      <div className="bag-item-location">{wearState ? <span><Shield size={11}/>{location || 'Takılı'}</span> : <span>{`Yuva ${slot}`}</span>}
        {favorite && <span className="bag-favorite" title="Özel sekme"><Star size={11} fill="currentColor"/>Özel sekme</span>}
        {!!wearState && <span>{`Yuva ${slot}`}</span>}
      </div>
    </div>
    <b className="bag-quantity" aria-label={`${amount.toLocaleString(locale)} adet`}>×{amount.toLocaleString(locale)}</b>
  </li>;
});
interface Props {
  favorites:number[];
  financeReady:boolean;
  onFavorite:(id:number)=>void;
  prefs:AlertPreferences;
  onTarget:(id:number)=>void;
  streams: LiveStreamState[];
  preferredPath: string | null;
  preferredCharacter: string | null;
  lootSound:boolean;
  soundBusy:boolean;
  onLootSound:(enabled:boolean)=>void;
}

export default function InventoryWorkspace({streams,preferredPath,preferredCharacter,...actions}:Props){
  const [chosen,setChosen]=useState<string | null>(null);
  const source=streams.find(stream=>stream.id===chosen)
    ?? streams.find(stream=>stream.sourcePath===preferredPath)
    ?? streams.find(stream=>liveSourceGroupKey(stream)===preferredCharacter)
    ?? streams.find(stream=>stream.summary?.inventory!==undefined) ?? streams[0];
  return <InventoryView key={JSON.stringify([source?.id,source?.summary?.playerId,source?.summary?.startedAt])}
    source={source} streams={streams} onSource={setChosen} {...actions}/>;
}
type ViewProps=Omit<Props,'preferredPath'|'preferredCharacter'> & {source?:LiveStreamState;onSource:(id:string)=>void};
function InventoryView({source,streams,onSource,lootSound,soundBusy,onLootSound,favorites,financeReady,onFavorite,prefs,onTarget}:ViewProps){
  const language=useLanguage(),locale=language==='en'?'en-US':'tr-TR';
  const [filter,setFilter]=useState<Filter>('all'),[query,setQuery]=useState(''),[page,setPage]=useState(0);
  const items=source?.summary?.inventory,search=query.trim().toLocaleLowerCase(locale);
  const visible=useMemo(()=>items?.filter(item=>matches(item,filter) &&
    (!search || item.itemName.toLocaleLowerCase(locale).includes(search) || String(item.itemId).includes(search)))??[],[items,filter,search,locale]);
  const [activeId,setActiveId]=useState<number|null>(null);
  const [discord,setDiscord]=useState<DiscordSettings|null>(null),[discordBusy,setDiscordBusy]=useState(false),[discordError,setDiscordError]=useState('');
  useEffect(()=>{
    let mounted=true;
    window.midgard?.getDiscordSettings().then(value=>{if(mounted)setDiscord(value);}).catch(()=>{if(mounted)setDiscordError('Discord ayarları okunamadı.');});
    return ()=>{mounted=false;};
  },[]);
  const active=items?.find(i=>i.itemId===activeId);
  const localTarget=active?targetIsActive(prefs,{type:'item',id:active.itemId}):false;
  const category=active&&rareDropCategory(active.itemType,active.wearState);
  const discordTarget=active && discord ? discord.itemRules?.[active.itemId]??(discord.kinds['team-loot'] || (category?discord.kinds[category]:localTarget)):false;
  async function setDiscordTarget(itemId:number,enabled:boolean){
    if(!window.midgard || discordBusy)return;
    setDiscordBusy(true);setDiscordError('');
    try{setDiscord(await window.midgard.setDiscordSettings({itemRule:{itemId,enabled}}));}
    catch{setDiscordError('Discord ayarı kaydedilemedi.');}
    finally{setDiscordBusy(false);}
  }
  const pages=Math.max(1,Math.ceil(visible.length/PAGE_SIZE)),current=Math.min(page,pages-1);
  const stamp=source?.lastSuccessfulReadAt ? new Date(source.lastSuccessfulReadAt) : null;
  const issue=source && liveSourceIssue(source),recent=source?.recentLoot?.items;
  return <section className="inventory-workspace" aria-labelledby="inventory-heading">
    <header className="bag-masthead">
      <div className="bag-identity"><div className="bag-crest" aria-hidden="true"><i className="item-sprite sprite-pack"/></div>
        <div><h1 id="inventory-heading">Envanter</h1>{source && <h2>{characterName(source)}</h2>}</div>
      </div>
      <div className="bag-controls">
        {!!streams.length && <label>Karakter ve kayıt<select value={source?.id??''} onChange={event=>onSource(event.target.value)}>
          {streams.map(stream=><option key={stream.id} value={stream.id}>{characterName(stream)} · {stream.filename}</option>)}
        </select></label>}
        <button type="button" aria-pressed={lootSound} disabled={soundBusy} onClick={()=>onLootSound(!lootSound)}>{lootSound?<Volume2 size={15}/>:<VolumeX size={15}/>}Çanta giriş sesi</button>
      </div>
    </header>
    {source ? <>
      <div className="bag-ledger"><div className="bag-ledger-title"><PackageOpen size={19}/><h3>Son çanta girişleri</h3></div>
        {recent?.length?<ul>{recent.map(item=><li key={item.itemId}><Check size={12}/><span>{items?.find(i=>i.itemId===item.itemId)?.itemName??item.itemName??`#${item.itemId}`}</span><b>+{item.quantity.toLocaleString(locale)}</b></li>)}</ul>
          : <small>Bu kayıtta doğrulanmış yeni eşya bekleniyor.</small>}
      </div>
      <section className="bag-panel" aria-label="Karakter envanteri">
        <header className="bag-caption"><div><Layers size={17}/><h3>Çanta içeriği</h3>{items && <span>{`${items.length} dolu yuva`}</span>}</div>
          <small>{source.filename} · {issue?.label ?? liveStatusPresentation(source).label}
          {stamp && Number.isFinite(stamp.getTime()) && <> · <time dateTime={stamp.toISOString()}>{`Son okuma ${stamp.toLocaleTimeString(locale)}`}</time></>}</small></header>
        {issue && <p className="bag-note" role="status">{issue.reason}</p>}
        {items===undefined ? <p className="bag-empty" role="status">Bu kayıttan tam çanta listesi bekleniyor.</p> : <>
          <div className="bag-tools"><div className="bag-filters" role="group" aria-label="Envanter filtreleri">{filters.map(f=>
            <button type="button" key={f.id} data-inventory-filter={f.id} aria-pressed={filter===f.id} onClick={()=>{setFilter(f.id);setPage(0);}}>{f.label}</button>)}</div>
            <label className="bag-search"><Search size={14}/><input type="search" aria-label="Eşya adı veya ID ara" placeholder="Eşya adı veya ID ara" value={query} onChange={e=>{setQuery(e.target.value);setPage(0);}}/></label></div>
          {active && <section id="bag-item-actions" className="bag-actions" aria-label="Eşya takibi">
            <header><strong>{active.itemName}</strong><small> #{active.itemId}</small><button type="button" onClick={()=>setActiveId(null)}>Kapat</button></header>
            <div><label><input type="checkbox" disabled={!financeReady} checked={favorites.includes(active.itemId)} onChange={()=>onFavorite(active.itemId)}/>Finans favorileri</label>
              <label><input type="checkbox" disabled={soundBusy} checked={localTarget} onChange={()=>onTarget(active.itemId)}/>Seçili eşya bildirimi</label>
              <label><input type="checkbox" disabled={!discord||discordBusy} checked={discordTarget} onChange={e=>void setDiscordTarget(active.itemId,e.target.checked)}/>Discord seçimi</label></div>
            {discordTarget && (!discord?.enabled || (!discord.kinds['team-loot'] && !discord.kinds['selected-item'] && !(category&&discord.kinds[category]))) && <small>Gönderim için Bildirim Merkezi’nde Discord’u ve seçili eşya kanalını aç.</small>}
          </section>}
          {discordError&&<p role="alert">{discordError}</p>}
          {visible.length?<ul className="bag-grid">{visible.slice(current*PAGE_SIZE,(current+1)*PAGE_SIZE).map(item=><InventoryCard key={item.slot} {...item} locale={locale} selected={activeId===item.itemId} onChoose={setActiveId}/>)}</ul>
            : <p className="bag-empty">{items.length?'Bu filtrede eşya bulunamadı.':'Çanta boş.'}</p>}
          {pages>1 && <div className="bag-pages"><button type="button" aria-label="Önceki envanter sayfası" disabled={!current} onClick={()=>setPage(current-1)}><ChevronLeft size={15}/></button>
            <span>{current+1} / {pages}</span><button type="button" aria-label="Sonraki envanter sayfası" disabled={current>=pages-1} onClick={()=>setPage(current+1)}><ChevronRight size={15}/></button></div>}
        </>}
      </section></> : <p className="bag-empty">Canlı takipte bir Replay kaydı açıldığında karakterin envanteri burada görünür.</p>}
  </section>;
}
