import Modal from './Modal';
import SearchField from './SearchField';
import React,{useState} from 'react';
import {Plus,X,Star,Archive,ArchiveRestore,Check,Search} from 'lucide-react';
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

const shortcutLimit=8;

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
  const available=ranked.filter(l=>!archived.has(l.id));
  const quick=[...labels.filter(l=>chosen.has(l.id)),...available.filter(l=>!chosen.has(l.id)).slice(0,Math.max(0,shortcutLimit-selected.length))];
  const results=ranked.filter(l=>archived.has(l.id)===hidden && l.name.toLowerCase().includes(query.trim().toLowerCase()));
  const more=available.length-quick.length;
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
    <strong>{title}</strong>
    {act && <AddLabel kind={kind} labels={labels} act={act} busy={busy} onCreated={remember}/>}
    <div className="label-shortcuts">
      {quick.map(({id,name})=><button type="button" key={id} aria-pressed={chosen.has(id)} onClick={()=>toggle(id)}>
        {chosen.has(id)?<Check size={13}/>:favorites.has(id)?<Star size={12} fill="currentColor"/>:null}{name}
      </button>)}
    </div>
    <button type="button" className="label-more" aria-label={title+' 검색 및 관리'} onClick={()=>{setQuery('');setHidden(false);setOpen(true);}}>
      <Search size={14}/>{more>0?'+'+more+' 더보기':'검색 · 관리'}
    </button>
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
      <p className="hint">{hidden?'이 브라우저의 필터에서만 숨겨집니다. 업무 연결은 유지됩니다.':'즐겨찾기와 최근 사용 순입니다. 숫자는 현재 보드의 업무 수입니다.'}</p>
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
