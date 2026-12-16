import React from 'react';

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
  const position = t => t.board_position ?? Number.MAX_SAFE_INTEGER;
  return [...tasks].sort((a,b) => {
    let result = 0;
    if (order === 'priority') result = rank(a) - rank(b) || position(a) - position(b) || compareDates(a.due_at,b.due_at);
    if (order === 'due') result = compareDates(a.due_at,b.due_at) || rank(a)-rank(b);
    if (order.startsWith('received-')) result = compareDates(received.get(a.mail_id), received.get(b.mail_id), order === 'received-desc');
    if (order === 'completed') result = compareDates(a.completed_at,b.completed_at,true);
    return result || a.id.localeCompare(b.id);
  });
}
export function TaskSort({value, onChange}) {
  return <label className="task-sort">정렬<select aria-label="업무 정렬" value={value} onChange={e=>onChange(e.target.value)}>{sortOptions.map(([id,label])=><option key={id} value={id}>{label}</option>)}</select></label>;
}
