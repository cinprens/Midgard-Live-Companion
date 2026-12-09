import {useId,useState} from 'react';
import {ChevronRight,HelpCircle} from 'lucide-react';
import type {AppState} from '../shared/types';
import type {LiveViewPreferences} from '../shared/live-view';
import ReplayExperienceRoster from './ReplayExperienceRoster';
import {SKADI_EXP_REBALANCE_DAY, SKADI_LEVEL_POLICY} from '../domain/skadi-level-cap';
import town from '../assets/live/midgard-town-vista.png';
import './ReplayExperienceWorkspace.css';

const policyDate=new Intl.DateTimeFormat('tr-TR',{day:'numeric',month:'long',year:'numeric',timeZone:'UTC'});

export default function ReplayExperienceWorkspace({state,liveView,onChooseFolder}: {
  state:AppState; liveView?:LiveViewPreferences; onChooseFolder:()=>void;
}) {
  const [infoOpen,setInfoOpen]=useState(false);
  const infoId=useId();
  return <div className="solo-exp-workspace">
    <header className="solo-exp-heading"><img src={town} alt=""/><div><h1>EXP Kazanımı</h1><p>Karakterlerin Base ve Job ilerlemesi Replay’den otomatik okunur.</p></div>
      <button type="button" className="solo-exp-info-button" aria-label="EXP hesaplama bilgisi" aria-expanded={infoOpen} aria-controls={infoId} onClick={()=>setInfoOpen(value=>!value)}><HelpCircle size={18}/></button></header>
    <div className="exp-view-controls">
      <details className="exp-level-policy">
        <summary><span>Skadi seviye sınırları</span><strong>Base {SKADI_LEVEL_POLICY.base} · Job {SKADI_LEVEL_POLICY.job}</strong><ChevronRight size={13} aria-hidden="true"/></summary>
        <div><p>Base sınırı <time dateTime={SKADI_EXP_REBALANCE_DAY}>{policyDate.format(new Date(SKADI_EXP_REBALANCE_DAY))}</time> güncellemesinde {SKADI_LEVEL_POLICY.base} oldu. Job sınırı Novice için {SKADI_LEVEL_POLICY.jobCaps.novice}, birinci sınıflar için {SKADI_LEVEL_POLICY.jobCaps.first}, ikinci sınıflar için {SKADI_LEVEL_POLICY.jobCaps.second}.</p>
          <p>Kaynaklar GNJOY’nun <cite title={SKADI_LEVEL_POLICY.baseSource}>12 Kasım bakım duyurusu</cite> ve <cite title={SKADI_LEVEL_POLICY.jobSource}>Character Level rehberi</cite>. Son kontrol <time dateTime={SKADI_LEVEL_POLICY.asOf}>{policyDate.format(new Date(SKADI_LEVEL_POLICY.asOf))}</time>.</p>
        </div>
      </details>
    </div>
    {infoOpen && <div id={infoId} className="solo-exp-information">
      <p>Kayıt seviyenin ortasında başladıysa ilk süre yalnızca o seviyenin kalan kısmını kapsar. Sonraki süreler aynı karakterin art arda iki seviye bildirimi arasında ölçülür.</p>
      <p>Replay bakiye veya ödül bildirirse kartta okunan değer görünür. Bakiye yoksa yaklaşık yüzde, son aralıktaki eşik ilerlemesinin aynı hızla sürdüğünü varsayar. Yeni seviyeye devreden EXP ve av temposu bu yüzdeyi değiştirebilir.</p>
    </div>}
    <ReplayExperienceRoster state={state} view={liveView} onChooseFolder={onChooseFolder}/>
  </div>;
}
