import Modal from './Modal';
import SearchField from './SearchField';
import React,{useLayoutEffect,useRef,useState} from 'react';
import {Plus,X,Star,Archive,ArchiveRestore,Check,Search,MoreHorizontal} from 'lucide-react';
import {clean,kinds} from './Classifications';
import {api} from './api';
export function matchesTags(labels,selected,mode='all') {
  if(!selected.length)return true;
  const ids=new Set(labels.map(l=>l.id));
  return mode==='any'?selected.some(id=>ids.has(id)):selected.every(id=>ids.has(id));
}
export default function TagPicker({labels,selected,onChange,title='태그 선택'}) {
  const [query,setQuery]=useState('');
  const filtered=labels.filter(l=>l.name.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));
  return <details className="tag-picker"><summary>{title} · {selected.length}개 선택</summary><input aria-label={`${title} 검색`} placeholder="유형 검색" value={query} onChange={e=>setQuery(e.target.value)}/><div className="tag-options">{filtered.map(l=><label key={l.id}><input type="checkbox" checked={selected.includes(l.id)} onChange={()=>onChange(selected.includes(l.id)?selected.filter(id=>id!==l.id):[...selected,l.id])}/>{l.name}</label>)}{!filtered.length&&<p className="hint">일치하는 태그가 없습니다.</p>}</div>{selected.length>0&&<><p className="hint">선택: {labels.filter(l=>selected.includes(l.id)).map(l=>l.name).join(', ')}</p><button className="quiet" onClick={()=>onChange([])}>선택 해제</button></>}</details>;
}
export function AddLabel({kind,labels,act,busy,initial='',onCreated}) {
  const [draft,setDraft]=useState(null);
  const title=kinds[kind];
  const name=clean(draft||'');
  const duplicate=labels.some(l=>l.kind===kind && clean(l.name).toLowerCase()===name.toLowerCase());
  const invalid=!name || name.length>80 || duplicate;
  async function submit(e) {
    e.preventDefault();
    if(busy||invalid)return;
    let created;
    if(await act(async()=>{created=await api('/classifications',{method:'POST',body:{kind,name}});},title+' ‘'+name+'’ 등록 완료')){
      setDraft(null);
      onCreated?.(created.id);
    }
  }
  if(draft===null)return <button className="add-label" type="button" onClick={()=>setDraft(initial)}>
    <Plus size={14}/>{title} 추가
  </button>;
  return <form className="add-label-form" onSubmit={submit}>
    <input autoFocus value={draft} disabled={busy} maxLength={80} aria-label={'새 '+title+' 이름'}
      placeholder={kind==='project'?'예: 올리브영':'예: 회의'}
      onChange={e=>setDraft(e.target.value)}
      onKeyDown={e=>{
        if(e.nativeEvent.isComposing || e.keyCode===229)return;
        if(e.key==='Escape')setDraft(null);
      }}/>
    <button className="primary" disabled={busy||invalid}>{title} 등록</button>
    <button type="button" className="icon-button" aria-label={title+' 추가 취소'} disabled={busy}
      onClick={()=>setDraft(null)}><X size={16}/></button>
    {duplicate && <small role="status">이미 등록된 이름입니다.</small>}
  </form>;
}

// Measure only the prefix that could fit, even for very large catalogs.
// Each chip has at least 20px of horizontal padding and border.
function ShortcutRow({title,items,chosen,favorites,toggle,openManager}){
  const row=useRef(null);
  const [width,setWidth]=useState(null);
  const [limit,setLimit]=useState(items.length);
  useLayoutEffect(()=>{
    const node=row.current;
    const resize=()=>setWidth(node.getBoundingClientRect().width);
    resize();
    if(typeof ResizeObserver==='undefined'){
      window.addEventListener('resize',resize);
      return ()=>window.removeEventListener('resize',resize);
    }
    const observer=new ResizeObserver(resize);
    observer.observe(node);
    return ()=>observer.disconnect();
  },[]);

  const prefix=width===null?[]:items.slice(0,width?Math.ceil(width/20):items.length);
  const shown=Math.min(limit,prefix.length);
  const more=items.length-shown;
  const hiddenSelected=Math.max(0,items.filter(l=>chosen.has(l.id)).length-shown);
  const digits=String(items.length).length;
  useLayoutEffect(()=>{
    const node=row.current;
    function measure(){
      if(!width)return;
      const gap=parseFloat(getComputedStyle(node).columnGap)||0;
      const buttons=node.querySelectorAll('.label-chip');
      const sizes=Array.from(node.querySelectorAll('.label-probe'),el=>el.getBoundingClientRect().width);
      let used=0, fit=0;
      for(let i=0;i<buttons.length;i++){
        used+=buttons[i].getBoundingClientRect().width+gap;
        if(used>width)break;
        const left=items.length-i-1;
        if(used+sizes[left?String(left).length:0]<=width)fit=i+1;
      }
      setLimit(fit);
    }
    measure();
    document.fonts?.addEventListener('loadingdone',measure);
    return ()=>document.fonts?.removeEventListener('loadingdone',measure);
  },[width,items,chosen,favorites]);

  const description=more?title+' '+more+'개 더보기, '+(hiddenSelected?'선택한 항목 '+hiddenSelected+'개 포함, ':'')+'검색 및 관리':title+' 검색 및 관리';
  return <div ref={row} className="label-shortcuts">
    {prefix.map(({id,name},index)=><button type="button" className="label-chip" key={id}
      aria-hidden={index>=shown || undefined} tabIndex={index>=shown?-1:0}
      aria-pressed={chosen.has(id)} title={name} onClick={()=>toggle(id)}>
      {chosen.has(id)?<Check size={13}/>:favorites.has(id)?<Star size={12} fill="currentColor"/>:null}
      <span>{name}</span>
    </button>)}
    <button type="button" className="label-more" aria-label={description} aria-haspopup="dialog"
      title={description} onClick={openManager}>
      {more?<>{hiddenSelected?<Check size={14}/>:<MoreHorizontal size={14}/>}+{more}개 더보기</>:<><Search size={14}/>검색 · 관리</>}
    </button>
    {/* Reserve the right width for each digit count, including the all-visible case. */}
    {Array.from({length:digits+1},(_,i)=><button key={'size-'+i} type="button" disabled aria-hidden="true"
      className="label-more label-probe" data-text={i?'+'+'0'.repeat(i)+'개 더보기':'검색 · 관리'}><Search size={14}/></button>)}
  </div>;
}

function readPreferences(key) {
  try {
    const data=JSON.parse(localStorage.getItem(key));
    if(['favorites','recent','hidden'].every(k=>Array.isArray(data?.[k])))return data;
  } catch { /* Storage may be unavailable. */ }
  return {favorites:[],recent:[],hidden:[]};
}

export function TagFilter({kind='tag',labels,selected,onChange,mode,onModeChange,act,busy,counts=new Map()}) {
  const title=kinds[kind], key='onavi.filters.'+kind;
  const [prefs,setPrefs]=useState(()=>readPreferences(key));
  const [open,setOpen]=useState(false);
  const [query,setQuery]=useState('');
  const [hidden,setHidden]=useState(false);
  function update(patch){
    const next={...prefs,...patch};
    setPrefs(next);
    try{localStorage.setItem(key,JSON.stringify(next));}catch{/* Keep in memory. */}
  }
  const chosen=new Set(selected), archived=new Set(prefs.hidden), favorites=new Set(prefs.favorites);
  const byId=new Map(labels.map(l=>[l.id,l]));
  const ranked=[...new Set([...prefs.favorites,...prefs.recent,...byId.keys()])].map(id=>byId.get(id)).filter(Boolean);
  const available=ranked.filter(l=>!archived.has(l.id))
    .sort((a,b)=>Number(chosen.has(b.id))-Number(chosen.has(a.id)));
  const results=(hidden?ranked.filter(l=>archived.has(l.id)):available)
    .filter(l=>l.name.toLowerCase().includes(query.trim().toLowerCase()));
  function remember(id){
    update({recent:[id,...prefs.recent.filter(x=>x!==id)].slice(0,12)});
  }
  function toggle(id){
    if(chosen.has(id))onChange(selected.filter(x=>x!==id));
    else {
      onChange([...selected,id]);
      remember(id);
    }
  }
  const all=mode==='all';
  return <section className="label-bar" aria-label={title+' 필터'}>
    <strong>{title}{selected.length>0 && <small>{selected.length}개 선택</small>}</strong>
    {act && <AddLabel kind={kind} labels={labels} act={act} busy={busy} onCreated={remember}/>}
    <ShortcutRow title={title} items={available} chosen={chosen} favorites={favorites} toggle={toggle}
      openManager={()=>{setQuery('');setHidden(false);setOpen(true);}}/>
    {!!selected.length && <button className="quiet" onClick={()=>onChange([])}>{kind==='tag'?'태그':'프로젝트'} 선택 해제</button>}
    {kind==='tag' && <div className="board-tag-tools">
      <button type="button" className="tag-mode" role="switch" aria-checked={all}
        aria-label="태그 모두 포함 (AND)" onClick={()=>onModeChange(all?'any':'all')}>
        <span>OR</span><i aria-hidden="true"/><span>AND</span>
      </button>
      <span>{all?'모두 포함':'하나라도 포함'}</span>
    </div>}
    {open && <Modal title={title+' 검색 및 관리'} className="label-modal" onClose={()=>setOpen(false)}>
      <SearchField label={title+' 검색'} placeholder={title+' 이름 검색'} value={query} onChange={setQuery}/>
      <div className="tabs">{[false,true].map(value=><button key={String(value)} className={value===hidden?'selected':''}
        aria-pressed={value===hidden} onClick={()=>setHidden(value)}>{value?'보관함':'전체'} · {value?labels.length-available.length:available.length}</button>)}</div>
      <p className="hint">{hidden?'이 브라우저의 필터에서만 숨겨집니다. 업무 연결은 유지됩니다.':'선택한 항목, 즐겨찾기, 최근 사용 순입니다. 숫자는 현재 보드의 업무 수입니다.'}</p>
      <div className="label-results">
        {results.map(({id,name})=><div key={id}>
          {!hidden && <button className="icon-button" aria-label={name+' 즐겨찾기'} aria-pressed={favorites.has(id)}
            onClick={()=>update({favorites:favorites.has(id)?prefs.favorites.filter(x=>x!==id):[id,...prefs.favorites]})}>
            <Star size={16} fill={favorites.has(id)?'currentColor':'none'}/></button>}
          <button className="label-choice" disabled={hidden} aria-pressed={chosen.has(id)} onClick={()=>toggle(id)}>
            {name}<small>{counts.get(id)||0}건</small>{chosen.has(id)&&<Check size={15}/>}
          </button>
          <button className="icon-button" aria-label={name+(hidden?' 복원':' 보관')} title={hidden?'복원':'이 브라우저의 필터에서 숨기기'}
            onClick={()=>{
              if(chosen.has(id))toggle(id);
              update({hidden:hidden?prefs.hidden.filter(x=>x!==id):[...prefs.hidden,id]});
            }}>{hidden?<ArchiveRestore size={16}/>:<Archive size={16}/>}</button>
        </div>)}
        {!results.length && <p className="hint">표시할 {title} 항목이 없습니다.</p>}
      </div>
      <div className="cycle-actions">
        <button className="quiet" disabled={!selected.length} onClick={()=>onChange([])}>선택 해제</button>
        <button className="primary" onClick={()=>setOpen(false)}>완료 · {selected.length}개 선택</button>
      </div>
    </Modal>}
  </section>;
}
