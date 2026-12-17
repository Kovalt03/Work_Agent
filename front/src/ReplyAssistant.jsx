import SearchField from './SearchField';
import React,{useEffect,useRef,useState} from 'react';
import {Inbox, Sparkles} from 'lucide-react';
import {api} from './api';

const states = {
  waiting_user:'정보 필요', draft_ready:'초안 준비', planning:'질문 준비 중',
  generating:'초안 작성 중', queued_send:'발송 대기', sending:'발송 중',
  merge_review:'재검토 필요', generation_failed:'생성 실패', send_unknown:'발송 확인 필요',
};
export function isActiveReply(w) {
  return Object.hasOwn(states,w.status);
}

export function ReplyAssistant({data, replies, selectedId, select, renderEditor, openInbox}) {
  const [search,setSearch] = useState('');
  const [status,setStatus] = useState('');
  const mails = new Map(data.mails.map(m=>[m.id,m]));
  const results = replies.filter(w=>{
    const m=mails.get(w.mail_id);
    return (!status || w.status===status) &&
      [w.subject,m?.sender.name,m?.sender.email].join(' ').toLowerCase().includes(search.trim().toLowerCase());
  });
  const selected = replies.find(w=>w.id===selectedId) || results[0];
  const [seen,setSeen] = useState(()=>{
    try { return new Set(JSON.parse(localStorage.getItem('orbit-opened-replies') || '[]')); }
    catch { return new Set(); }
  });
  useEffect(()=>{
    if (!selected || seen.has(selected.id)) return;
    const updated = new Set([...seen,selected.id].slice(-500));
    setSeen(updated);
    try { localStorage.setItem('orbit-opened-replies',JSON.stringify([...updated])); } catch {}
  },[selected?.id,seen]);
  // Keep a new arrival from interrupting a reply in progress.
  useEffect(()=>{
    if (selected && selected.id!==selectedId) select(selected.id);
    if (selected && status && selected.status!==status) setStatus('');
  },[selected?.id,selected?.status,status,selectedId,select]);
  const mail = mails.get(selected?.mail_id);
  const byMail=new Map();
  for(const t of data.tasks){
    if(t.merged_into||!t.mail_id)continue;
    if(!byMail.has(t.mail_id))byMail.set(t.mail_id,[]);
    byMail.get(t.mail_id).push(t);
  }
  const tasks=byMail.get(mail?.id)||[];
  const list = results.map(w=>{
    const m=mails.get(w.mail_id);
    const related=byMail.get(w.mail_id)||[];
    const priority = related.map(t=>t.priority).sort()[0];
    const missing = w.questions.filter(q=>q.required && !w.answers[q.question_id]?.value).length;
    return <button key={w.id} aria-pressed={selected===w} onClick={()=>select(w.id)}>
      <span><span className={'reply-state '+w.status}>{states[w.status]}</span>
        {!seen.has(w.id) && selected!==w && <span className="new-task">NEW</span>}</span>
      <strong>{w.subject||'(제목 없음)'}</strong>
      <small>{m?.sender.name || m?.sender.email}{priority && ' · '+priority}{missing>0 && w.status==='waiting_user' ? ' · 필수 질문 '+missing+'개':''}</small>
    </button>;
  });
  return <div className="reply-grid">
    <section className="reply-inbox" aria-label="답장할 메일">
      <h2>답장할 메일 · {results.length}</h2>
      <SearchField label="답장 검색" placeholder="제목, 보낸 사람 검색" value={search}
        onChange={value=>{setSearch(value);select(null);}}/>
      <select aria-label="답장 상태" value={status} onChange={e=>{setStatus(e.target.value);select(null);}}>
        <option value="">모든 상태</option>
        {Object.entries(states).map(([id,label])=><option key={id} value={id}>{label}</option>)}
      </select>
      <div className="reply-options">{list.length ? list : <p>{replies.length?'검색 조건에 맞는 메일이 없습니다.':'답장을 기다리는 메일이 없습니다.'}</p>}</div>
      <button className="secondary" onClick={openInbox}><Inbox size={15}/> 메일함에서 추가</button>
    </section>
    {selected && mail ? <React.Fragment key={selected.id}>
      <section className="reply-original" aria-label="원본 메일">
        <h2>원본 메일</h2>
        <h3>{mail.subject||'(제목 없음)'}</h3>
        <strong>{mail.sender.name}</strong> &lt;{mail.sender.email}&gt;
        <small>{mail.received_at && new Date(mail.received_at).toLocaleString('ko-KR')}</small>
        {tasks.length>0 && <details open className="reply-requests">
          <summary>관련 업무 · {tasks.length}</summary>
          {tasks.map(t=><p key={t.id}><span className={'priority '+t.priority}>{t.priority}</span> {t.content}</p>)}
        </details>}
        <pre className="mail-body">{mail.body}</pre>
      </section>
      <section className="reply-editor" aria-label="답장 작성">
        <h2><Sparkles size={17}/> 답장 도우미</h2>
        {renderEditor(selected)}
      </section>
    </React.Fragment> : <section className="reply-empty"><h2>답장 도우미</h2>
      <p>메일함에서 받은 메일을 열고 ‘답장 도우미로 열기’를 선택하세요.</p></section>}
  </div>;
}

export function AnswerForm({w,act,busy}) {
  const storageKey = 'orbit-reply:'+w.id+':'+w.version;
  const [answers,setAnswers] = useState(()=>{
    try { return JSON.parse(sessionStorage.getItem(storageKey)) || w.answers; }
    catch { return w.answers; }
  });
  const [changed,setChanged] = useState(()=>answers!==w.answers);
  const [composing,setComposing] = useState(false);
  const [retry,setRetry] = useState(false);
  const submitting = useRef(false);
  function update(q,value,unknown=false) {
    const next={...answers,[q.question_id]:{question_id:q.question_id,value,unknown}};
    setAnswers(next);
    setChanged(true);
    setRetry(false);
    try { sessionStorage.setItem(storageKey,JSON.stringify(next)); } catch { /* Storage may be disabled. */ }
  }
  const ready = w.questions.every(q=>!q.required || answers[q.question_id]?.value?.trim());
  async function submit() {
    if (submitting.current || busy || !ready) return;
    submitting.current=true;
    const entries=w.questions.map(q=>{
      const a=answers[q.question_id];
      return a?.value?.trim() ? a : {question_id:q.question_id,value:null,unknown:true};
    });
    const ok=await act(()=>api('/reply-workflows/'+w.id+'/answers',{method:'PUT',body:{
      expected_version:w.version,answers:entries
    }}),'답변을 저장했습니다. 초안을 준비합니다.');
    if (ok) {
      try { sessionStorage.removeItem(storageKey); } catch { /* Storage may be disabled. */ }
    } else setRetry(true);
    submitting.current=false;
  }
  const submitRef=useRef(submit);
  submitRef.current=submit;
  useEffect(()=>{
    if (!changed || !ready || composing || busy || retry) return;
    const timer=setTimeout(()=>submitRef.current(),1400);
    return ()=>clearTimeout(timer);
  },[answers,changed,ready,composing,busy,retry]);
  return <fieldset disabled={busy} className="reply-questions">
    <legend>답장에 필요한 정보</legend>
    {w.questions.map(q=>{
      const a=answers[q.question_id];
      const props={value:a?.value||'',disabled:!!a?.unknown,onChange:e=>update(q,e.target.value)};
      return <div key={q.question_id}>
        <label>{q.prompt}{q.required?' (필수)':' (선택)'}
          {q.answer_type==='choice'?<select {...props}><option value="">선택하세요</option>
            {q.options.map(o=><option key={o}>{o}</option>)}</select>:
            q.answer_type==='date'?<input type="date" {...props}/>:
            <textarea {...props} rows={2} maxLength={10000} onCompositionStart={()=>setComposing(true)}
              onCompositionEnd={()=>setComposing(false)}/>}
        </label>
        <small>{q.reason}</small>
        <label className="checkbox"><input type="checkbox" checked={!!a?.unknown}
          onChange={e=>update(q,e.target.checked?null:'',e.target.checked)}/>아직 알 수 없어요</label>
      </div>;
    })}
    <p className="hint">{retry?'저장에 실패했습니다. 다시 시도해 주세요.':ready && changed?'입력을 멈추면 자동으로 초안을 만듭니다.':'필수 답변을 입력하면 아래에 초안이 생성됩니다.'}</p>
    <button className="secondary" disabled={!ready} onClick={submit}>지금 초안 생성</button>
  </fieldset>;
}
