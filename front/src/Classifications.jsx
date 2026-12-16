import React,{useId,useState} from 'react';
import {api} from './api';
import {Search,Plus,X,Folder,Hash} from 'lucide-react';

function Suggestion({suggestion,act,busy}) {
  const [name,setName]=useState(suggestion.name);
  return <div className="classification-suggestion"><span className="badge amber">{suggestion.kind==='project'?'프로젝트':'태그'} 제안</span><input aria-label={`${suggestion.name} 제안 이름`} maxLength={80} value={name} onChange={e=>setName(e.target.value)}/><p className="hint">{suggestion.reason}</p><div><button className="secondary" disabled={busy||!name.trim()} onClick={()=>act(()=>api(`/classification-suggestions/${suggestion.id}/review`,{method:'POST',body:{action:'approve',name}}),'분류를 확인하고 적용했습니다.')}>확인하고 적용</button><button className="quiet" disabled={busy} onClick={()=>act(()=>api(`/classification-suggestions/${suggestion.id}/review`,{method:'POST',body:{action:'reject'}}),'제안을 제외했습니다.')}>제외</button></div></div>;
}

const kinds={project:'프로젝트',tag:'태그'};
const clean=value=>value.normalize('NFKC').replace(/\s+/g,' ').replace(/^[ #]+|[ #]+$/g,'');

export default function Classifications({task,catalog,act,busy}) {
  const [query,setQuery]=useState('');
  const [open,setOpen]=useState(false);
  const [index,setIndex]=useState(-1);
  const listId=useId();
  const term=clean(query);
  const key=term.toLowerCase();
  const pending=catalog.suggestions.filter(s=>s.task_id===task.id);
  const assigned=new Set(task.labels.map(l=>l.id));
  const matches=catalog.labels.filter(l=>l.name.toLowerCase().includes(key));
  const options=matches.filter(l=>!assigned.has(l.id))
    .sort((a,b)=>Number(b.name.toLowerCase().startsWith(key))-Number(a.name.toLowerCase().startsWith(key)));
  if(term) for(const kind of Object.keys(kinds)) {
    if(!matches.some(l=>l.kind===kind && l.name.toLowerCase()===key))
      options.push({kind,name:term});
  }
  const active=index>=0 && index<options.length?index:(options[0]?.id?0:-1);
  async function add({name,kind}) {
    if(busy)return;
    if(await act(()=>api('/tasks/'+task.id+'/classifications',{method:'POST',body:{kind,name}}),
      '분류를 추가했습니다.')) {
      setQuery('');setIndex(-1);setOpen(false);
    }
  }
  function navigate(e) {
    if(e.nativeEvent.isComposing || e.keyCode===229)return;
    if(e.key==='Escape'){setOpen(false);return;}
    if(e.key==='Enter' && open){
      e.preventDefault();
      if(options[active]) add(options[active]);
    }
    if(['ArrowDown','ArrowUp'].includes(e.key) && options.length){
      e.preventDefault();
      const next=open && active>=0?(active+(e.key==='ArrowDown'?1:-1)+options.length)%options.length:0;
      setOpen(true);setIndex(next);
      document.getElementById(listId+'-'+next)?.scrollIntoView?.({block:'nearest'});
    }
  }
  return <section className="label-editor">
    <h3>프로젝트 · 태그</h3>
    {task.labels.length>0 && <div className="classification-chips">
      {task.labels.map(l=><button key={l.id} className={'classification-chip '+l.kind} disabled={busy}
        aria-label={kinds[l.kind]+' '+l.name+' 해제'}
        onClick={()=>act(()=>api('/tasks/'+task.id+'/classifications/'+l.id,{method:'DELETE'}),'업무에서 분류를 해제했습니다.')}>
        {l.kind==='project'?<Folder size={13}/>:<Hash size={13}/>}<span>{l.name}</span><X size={13}/>
      </button>)}
    </div>}
    <div className="label-search" onBlur={e=>{if(!e.currentTarget.contains(e.relatedTarget))setOpen(false);}}>
      <label><Search size={16}/><input role="combobox" autoComplete="off" maxLength={80}
        aria-label="프로젝트 또는 태그 검색" placeholder="프로젝트 또는 태그 검색" value={query}
        aria-expanded={open} aria-controls={listId} aria-autocomplete="list"
        aria-activedescendant={open && active>=0?listId+'-'+active:undefined}
        readOnly={busy} onFocus={()=>setOpen(true)} onClick={()=>setOpen(true)} onKeyDown={navigate}
        onChange={e=>{setQuery(e.target.value);setIndex(-1);setOpen(true);}}/></label>
      {open && <div role="listbox" id={listId} aria-label="분류 검색 결과">
        {options.map((l,i)=><button key={l.id||'new-'+l.kind} id={listId+'-'+i} role="option"
          tabIndex={-1} aria-selected={active===i} disabled={busy} onMouseDown={e=>e.preventDefault()}
          onClick={()=>add(l)}>
          <span className={'classification-chip '+l.kind}>{kinds[l.kind]}</span>
          <span>{l.name}</span>{!l.id && <small><Plus size={13}/>새로 만들기</small>}
        </button>)}
        {!options.length && <p className="hint">{term?'이미 추가한 분류입니다.':'이름을 입력해 새 분류를 만드세요.'}</p>}
      </div>}
    </div>
    {pending.length>0 && <details><summary>추천 분류 · {pending.length}</summary>
      {pending.map(s=><Suggestion key={s.id} suggestion={s} act={act} busy={busy}/>)}
    </details>}
  </section>;
}
