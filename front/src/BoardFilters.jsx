import React from 'react';
import {X} from 'lucide-react';
import {taskStatuses} from './TaskProgress';

const attention=['waiting_user','draft_ready','merge_review','generation_failed','send_unknown'];
const shortcuts=[
  ['unread','미확인','아직 열지 않은 업무'],
  ['overdue','기한 초과','마감 시각이 지난 미완료 업무'],
  ['today','오늘 마감','오늘 남은 시간에 마감하는 미완료 업무'],
  ['urgent','우선 확인','미완료 업무 중 P0 또는 P1'],
  ['reply','답장 필요','연결된 답장의 입력, 검토 또는 오류 확인이 필요한 업무'],
];
const groups=[
  ['마감',[['soon','내일부터 7일'],['undated','마감일 없음']]],
  ['상태',Object.entries(taskStatuses)],
  ['우선순위',['P0','P1','P2','P3'].map(p=>[p,p])],
  ['등록 경로',[['mail','메일 기반'],['manual','직접 등록']]],
  ['업무 관리',[['quick','빠른 처리'],['pending','분류 확인 필요'],['noProject','프로젝트 없음'],['noTag','태그 없음'],['comments','댓글 있음']]],
];
const advanced=groups.flatMap(([,options])=>options);
const dates=['overdue','today','soon','undated'];

export function toggleFilter(values,id) {
  if(values.includes(id))return values.filter(v=>v!==id);
  // Deadline shortcuts describe mutually exclusive time windows.
  return [...values.filter(v=>!dates.includes(id)||!dates.includes(v)),id];
}

export function prepareTasks(tasks,data,now=new Date()) {
  const tomorrow=new Date(now.getFullYear(),now.getMonth(),now.getDate()+1);
  const weekEnd=new Date(now.getFullYear(),now.getMonth(),now.getDate()+8);
  const mailById=new Map(data.mails.map(m=>[m.id,m]));
  const canonical=new Map(data.tasks.map(t=>[t.id,t.merged_into||t.id]));
  const needsReply=new Set();
  const sources=new Map();
  function addSource(id,mailId) {
    const key=canonical.get(id);
    if(!mailId||!key)return;
    if(!sources.has(key))sources.set(key,new Set());
    sources.get(key).add(mailId);
  }
  for(const t of data.tasks)addSource(t.id,t.mail_id);
  for(const w of data.workflows){
    for(const id of w.linked_task_ids ?? w.items?.map(i=>i.task_id) ?? []){
      addSource(id,w.mail_id);
      if(attention.includes(w.status))needsReply.add(canonical.get(id));
    }
  }
  return tasks.map(t=>{
    const open=!['done','cancelled'].includes(t.status);
    const due=t.due_at?Date.parse(t.due_at):NaN;
    const mailText=[...(sources.get(t.id)||[])].flatMap(id=>{
      const m=mailById.get(id);
      return [m?.subject,m?.sender?.name,m?.sender?.email];
    });
    const flags={
      unread:t.viewed_at===null, urgent:open && ['P0','P1'].includes(t.priority),
      imminent:open && due>=now && due-now<=3*60*60*1000,
      overdue:open && due<now, today:open && due>=now && due<tomorrow,
      soon:open && due>=tomorrow && due<weekEnd, undated:open && !t.due_at,
      reply:needsReply.has(t.id), quick:open && t.priority_result?.quick_win,
      pending:t.suggestionCount>0, comments:t.comments.length>0,
      noProject:!t.labels.some(l=>l.kind==='project'), noTag:!t.labels.some(l=>l.kind==='tag'),
      mail:!!t.mail_id, manual:!t.mail_id,
    };
    return {...t,flags,searchText:[t.content,t.description,...mailText,...t.labels.map(l=>l.name)].join('\n').toLowerCase()};
  });
}

export function filterBoard(tasks,values) {
  const statuses=values.filter(v=>Object.hasOwn(taskStatuses,v));
  const priorities=values.filter(v=>/^P[0-3]$/.test(v));
  const origins=values.filter(v=>v==='mail'||v==='manual');
  const flags=values.filter(v=>!statuses.includes(v)&&!priorities.includes(v)&&!origins.includes(v));
  const base=tasks.filter(t=>(statuses.length?statuses.includes(t.status):t.status!=='cancelled') &&
    (!priorities.length||priorities.includes(t.priority)) &&
    (!origins.length||origins.some(id=>t.flags[id])));
  const items=base.filter(t=>flags.every(id=>t.flags[id]));
  const counts={};
  for(const [id] of shortcuts){
    const other=flags.filter(v=>v!==id && !(dates.includes(id)&&dates.includes(v)));
    counts[id]=base.filter(t=>t.flags[id] && other.every(v=>t.flags[v])).length;
  }
  return {items,counts};
}

export function detailCount(values){
  return advanced.filter(([id])=>values.includes(id)).length;
}

export function BoardFilters({values,change,counts,expanded}) {
  const toggle=id=>change(toggleFilter(values,id));
  const active=advanced.filter(([id])=>values.includes(id));
  return <>
    <div className="quick-filters" role="group" aria-label="빠른 필터">
      {shortcuts.map(([id,name,title])=><button key={id} title={title} data-filter={id}
        aria-pressed={values.includes(id)} onClick={()=>toggle(id)}>{name} <b>{counts[id]}</b></button>)}
    </div>
    {expanded ? <section className="filter-drawer" aria-label="업무 필터">
      {groups.map(([title,options])=><div key={title} role="group" aria-label={title}>
        <strong>{title}</strong>
        {options.map(([id,name])=><button key={id} className="filter-pill"
          data-state={Object.hasOwn(taskStatuses,id)?id:undefined}
          aria-pressed={values.includes(id)} onClick={()=>toggle(id)}>{name}</button>)}
      </div>)}
      <small>마감 기간은 하나만 선택할 수 있어요. 상태·우선순위·등록 경로는 각 항목 안에서 하나라도 맞으면 표시합니다.</small>
    </section> : !!active.length && <div className="applied-filters" aria-label="적용한 상세 조건">
      {active.map(([id,name])=><button key={id} aria-label={name+' 필터 해제'} onClick={()=>toggle(id)}>{name}<X size={13}/></button>)}
    </div>}
  </>;
}
