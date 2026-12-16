import React from 'react';
import {Mail, Sparkles, TextQuote, ArrowUpRight, Send} from 'lucide-react';
import {isActiveReply} from './ReplyAssistant';

export default function TaskLinks({task,data,labels,busy,select,showAssistant,startReply}) {
  const sources=data.tasks.filter(t=>t.id===task.id || t.merged_into===task.id);
  const ids=new Set(sources.map(t=>t.id));
  const related=data.workflows.filter(w=>
    (w.linked_task_ids ?? w.items?.map(i=>i.task_id) ?? []).some(id=>ids.has(id)));
  const mailIds=new Set([...sources,...related].map(item=>item.mail_id).filter(Boolean));
  const deliveries=data.deliveries.filter(d=>
    (d.linked_task_ids ?? Object.keys(d.snapshot.completion_actions||{})).some(id=>ids.has(id)));

  if(!mailIds.size && !deliveries.length)return null;
  return <section className="task-links" aria-label="메일과 답장">
    {!!mailIds.size && <h3>관련 메일 · {mailIds.size}</h3>}
    {[...mailIds].map(id=>{
      const mail=data.mails.find(m=>m.id===id);
      const active=data.workflows.find(w=>w.mail_id===id && isActiveReply(w));
      const pending=!active && ['queued','running'].includes(mail?.analysis_status);
      const evidence=sources.filter(t=>t.mail_id===id &&
        (t.priority_result?.human_readable_reason || t.extraction?.evidence?.length));
      return <article key={id}>
        <button className="mail-link" onClick={()=>select({kind:'mail',id})}>
          <Mail size={17}/><span><strong>{mail?.subject||active?.subject||'(제목 없음)'}</strong>
            <small>{[mail?.sender?.name||mail?.sender?.email,'원문 보기'].filter(Boolean).join(' · ')}</small>
          </span><ArrowUpRight size={16}/>
        </button>
        {!!evidence.length && <details>
          <summary><TextQuote size={15}/> 분석 근거</summary>
          {evidence.map(t=><div key={t.id}>
            {evidence.length>1 && <strong>{t.content}</strong>}
            <p>{t.priority_result?.human_readable_reason}</p>
            {t.extraction?.evidence?.map((e,i)=><blockquote key={i}>{e.quote}</blockquote>)}
          </div>)}
        </details>}
        <button className="assist-link" disabled={busy||pending}
          onClick={()=>active?showAssistant(active.id):startReply(id)}>
          <Sparkles size={16}/>{active?'답장 도우미 열기':pending?'메일 분석 중':'답장 시작하기'}
          {active && <small>{labels[active.status]}</small>}
        </button>
      </article>;
    })}
    {!!deliveries.length && <details><summary>발송 기록 · {deliveries.length}</summary>
      {deliveries.map(d=><button className="mail-link" key={d.id} onClick={()=>select({...d,kind:'delivery'})}>
        <Send size={16}/><span>{d.snapshot.subject}<small>{labels[d.status]||d.status} · {new Date(d.created_at).toLocaleString('ko-KR')}</small></span>
        <ArrowUpRight size={16}/>
      </button>)}
    </details>}
  </section>;
}
