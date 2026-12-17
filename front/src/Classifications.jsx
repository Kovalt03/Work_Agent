import React,{useId,useState} from 'react';
import {Search,Plus,X,Folder,Hash} from 'lucide-react';

function Suggestion({suggestion,review,busy}) {
  const [name,setName]=useState(suggestion.name);
  return <div className="classification-suggestion">
    <span className="badge amber">{kinds[suggestion.kind]} 제안</span>
    <input aria-label={suggestion.name+' 제안 이름'} maxLength={80} value={name}
      onChange={e=>setName(e.target.value)} onKeyDown={e=>{if(e.key==='Enter')e.preventDefault();}}/>
    <p className="hint">{suggestion.reason}</p>
    <div>
      <button type="button" className="secondary" disabled={busy||!clean(name)} onClick={()=>review(suggestion,clean(name))}>확인하고 적용</button>
      <button type="button" className="quiet" disabled={busy} onClick={()=>review(suggestion)}>제외</button>
    </div>
  </div>;
}

export function Suggestions({pending,review,busy}){
  return pending.length>0 && <details><summary>추천 분류 · {pending.length}</summary>
    {pending.map(s=><Suggestion key={s.id} suggestion={s} review={review} busy={busy}/>)}
  </details>;
}

export const kinds={project:'프로젝트',tag:'업무 유형'};
export const clean=value=>value.normalize('NFKC').replace(/\s+/g,' ').replace(/^[ #]+|[ #]+$/g,'');

export default function Classifications({task}) {
  return <section className="label-summary">
    {Object.entries(kinds).map(([kind,title])=>{
      const labels=(task.labels||[]).filter(l=>l.kind===kind);
      return <div key={kind}>
        <h3>{title}</h3>
        <div className="classification-chips">
          {labels.length?labels.map(l=><span className={'classification-chip '+kind} key={l.id}>
            {kind==='project'?<Folder size={13}/>:<Hash size={13}/>}{l.name}
          </span>):<span className="hint">미지정</span>}
        </div>
      </div>;
    })}
    {task.suggestionCount>0 && <small className="hint">수정에서 추천 분류 {task.suggestionCount}건을 확인할 수 있습니다.</small>}
  </section>;
}

export const labelKey=l=>l.kind+':'+clean(l.name).toLowerCase();

export function LabelPicker({labels,selected,busy,addLabel,removeLabel}) {
  const [query,setQuery]=useState('');
  const [open,setOpen]=useState(false);
  const [index,setIndex]=useState(-1);
  const listId=useId();
  const term=clean(query);
  const key=term.toLowerCase();
  const assigned=new Set(selected.map(labelKey));
  const matches=labels.filter(l=>l.name.toLowerCase().includes(key));
  const options=matches.filter(l=>!assigned.has(labelKey(l)))
    .sort((a,b)=>Number(b.name.toLowerCase().startsWith(key))-Number(a.name.toLowerCase().startsWith(key)));
  if(term) for(const kind of Object.keys(kinds)) {
    if(!assigned.has(labelKey({kind,name:term})) && !matches.some(l=>l.kind===kind && l.name.toLowerCase()===key))
      options.push({kind,name:term});
  }
  const active=index>=0 && index<options.length?index:(options[0]?.id?0:-1);
  async function add(label) {
    if(busy)return;
    if(await addLabel(label)) {
      setQuery('');setIndex(-1);setOpen(false);
    }
  }
  function navigate(e) {
    if(e.nativeEvent.isComposing || e.keyCode===229)return;
    if(e.key==='Escape' && open){e.stopPropagation();setOpen(false);return;}
    if(e.key==='Enter'){
      e.preventDefault();
      if(!open)setOpen(true);
      else if(options[active]) add(options[active]);
    }
    if(['ArrowDown','ArrowUp'].includes(e.key) && options.length){
      e.preventDefault();
      const next=open && active>=0?(active+(e.key==='ArrowDown'?1:-1)+options.length)%options.length:0;
      setOpen(true);setIndex(next);
      document.getElementById(listId+'-'+next)?.scrollIntoView?.({block:'nearest'});
    }
  }
  return <section className="label-editor">
    <h3>프로젝트 · 업무 유형</h3>
    {selected.length>0 && <div className="classification-chips">
      {selected.map(l=><button type="button" key={labelKey(l)} className={'classification-chip '+l.kind} disabled={busy}
        aria-label={kinds[l.kind]+' '+l.name+' 해제'}
        onClick={()=>removeLabel(l)}>
        {l.kind==='project'?<Folder size={13}/>:<Hash size={13}/>}<span>{l.name}</span><X size={13}/>
      </button>)}
    </div>}
    <div className="label-search" onBlur={e=>{if(!e.currentTarget.contains(e.relatedTarget))setOpen(false);}}>
      <label><Search size={16}/><input role="combobox" autoComplete="off" maxLength={80}
        aria-label="프로젝트 또는 업무 유형 검색" placeholder="프로젝트 또는 업무 유형 검색" value={query}
        aria-expanded={open} aria-controls={listId} aria-autocomplete="list"
        aria-activedescendant={open && active>=0?listId+'-'+active:undefined}
        readOnly={busy} onFocus={()=>setOpen(true)} onClick={()=>setOpen(true)} onKeyDown={navigate}
        onChange={e=>{setQuery(e.target.value);setIndex(-1);setOpen(true);}}/></label>
      {open && <div role="listbox" id={listId} aria-label="분류 검색 결과">
        {options.map((l,i)=><button type="button" key={l.id||'new-'+l.kind} id={listId+'-'+i} role="option"
          tabIndex={-1} aria-selected={active===i} disabled={busy} onMouseDown={e=>e.preventDefault()}
          onClick={()=>add(l)}>
          <span className={'classification-chip '+l.kind}>{kinds[l.kind]}</span>
          <span>{l.name}</span>{!l.id && <small><Plus size={13}/>새로 만들기</small>}
        </button>)}
        {!options.length && <p className="hint">{term?'이미 추가한 분류입니다.':'이름을 입력해 새 분류를 만드세요.'}</p>}
      </div>}
    </div>
  </section>;
}
