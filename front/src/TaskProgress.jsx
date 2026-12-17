import React, { useEffect, useState } from 'react';
import { Check, CheckCheck, Clock3, MessageSquareText, Play, RotateCcw, Zap } from 'lucide-react';
import { duration } from './WorkTime';
import { api } from './api';

export const taskStatuses = {
  todo: '할 일', in_progress: '진행 중', waiting: '회신 대기', done: '완료', cancelled: '제외',
};
const terminal = ['done', 'cancelled'];
const dateLabel = value => value ? new Date(value).toLocaleString('ko-KR', {
  year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit',
}) : '—';

export function matchesTask(task, filter, query) {
  const statusMatch = (filter === 'board' && task.status !== 'cancelled') || filter === 'all' ||
    (filter === 'open' && !terminal.includes(task.status)) ||
    (filter === 'quick' && !terminal.includes(task.status) && task.priority_result.quick_win) ||
    task.status === filter;
  const term = query.trim().toLowerCase();
  return statusMatch && [task.content, task.description || ''].some(value => value.toLowerCase().includes(term));
}

export function TaskStatusSummary({ tasks, onFilter, answers = 0, onAnswers }) {
  const active = tasks.filter(t => t.status !== 'cancelled');
  const completed = active.filter(t => t.status === 'done').length;
  const percentage = active.length ? Math.round(completed / active.length * 100) : 0;
  const open = active.filter(t => t.status !== 'done');
  const urgent = open.filter(t => ['P0','P1'].includes(t.priority)).length;
  const quick = open.filter(t => t.priority_result?.quick_win).length;
  return <section className="progress-overview" aria-label="업무 진행 현황">
    <div className="progress-heading"><strong>업무 진행 현황</strong><b>{percentage}%</b></div>
    <div className="completion-track" role="progressbar" aria-label="업무 완료율" aria-valuenow={percentage} aria-valuemin={0} aria-valuemax={100}><span style={{ width: `${percentage}%` }}/></div>
    <div className="progress-totals">
      <button onClick={()=>onFilter('open')}>진행할 업무 <strong>{open.length}</strong></button>
      <span title="제외 업무는 집계하지 않습니다">완료 {completed}/{active.length}</span>
    </div>
    <div className="progress-metrics">
      <button onClick={()=>onFilter('urgent')}>우선 확인 (P0·P1) <strong>{urgent}</strong></button>
      <button onClick={()=>onFilter('quick')}>빠르게 처리 가능 <strong>{quick}</strong></button>
      <button onClick={onAnswers}>답변 대기 중 <strong>{answers}</strong></button>
    </div>
    <div className="status-counts">{Object.entries(taskStatuses).filter(([id]) => id !== 'cancelled').map(([id, title]) =>
      <button key={id} className={`status-count ${id}`} onClick={() => onFilter(id)}><i/>{title}<strong>{tasks.filter(t => t.status === id).length}</strong></button>
    )}</div>
  </section>;
}

export function TaskCard({ task, mail, workflow, busy, onOpen, onStatus }) {
  const locked = workflow && ['queued_send', 'sending', 'send_unknown'].includes(workflow.status);
  const reopen = terminal.includes(task.status);
  const nextStatus = reopen || task.status === 'todo' ? 'in_progress' : 'done';
  const ActionIcon = reopen ? RotateCcw : task.status === 'todo' ? Play : Check;
  const actionLabel = reopen ? '다시 진행' : task.status === 'todo' ? '시작' : '완료 처리';
  return <article className={`task-card status-${task.status}`} aria-label={task.content}>
    <button className="task-card-open" onClick={onOpen} aria-label={`${task.content} 상세 보기`}>
      <div className="card-top"><span className={`priority ${task.priority}`}>{task.priority}</span>
        <span className={`badge ${task.priority_result.quick_win ? 'green' : ''}`}>{task.priority_result.quick_win ? <><Zap size={12}/> 빠른 처리</> : task.extraction.work_category}</span>
        <span className={`task-status ${task.status}`}>{taskStatuses[task.status]}</span>
      </div>
      <h3>{task.content}</h3><p className="task-reason">{task.priority_result.human_readable_reason}</p>
      <div className="card-source"><span className="sender-avatar">{mail?.sender.name?.[0] || 'M'}</span><span>{mail?.sender.name || mail?.sender.email}<small>{mail?.sender.department}</small></span></div>
      <div className="card-footer"><span><Clock3 size={13}/>{task.status === 'done' ? `완료 ${dateLabel(task.completed_at)}` : task.due_at ? dateLabel(task.due_at) : `${task.extraction.estimated_duration || '—'}분 예상`}</span>
        {!terminal.includes(task.status) && workflow?.status === 'waiting_user' && <span className="badge amber">답장 정보 필요</span>}
        {!terminal.includes(task.status) && workflow?.status === 'draft_ready' && <span className="badge green">초안 승인 대기</span>}
      </div>
    </button>
    <div className="card-progress-actions">
      <select aria-label={`${task.content} 진행 상태`} value={task.status} disabled={busy || locked} onChange={e => onStatus(e.target.value)}>
        {Object.entries(taskStatuses).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
      </select>
      <button className={`quick-status ${reopen ? 'reopen' : ''}`} disabled={busy || locked} onClick={() => onStatus(nextStatus)}><ActionIcon size={13}/>{actionLabel}</button>
    </div>
    {locked && <small className="task-lock-note">발송 처리 중에는 상태를 변경할 수 없어요.</small>}
  </article>;
}

function changeTitle(entry) {
  const before = entry.before || {}, after = entry.after || {};
  if (before.status !== after.status) return `${taskStatuses[before.status] || before.status} → ${taskStatuses[after.status] || after.status}`;
  const fields = { content: '업무 내용', priority: '우선순위', due_at: '마감', needs_review: '검토 여부' };
  return Object.entries(fields).filter(([key]) => before[key] !== after[key]).map(([,title]) => title).join(' · ') + ' 수정';
}

export function TaskActivity({ task, act, busy, sourceTasks=[] }) {
  const [timing,setTiming]=useState(null);
  const running=timing?.progress_since;
  const liveSeconds=running?Math.max(0,(Date.now()-Date.parse(running))/1000):0;
  const [entries, setEntries] = useState([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [note, setNote] = useState('');
  useEffect(() => {
    let active = true;
    setLoading(true);
    api(`/tasks/${task.id}/history`).then(result => {
      if (active) { setTiming(result.timing); setEntries(result.items); setError(''); }
    }).catch(e => { if (active) setError(e.message); }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [task.id, task.version]);
  async function addNote() {
    // Notes do not change the task/draft version or trigger a new Agent analysis.
    const ok = await act(async () => {
      const saved = await api(`/tasks/${task.id}/notes`, { method: 'POST', body: { content: note } });
      setEntries(previous => [saved, ...previous]);
    }, '진행 메모를 남겼습니다.');
    if (ok) setNote('');
  }
  return <section className="task-activity">
    <h3>진행 기록</h3>
    <div className="task-dates">
      <div><span>최초 진행 시각</span><strong>{dateLabel(timing?.first_progress_at)}</strong></div>
      <div><span>최종 완료 시각</span><strong>{task.completed_at ? dateLabel(task.completed_at) : '미완료'}</strong></div>
      <div><span>누적 작업 시간{running?' · 진행 중':''}</span><strong>{duration(timing?.work_seconds==null?null:timing.work_seconds+liveSeconds)}</strong></div>
      <div><span>생성부터 완료까지</span><strong>{duration(timing?.elapsed_seconds)}</strong></div>
    </div>
    <p className="hint">작업 시간은 ‘진행 중’이었던 구간만 합산합니다. 다시 진행하면 이전 작업 시간에 이어서 누적됩니다.</p>
    <label className="progress-note">진행 메모
      <textarea rows={5} wrap="soft" maxLength={5000} value={note} onChange={e=>setNote(e.target.value)}
        placeholder="처리한 내용이나 다음에 할 일을 입력하세요."/>
    </label>
    <button className="secondary" disabled={busy || !note.trim()} onClick={addNote}><MessageSquareText size={15}/> 메모 추가</button>
    {error && <div role="alert" className="error">{error}</div>}
    {loading ? <p className="subtle">진행 기록을 불러오는 중…</p> : <ol className="activity-timeline">{entries.map(entry => <li key={entry.id}>
      <span className={`activity-marker ${entry.kind === 'note' ? 'note' : ''}`}>{entry.kind === 'note' ? <MessageSquareText size={13}/> : <CheckCheck size={13}/>}</span>
      <div>{entry.task_id&&entry.task_id!==task.id&&<small>원본 업무: {sourceTasks.find(t=>t.id===entry.task_id)?.content||entry.task_id}</small>}<strong>{entry.kind === 'note' ? '진행 메모' : changeTitle(entry)}</strong><time>{dateLabel(entry.created_at)}</time>
        {entry.kind === 'note' ? <p>{entry.content}</p> : <>{entry.reason && <p>{entry.reason}</p>}{entry.before?.content !== entry.after?.content && <p>{entry.after?.content}</p>}</>}
      </div>
    </li>)}<li><span className="activity-marker"><Play size={12}/></span><div><strong>업무 카드 생성</strong><time>{dateLabel(task.created_at)}</time></div></li></ol>}
  </section>;
}
