import React,{useState} from 'react';
import {Plus,X} from 'lucide-react';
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
    if(await act(()=>api('/classifications',{method:'POST',body:{kind,name}}),title+' ‘'+name+'’ 등록 완료')){
      setDraft(null);
      onCreated?.();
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

export function TagFilter({labels, selected, onChange, mode, onModeChange,act,busy}) {
  const [query, setQuery] = useState('');
  const all = mode === 'all';
  const search = query.trim().toLocaleLowerCase();
  const visible = labels.filter(label => selected.includes(label.id) ||
    label.name.toLocaleLowerCase().includes(search));

  return <section className="board-tags" aria-label="태그 필터">
    <div className="board-tag-tools">

      <button type="button" className="tag-mode" role="switch" aria-checked={all}
        aria-label="태그 모두 포함 (AND)" onClick={() => onModeChange(all ? 'any' : 'all')}>
        <span>OR</span><i aria-hidden="true"/><span>AND</span>
      </button>
      <span>{all ? '모두 포함' : '하나라도 포함'}</span>
      <input type="search" aria-label="태그 필터 검색" placeholder="유형 검색"
        value={query} onChange={e => setQuery(e.target.value)}/>
      {selected.length > 0 && <button type="button" className="quiet"
        onClick={() => onChange([])}>태그 선택 해제</button>}
    </div>
    <div className="board-tag-list"><strong>업무 유형</strong>
      {act && <AddLabel kind="tag" labels={labels} act={act} busy={busy} initial={query} onCreated={()=>setQuery('')}/>}
      {visible.map(({id, name}) => {
        const active = selected.includes(id);
        return <button key={id} type="button" aria-pressed={active}
          onClick={() => onChange(active ? selected.filter(item => item !== id) : [...selected, id])}>
          <span aria-hidden="true">{active ? '✓' : '#'}</span> {name}
        </button>;
      })}
      {!visible.length && search && <span>일치하는 유형이 없습니다.</span>}
    </div>
  </section>;
}
