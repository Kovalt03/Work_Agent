import React,{useEffect,useRef,useState} from 'react';
import {Clock3,PlayCircle,CheckCircle2,CalendarDays,Pencil,X,Check} from 'lucide-react';
import {api} from './api';
import {taskStatuses} from './TaskProgress';
import Classifications,{LabelPicker} from './Classifications';

function localDate(value) {
  if(!value) return '';
  const date=new Date(value);
  return new Date(date.getTime()-date.getTimezoneOffset()*60000).toISOString().slice(0,16);
}

export function CardForm({task,save,cancel,busy,labels=[]}) {
  const [selected,setSelected]=useState([]);
  const [title,setTitle]=useState(task.content||'');
  const [description,setDescription]=useState(task.description||'');
  const [priority,setPriority]=useState(task.priority||'P2');
  const [status,setStatus]=useState(task.status);
  const [due,setDue]=useState(localDate(task.due_at));
  function submit(event) {
    event.preventDefault();
    if(!title.trim()||busy) return;
    const fields={content:title.trim(),description:description.trim(),priority,status,
      due_at:due?new Date(due).toISOString():null};
    if(selected.length)fields.classifications=selected.map(({kind,name})=>({kind,name}));
    save(fields);
  }
  return <form className="form card-fields" onSubmit={submit}>
    <label>업무 제목<input data-initial-focus autoFocus required placeholder="업무 제목을 입력하세요" maxLength={10000} value={title} onChange={e=>setTitle(e.target.value)}/></label>
    <label>업무 내용<textarea rows={4} placeholder="목표나 참고할 내용을 입력하세요" maxLength={10000} value={description} onChange={e=>setDescription(e.target.value)}/></label>
    <LabelPicker labels={labels} selected={selected} busy={busy}
      addLabel={label=>{setSelected(prev=>[...prev,label]);return true;}}
      removeLabel={label=>setSelected(prev=>prev.filter(l=>l!==label))}/>
    <div className="field-row">
      <label>처리 상태<select value={status} onChange={e=>setStatus(e.target.value)}>
        {Object.entries(taskStatuses).filter(([id])=>['todo','in_progress','done'].includes(id))
          .map(([id,name])=><option key={id} value={id}>{name}</option>)}
      </select></label>
      <label>우선순위<select value={priority} onChange={e=>setPriority(e.target.value)}>
        {['P0','P1','P2','P3'].map(p=><option key={p}>{p}</option>)}</select></label>
    </div>
    <label>마감 일시<input type="datetime-local" value={due} onChange={e=>setDue(e.target.value)}/></label>
    <div className="cycle-actions"><button type="button" className="secondary" onClick={cancel}>취소</button>
      <button className="primary" disabled={busy||!title.trim()}>업무 등록</button></div>
  </form>;
}

function Timestamp({value,empty}) {
  return value?<time dateTime={value}>{new Date(value).toLocaleString('ko-KR',{dateStyle:'medium',timeStyle:'short'})}</time>
    :<span className="hint">{empty}</span>;
}

function InlineField({field,label,value,save,locked,busy,children}) {
  const disabled=busy||locked;
  const [draft,setDraft]=useState(null);
  const [error,setError]=useState('');
  const title=field==='content', due=field==='due_at';
  const current=due?localDate(value):value||'';
  const saving=useRef(false);
  function cancel(){
    if(saving.current)return;
    setDraft(null);
    setError('');
  }
  async function commit(){
    if(disabled || saving.current || !draft)return;
    const text=draft.text.trim();
    if(title && !text){setError('업무 제목을 입력해 주세요.');return;}
    if(text===draft.initial){cancel();return;}
    if(draft.original!==value){
      setError('다른 변경이 있습니다. 입력한 내용을 확인하고 취소 후 다시 편집하세요.');
      return;
    }
    saving.current=true;
    const next=due?(text?new Date(text).toISOString():null):text;
    try{
      if(await save({[field]:next}))setDraft(null);
      else setError('저장하지 못했습니다. 입력값을 확인하고 다시 시도하세요.');
    }finally{saving.current=false;}
  }
  if(!draft)return <button type="button" className={'inline-value '+field} aria-label={label+' 수정'}
    disabled={locked} onClick={()=>setDraft({initial:current,text:current,original:value})}>
    <span>{children}</span><Pencil size={14} aria-hidden="true"/>
  </button>;
  const Editor=title||due?'input':'textarea';
  return <form className={'inline-editor '+field} onSubmit={e=>{e.preventDefault();commit();}}
    onKeyDown={e=>{
      if(e.nativeEvent.isComposing || e.keyCode===229)return;
      if(e.key==='Escape'){e.stopPropagation();cancel();}
      if(!title && !due && (e.ctrlKey||e.metaKey) && e.key==='Enter'){e.preventDefault();commit();}
    }}>
    <Editor autoFocus aria-label={label} type={due?'datetime-local':title?'text':undefined}
      rows={6} maxLength={10000} readOnly={locked||saving.current} value={draft.text}
      onChange={e=>{setError('');setDraft({...draft,text:e.target.value});}}
      onBlur={title?e=>{if(!e.currentTarget.form.contains(e.relatedTarget))commit();}:undefined}/>
    {error && <small role="alert">{error}</small>}
    <div className="inline-actions">
      {due && <button type="button" className="quiet" disabled={disabled} onClick={()=>setDraft({...draft,text:''})}>마감 지우기</button>}
      <button type="button" className="secondary" aria-label={title?'제목 취소':'취소'}
        onMouseDown={e=>e.preventDefault()} onClick={cancel}>{title?<X size={15}/>:'취소'}</button>
      <button type="submit" className="primary" disabled={disabled} aria-label={title?'제목 저장':undefined}>
        {title?<Check size={15}/>:due?'적용':'저장'}
      </button>
    </div>
  </form>;
}

export function CardDetail({task,act,busy,locked,data,onClose,onTransfer}) {
  const [saved,setSaved]=useState(false);
  const pending=useRef(false);
  const disabled=busy||locked;
  useEffect(()=>{
    if(!saved)return;
    const timer=setTimeout(()=>setSaved(false),1800);
    return ()=>clearTimeout(timer);
  },[saved]);
  async function save(fields){
    if(disabled||pending.current)return false;
    pending.current=true;
    setSaved(false);
    const body={expected_version:task.version,...fields};
    const position=fields.priority && !task.archived_board_id && task.status!=='cancelled';
    if(position)Object.assign(body,{expected_position:task.board_position??null,side:'before'});
    else if(fields.priority)body.override_reason='업무 상세에서 우선순위 변경 ('+task.priority+' → '+fields.priority+')';
    try{
      const ok=await act(()=>api('/tasks/'+task.id+(position?'/position':''),{method:position?'PUT':'PATCH',body}));
      if(ok)setSaved(true);
      return ok;
    }finally{pending.current=false;}
  }
  return <section className="card-facts">
    <header><strong>업무 상세</strong>
      <span className="inline-saved" role="status">{saved && <><Check size={14}/>저장됨</>}</span>
      {onClose && <button className="icon-button" aria-label="상세 닫기" onClick={onClose}><X size={19}/></button>}
    </header>
    <InlineField field="content" label="업무 제목" value={task.content} save={save} locked={locked} busy={busy}>{task.content}</InlineField>
    <div className="detail-badges">
      <select className="filter-pill" data-state={task.status} aria-label="처리 상태" value={task.status} disabled={disabled}
        onChange={e=>task.archived_board_id?onTransfer(e.target.value):save({status:e.target.value})}>
        {Object.entries(taskStatuses).map(([id,name])=><option value={id} key={id}>{name}</option>)}
      </select>
      <select className={'priority '+task.priority} aria-label="우선순위" value={task.priority} disabled={disabled}
        onChange={e=>save({priority:e.target.value})}>
        {['P0','P1','P2','P3'].map(p=><option key={p}>{p}</option>)}
      </select>
      {task.priority_result.quick_win && <span className="badge">빠른 처리</span>}
    </div>
    {task.archived_board_id && <small className="hint">상태를 바꾸면 현재 보드로 이동할지 확인합니다.</small>}
    <Classifications task={task} catalog={data.classification} busy={disabled} locked={locked} save={save}/>
    <dl>
      <dt><CalendarDays size={16}/>마감 일시</dt>
      <dd><InlineField field="due_at" label="마감 일시" value={task.due_at} save={save} locked={locked} busy={busy}>
        <Timestamp value={task.due_at} empty="마감 미정"/>
      </InlineField></dd>
    </dl>
    <h3>업무 내용</h3>
    <InlineField field="description" label="업무 내용" value={task.description} save={save} locked={locked} busy={busy}>
      {task.description||<span className="hint">＋ 업무 내용 추가</span>}
    </InlineField>
    <dl>
      {[
        ['생성',Clock3,task.created_at,'기록 없음'],
        ['작업 시작',PlayCircle,task.started_at,task.completed_at?'시작 기록 없음':'시작 전'],
        ['작업 완료',CheckCircle2,task.completed_at,'미완료']
      ].map(([name,Icon,value,empty])=><React.Fragment key={name}>
        <dt><Icon size={16}/>{name}</dt>
        <dd><Timestamp value={value} empty={empty}/></dd>
      </React.Fragment>)}
    </dl>
  </section>;
}
