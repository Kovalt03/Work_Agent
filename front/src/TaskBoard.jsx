import React,{useState} from 'react';
import {TaskSort} from './TaskSort';
import {taskStatuses} from './TaskProgress';
export default function TaskBoard({tasks,sortOrder,setSortOrder,activeId,onOpen,renderDetail}) {
  const [group,setGroup]=useState('priority');
  const groups=new Map();
  for(const task of tasks){
    const names=group==='priority'?[task.priority]:group==='none'?['전체 업무']:(task.labels||[]).filter(l=>l.kind===group).map(l=>l.name);
    for(const name of names.length?names:['미분류']){if(!groups.has(name))groups.set(name,[]);groups.get(name).push(task);}
  }
  const active=tasks.find(t=>t.id===activeId);
  return <><div className="board-controls"><label className="task-sort">묶어보기<select aria-label="묶어보기" value={group} onChange={e=>setGroup(e.target.value)}><option value="priority">우선순위</option><option value="tag">태그</option><option value="project">프로젝트</option><option value="none">없음</option></select></label><TaskSort value={sortOrder} onChange={setSortOrder}/><span>{tasks.length}개 업무</span></div>
    <div className={`priority-workspace compact-board ${active?'has-detail':''}`}><section className="priority-list" aria-label="업무 목록">{[...groups].sort(([a],[b])=>a.localeCompare(b,'ko')).map(([name,items])=><section className="priority-group" key={name}><h3 className={`priority-group-title ${group==='priority'?name:''}`}>{name}<span>{items.length}건 · {items.filter(t=>t.status==='done').length}건 완료</span></h3>{items.map(t=><button key={t.id} className={`priority-task-open board-task ${activeId===t.id?'active':''}`} onClick={()=>onOpen(t.id)}><span className={`priority ${t.priority}`}>{t.priority}</span><strong>{t.content}</strong><span className="badge">{taskStatuses[t.status]}</span><small>{t.due_at?new Date(t.due_at).toLocaleDateString('ko-KR'):'마감 없음'}</small><span className="classification-row-tags">{(t.labels||[]).map(l=><span className="classification-chip" key={l.id}>#{l.name}</span>)}{t.suggestionCount>0&&<span className="badge amber">분류 제안 {t.suggestionCount}</span>}</span></button>)}</section>)}{!tasks.length&&<p className="empty">조건에 맞는 업무가 없습니다.</p>}</section>
    {active&&<aside className="board-detail" aria-label="업무 상세 패널"><div className="detail-panel-heading"><strong>선택한 업무</strong><button className="quiet" onClick={()=>onOpen(null)}>상세 닫기</button></div>{renderDetail(active)}</aside>}</div></>;
}
