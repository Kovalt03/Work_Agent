import React from 'react';
import { taskStatuses } from './TaskProgress';

export const sortOptions = [
  ['priority', '우선순위 높은 순'], ['due', '마감일 가까운 순'],
  ['received-desc', '메일 도착 최신순'], ['received-asc', '메일 도착 오래된 순'],
  ['completed', '완료 최신순'],
];
const timestamp = value => { const n = Date.parse(value); return Number.isFinite(n) ? n : null; };
function compareDates(a, b, descending = false) {
  const x = timestamp(a), y = timestamp(b);
  if (x === null || y === null) return x === y ? 0 : x === null ? 1 : -1;
  return descending ? y - x : x - y;
}
export function sortTasks(tasks, mails, order) {
  const received = new Map(mails.map(m => [m.id, m.received_at]));
  const rank = t => ({P0:0,P1:1,P2:2,P3:3}[t.priority] ?? 4);
  return [...tasks].sort((a,b) => {
    let result = 0;
    if (order === 'priority') result = rank(a) - rank(b) || compareDates(a.due_at,b.due_at);
    if (order === 'due') result = compareDates(a.due_at,b.due_at) || rank(a)-rank(b);
    if (order.startsWith('received-')) result = compareDates(received.get(a.mail_id), received.get(b.mail_id), order === 'received-desc');
    if (order === 'completed') result = compareDates(a.completed_at,b.completed_at,true);
    return result || a.id.localeCompare(b.id);
  });
}
export function TaskSort({value, onChange}) {
  return <label className="task-sort">정렬<select aria-label="업무 정렬" value={value} onChange={e=>onChange(e.target.value)}>{sortOptions.map(([id,label])=><option key={id} value={id}>{label}</option>)}</select></label>;
}

export default function TaskWorkspace({tasks, allTasks, activeId, onSelect, onBack, query, setQuery, order, setOrder, children, loading}) {
  const task = allTasks.find(t => t.id === activeId);
  return <div className="task-workspace">
    <aside className="task-browser" aria-label="업무 카드 목록">
      <div className="task-browser-heading"><h2>업무 목록 <span>{tasks.length}</span></h2><button className="quiet" onClick={onBack}>보드로 돌아가기</button></div>
      <input className="task-search" aria-label="상세 페이지 업무 검색" placeholder="업무 내용 검색" value={query} onChange={e=>setQuery(e.target.value)}/>
      <TaskSort value={order} onChange={setOrder}/>
      <div className="task-browser-scroll">{tasks.map(t=><button key={t.id} className={`task-browser-card ${t.id===activeId?'selected':''}`} aria-current={t.id===activeId?'page':undefined} onClick={()=>onSelect(t.id)}>
        <div><span className={`priority ${t.priority}`}>{t.priority}</span><span className="badge">{taskStatuses[t.status]}</span></div>
        <strong>{t.content}</strong><small>{t.due_at ? `마감 ${new Date(t.due_at).toLocaleDateString('ko-KR')}` : '마감 없음'}</small>
      </button>)}{!tasks.length&&<p className="subtle">검색 결과가 없습니다.</p>}</div>
    </aside>
    <section className="task-workspace-detail" aria-label="선택한 업무 관리">
      {loading ? <p>업무를 불러오는 중…</p> : task ? children : <div className="empty"><h2>{activeId?'업무를 찾을 수 없습니다':'업무를 선택해 주세요'}</h2><p>왼쪽 목록에서 관리할 업무를 선택하세요.</p></div>}
    </section>
  </div>;
}
