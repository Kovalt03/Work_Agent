import React,{useState} from 'react';
import {Bell,Mail,Layers3,Clock3,TriangleAlert,Settings2,Check,CheckCheck,Trash2,Sparkles,ChevronRight} from 'lucide-react';
import PushSettings from './PushSettings';
import {api} from './api';

export const eventNames={
  'mail.received':'새 메일',
  'analysis.completed':'업무 분석 완료',
  'analysis.failed':'메일 분석 실패',
  'analysis.review_required':'재분석 결과 확인',
  'reply.input_required':'답변 필요',
  'reply.draft_ready':'답장 초안 준비 완료',
  'reply.sent':'답장 발송 완료',
  'reply.generation_failed':'초안 생성 실패',
  'reply.send_unknown':'발송 결과 확인 필요',
  'task.due_soon':'마감 임박',
};
const urgentTypes=new Set(['task.due_soon','reply.send_unknown','reply.input_required','analysis.failed','reply.generation_failed']);
const date=value=>new Date(value).toLocaleString('ko-KR',{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'});

export function CountBadge({count,label}) {
  if(!count)return null;
  return <span key={count} className="count-badge" title={label+' '+count+'건'} aria-label={label+' '+count+'건'}>
    {count>99?'99+':count}
  </span>;
}

export function markRead(id){
  return api('/notifications/'+id,{method:'PATCH',body:{read:true}});
}

export default function Notifications({data,act,busy,open}) {
  const [tab,setTab]=useState('all');
  const mails=new Map(data.mails.map(m=>[m.id,m]));
  const tasks=new Map(data.tasks.filter(t=>!t.merged_into && !t.archived_board_id && t.status!=='cancelled').map(t=>[t.id,t]));
  const rows=data.notifications.filter(n=>tab==='all'||(!n.read_at && (tab==='unread'||urgentTypes.has(n.type))));
  return <>
    <div className="notice-tools">
      <div className="tabs" role="group" aria-label="알림 필터">
        {[['all','전체'],['unread','읽지 않음'],['urgent','빠른 확인']].map(([id,label])=>
          <button key={id} aria-pressed={id===tab} className={id===tab?'selected':''} onClick={()=>setTab(id)}>{label}</button>)}
      </div>
      <button className="quiet" disabled={busy||!data.unread}
        onClick={()=>act(()=>api('/notifications/read-all',{method:'POST'}),'모든 알림을 읽음 처리했습니다.')}>
        <CheckCheck size={16}/>모두 읽음
      </button>
    </div>
    <div className="notice-feed">
      {rows.map(n=>{
        const {type,payload,mail_id}=n;
        const mail=mails.get(mail_id);
        const due=type==='task.due_soon';
        const warning=type.includes('failed')||type==='reply.send_unknown';
        const Icon=due?Clock3:warning?TriangleAlert:type==='mail.received'?Mail:type.startsWith('reply.')?Sparkles:Layers3;
        const kind=due||warning?'red':type.startsWith('reply.')?'amber':'blue';
        const cards=type==='analysis.completed'?[...tasks.values()].filter(t=>t.mail_id===mail_id):[];
        const task=tasks.get(payload.task_id);
        const title=due && Date.parse(payload.due_at)<=Date.now()?'기한 초과':
          type==='analysis.completed' && payload.task_count?'새 업무 '+payload.task_count+'건':eventNames[type]||type;
        return <article key={n.id} className={'notice-row '+kind} data-unread={!n.read_at}>
          <button className="notice-main" disabled={busy} onClick={()=>open(n,task||cards.find(t=>!t.viewed_at)||cards[0])}>
            <span className="notice-icon"><Icon size={18}/></span>
            <span className="notice-copy">
              <span><strong>{title}</strong>{!n.read_at && <i aria-label="읽지 않음"/>}<time>{date(n.created_at)}</time></span>
              <span>{task?.content||mail?.subject||payload.subject||'제목 없음'}</span>
              {due?<small>마감 {date(payload.due_at)}</small>:mail && <small>{mail.sender.name||mail.sender.email}</small>}
            </span>
          </button>
          {!n.read_at && <button className="notice-read" title="읽음 처리" aria-label={title+' 읽음 처리'}
            disabled={busy} onClick={()=>act(()=>markRead(n.id))}><Check size={16}/></button>}
          {cards.length>1 && <div className="notice-cards">
            {cards.map(t=><button key={t.id} disabled={busy} onClick={()=>open(n,t)}>
              <span>{t.content}</span><ChevronRight size={14}/></button>)}
          </div>}
        </article>;
      })}
      {!rows.length && <div className="empty"><Bell size={30}/>
        <h3>{tab==='urgent'?'빠르게 확인할 알림이 없어요':'새로운 알림이 없어요'}</h3>
        <p>{tab==='urgent'?'마감이 3시간 이내인 업무와 답변 요청, 오류를 표시합니다.':'새 메일과 업무, 답장 소식을 여기에서 확인하세요.'}</p>
      </div>}
    </div>
    <div className="notice-footer">
      <details><summary><Settings2 size={15}/> 브라우저 알림 설정</summary><PushSettings/></details>
      <button className="quiet" disabled={busy} onClick={()=>act(()=>api('/notifications/read',{method:'DELETE'}),'읽은 알림을 삭제했습니다.')}>
        <Trash2 size={14}/>읽은 알림 삭제
      </button>
    </div>
  </>;
}
