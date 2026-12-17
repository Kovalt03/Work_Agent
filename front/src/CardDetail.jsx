import React,{useEffect,useState} from 'react';
import {Clock3,PlayCircle,CheckCircle2,CalendarDays,Pencil,X,MessageCircle} from 'lucide-react';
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
  const [reason,setReason]=useState('');
  const changedPriority=task.id && priority!==task.priority;
  function submit(event) {
    event.preventDefault();
    if(!title.trim()||busy) return;
    const fields={content:title.trim(),description:description.trim(),priority,status,
      due_at:due?new Date(due).toISOString():null};
    if(task.id) {
      if(due===localDate(task.due_at)) delete fields.due_at;
      if(!changedPriority) delete fields.priority;
      else fields.override_reason=reason.trim();
      if(status===task.status) delete fields.status;
      fields.expected_version=task.version;
    }
    if(!task.id && selected.length)fields.classifications=selected.map(({kind,name})=>({kind,name}));
    save(fields);
  }
  return <form className="form card-fields" onSubmit={submit}>
    <label>업무 제목<input data-initial-focus autoFocus required placeholder="업무 제목을 입력하세요" maxLength={10000} value={title} onChange={e=>setTitle(e.target.value)}/></label>
    <label>업무 내용<textarea rows={4} placeholder="목표나 참고할 내용을 입력하세요" maxLength={10000} value={description} onChange={e=>setDescription(e.target.value)}/></label>
    {!task.id && <LabelPicker labels={labels} selected={selected} busy={busy}
      addLabel={label=>{setSelected(prev=>[...prev,label]);return true;}}
      removeLabel={label=>setSelected(prev=>prev.filter(l=>l!==label))}/>}
    <div className="field-row">
      {!task.archived_board_id && <label>처리 상태<select value={status} onChange={e=>setStatus(e.target.value)}>
        {Object.entries(taskStatuses).filter(([id])=>task.id||['todo','in_progress','done'].includes(id))
          .map(([id,name])=><option key={id} value={id}>{name}</option>)}
      </select></label>}
      <label>우선순위<select value={priority} onChange={e=>setPriority(e.target.value)}>
        {['P0','P1','P2','P3'].map(p=><option key={p}>{p}</option>)}</select></label>
    </div>
    {changedPriority && <label>우선순위 변경 사유<input required value={reason} onChange={e=>setReason(e.target.value)}/></label>}
    <label>마감 일시<input type="datetime-local" value={due} onChange={e=>setDue(e.target.value)}/></label>
    <div className="cycle-actions"><button type="button" className="secondary" onClick={cancel}>취소</button>
      <button className="primary" disabled={busy||!title.trim()||(changedPriority&&!reason.trim())}>{task.id?'저장':'업무 등록'}</button></div>
  </form>;
}

export function CardDetail({task,act,busy,locked,data,onClose,onTransfer}) {
  const [editing,edit]=useState(null);
  return <section className="card-facts">
    <header><strong>업무 상세</strong>
      {!editing && <button className="secondary" disabled={locked||busy} onClick={()=>edit(task)}><Pencil size={14}/> 수정</button>}
      {onClose && <button className="icon-button" aria-label="상세 닫기" onClick={onClose}><X size={19}/></button>}
    </header>
    {editing ? <>
      <CardForm task={editing} busy={busy||locked} cancel={()=>edit(null)} save={async body=>{
        if(await act(()=>api('/tasks/'+task.id,{method:'PATCH',body}),'업무를 저장했습니다.')) edit(null);
      }}/>
    </> : <>
      <h2>{task.content}</h2>
      <div className="detail-badges"><span className="filter-pill" data-state={task.status}>{taskStatuses[task.status]}</span>
        <span className={'priority '+task.priority}>{task.priority}</span>
        {task.priority_result.quick_win && <span className="badge">빠른 처리</span>}
      </div>
      <dl>
        {[
          ['생성',Clock3,task.created_at,'기록 없음'],
          ['작업 시작',PlayCircle,task.started_at,task.completed_at?'시작 기록 없음':'시작 전'],
          ['작업 완료',CheckCircle2,task.completed_at,'미완료'],
          ['마감 일시',CalendarDays,task.due_at,'마감 미정']
        ].map(([name,Icon,value,empty])=><React.Fragment key={name}>
          <dt><Icon size={16}/>{name}</dt>
          <dd>{value?<time dateTime={value}>{new Date(value).toLocaleString('ko-KR',{dateStyle:'medium',timeStyle:'short'})}</time>
            :<span className="hint">{empty}</span>}</dd>
        </React.Fragment>)}
      </dl>
      <h3>업무 내용</h3>
      <p>{task.description||'등록된 내용이 없습니다.'}</p>
      {task.archived_board_id && <div className="archive-transfer"><label htmlFor="archive-status">처리 상태</label><select id="archive-status" aria-describedby="transfer-help" value={task.status} disabled={busy||locked} onChange={e=>onTransfer(e.target.value)}>
        {Object.entries(taskStatuses).map(([id,name])=><option value={id} key={id}>{name}</option>)}</select><small id="transfer-help">상태를 바꾸면 현재 보드로 이동할지 확인합니다.</small></div>}
    </>}
    <Classifications task={task} catalog={data.classification} act={act} busy={busy}/>
  </section>;
}

export function Comments({task,act,busy,headingRef}) {
  const [author,setAuthor]=useState(()=>{try{return localStorage.getItem('onavi-name')||'';}catch{return '';}});
  const [content,setContent]=useState('');
  const [comments,setComments]=useState([]);
  const [loadError,setLoadError]=useState('');
  useEffect(()=>{
    if(!task.comment_count){setComments([]);return;}
    let active=true;
    setLoadError('');
    api('/tasks/'+task.id+'/comments').then(result=>{if(active)setComments(result.items);})
      .catch(e=>{if(active)setLoadError(e.message);});
    return ()=>{active=false;};
  },[task.id,task.comment_count]);
  async function submit(e) {
    e.preventDefault();
    if(!author.trim()||!content.trim()||busy)return;
    if(await act(()=>api('/tasks/'+task.id+'/comments',{method:'POST',body:{author,content}}),'댓글을 등록했습니다.')){
      try{localStorage.setItem('onavi-name',author.trim());}catch{}
      setContent('');
    }
  }
  return <section className="conversation">
    <h3 tabIndex={-1} ref={headingRef}><MessageCircle size={17}/> 댓글 {task.comment_count||0}</h3>
    {loadError && <p role="alert">{loadError}</p>}
    {comments.map(c=><article key={c.id}>
      <span>{c.author[0]}</span><div><strong>{c.author}</strong>
        <time>{new Date(c.created_at).toLocaleString('ko-KR',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'})}</time>
        <p>{c.content}</p></div>
    </article>)}
    <form onSubmit={submit}>
      <input aria-label="표시 이름" placeholder="표시 이름" value={author} maxLength={40} disabled={busy} onChange={e=>setAuthor(e.target.value)}/>
      <textarea aria-label="댓글" placeholder="댓글을 입력하세요" rows={2} value={content} maxLength={3000} disabled={busy} onChange={e=>setContent(e.target.value)}/>
      <button className="primary" disabled={busy||!author.trim()||!content.trim()}>등록</button>
    </form>
  </section>;
}
