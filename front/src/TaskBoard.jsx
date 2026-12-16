import React,{useState} from 'react';
import {TaskSort} from './TaskSort';
import {taskStatuses} from './TaskProgress';
export default function TaskBoard({tasks,sortOrder,setSortOrder,activeId,onOpen,renderDetail,canMove,onMove,onPriority}) {
  const [group,setGroup]=useState('status');
  const groups=new Map();
  if(group!=='status') for(const task of tasks){
    const names=group==='priority'?[task.priority]:group==='none'?['전체 업무']:(task.labels||[]).filter(l=>l.kind===group).map(l=>l.name);
    for(const name of names.length?names:['미분류']){if(!groups.has(name))groups.set(name,[]);groups.get(name).push(task);}
  }
  const active=tasks.find(t=>t.id===activeId);
  return <><div className="board-controls"><label className="task-sort">묶어보기<select aria-label="묶어보기" value={group} onChange={e=>setGroup(e.target.value)}><option value="status">진행 상태</option><option value="priority">우선순위</option><option value="tag">태그</option><option value="project">프로젝트</option><option value="none">없음</option></select></label><TaskSort value={sortOrder} onChange={setSortOrder}/><span>{tasks.length}개 업무</span></div>
    <div className={`priority-workspace compact-board ${active?'has-detail':''}`}>
      {group==='status' ? <Kanban tasks={tasks} activeId={activeId} onOpen={onOpen} canMove={canMove} onMove={onMove} onPriority={onPriority}/> :
      <section className="priority-list" aria-label="업무 목록">{[...groups].sort(([a],[b])=>a.localeCompare(b,'ko')).map(([name,items])=><section className="priority-group" key={name}><h3 className={`priority-group-title ${group==='priority'?name:''}`}>{name}<span>{items.length}건 · {items.filter(t=>t.status==='done').length}건 완료</span></h3>{items.map(t=><button key={t.id} className={`priority-task-open board-task ${activeId===t.id?'active':''}`} onClick={()=>onOpen(t.id)}><span className={`priority ${t.priority}`}>{t.priority}</span><strong>{t.content}</strong><span className="badge">{taskStatuses[t.status]}</span><small>{t.due_at?new Date(t.due_at).toLocaleDateString('ko-KR'):'마감 없음'}</small><span className="classification-row-tags">{(t.labels||[]).map(l=><span className="classification-chip" key={l.id}>#{l.name}</span>)}{t.suggestionCount>0&&<span className="badge amber">분류 제안 {t.suggestionCount}</span>}</span></button>)}</section>)}{!tasks.length&&<p className="empty">조건에 맞는 업무가 없습니다.</p>}</section>}
    {active&&<aside className="board-detail" aria-label="업무 상세 패널"><div className="detail-panel-heading"><strong>선택한 업무</strong><button className="quiet" onClick={()=>onOpen(null)}>상세 닫기</button></div>{renderDetail(active)}</aside>}</div></>;
}

const lanes = [
  ['todo', 'To Do'],
  ['in_progress', 'In Progress'],
  ['done', 'Done'],
];

function laneFor(task) {
  return task.status === 'waiting' ? 'in_progress' : task.status;
}

export function Kanban({tasks, activeId, onOpen, canMove, onMove, onPriority}) {
  const [dragged, setDragged] = useState(null);
  const [target, setTarget] = useState(null);
  const excluded = tasks.filter(task => task.status === 'cancelled');
  function resetDrag() {
    setDragged(null);
    setTarget(null);
  }

  function priorityTarget(status, priority) {
    if (!dragged || laneFor(dragged) !== status || dragged.priority === priority ||
        status === 'cancelled' || !canMove(dragged)) return {};
    return {
      'data-priority-target': target === priority,
      onDragOver(event) {
        event.preventDefault();
        event.stopPropagation();
        setTarget(priority);
      },
      onDragLeave(event) {
        if (!event.currentTarget.contains(event.relatedTarget)) setTarget(null);
      },
      onDrop(event) {
        event.preventDefault();
        event.stopPropagation();
        onPriority(dragged, priority);
        resetDrag();
      },
    };
  }

  function card(task) {
    const movable = canMove(task);
    return <article {...priorityTarget(laneFor(task), task.priority)} key={task.id} className="orbit-card" draggable={movable}
      data-active={activeId === task.id} data-dragging={dragged?.id === task.id}
      onDragStart={event => {
        event.dataTransfer.effectAllowed = 'move';
        event.dataTransfer.setData('text/plain', String(task.id));
        setDragged(task);
      }} onDragEnd={resetDrag}>
      <button className="orbit-open" aria-label={`${task.priority} ${task.content} ${taskStatuses[task.status]}`} onClick={() => onOpen(task.id)}>
        <span className="orbit-meta">
          <span className={'priority '+task.priority}>{task.priority}</span>
          {task.status === 'waiting' && <span className="badge amber">회신 대기</span>}
          {task.suggestionCount > 0 && <span className="badge amber">분류 제안 {task.suggestionCount}</span>}
        </span>
        <strong>{task.content}</strong>
        {!!task.labels?.length && <span className="orbit-meta">{task.labels.map(label =>
          <span key={label.id} className={'classification-chip '+label.kind}>#{label.name}</span>)}</span>}
      </button>
      <footer>
        <small>{task.due_at ? new Date(task.due_at).toLocaleDateString('ko-KR') : '마감 없음'}</small>
        <select aria-label={task.content+' 상태 변경'} disabled={!movable} value={task.status}
          onChange={event => onMove(task, event.target.value)}>
          {Object.entries(taskStatuses).map(([value,name]) => <option key={value} value={value}>{name}</option>)}
        </select>
      </footer>
    </article>;
  }

  return <div className="orbit-board" aria-label="업무 목록">
    <small className="orbit-help">같은 열의 P0~P3 또는 다른 카드에 놓으면 우선순위가 바뀝니다. 다른 열에 놓으면 상태만 바뀝니다.</small>
    {lanes.map(([status,title]) => {
      const items = tasks.filter(task => laneFor(task) === status);
      const allowed = dragged && canMove(dragged) && laneFor(dragged) !== status;
      return <section key={status} aria-label={title} className={'orbit-lane '+status}
        data-target={target === status}
        onDragOver={event => {
          if (!allowed) return;
          event.preventDefault();
          setTarget(status);
        }}
        onDragLeave={event => {
          if (!event.currentTarget.contains(event.relatedTarget)) setTarget(null);
        }}
        onDrop={event => {
          event.preventDefault();
          if (allowed) onMove(dragged, status);
          resetDrag();
        }}>
        <h3>{title}<span>{items.length}</span></h3>
        {items.length > 0 && <div className="orbit-priorities" aria-label="우선순위 드롭 영역">
          {['P0','P1','P2','P3'].map(priority =>
            <span key={priority} className={'priority '+priority}
              {...priorityTarget(status, priority)}>{priority}</span>)}
        </div>}
        {items.map(card)}
        {!items.length && <p>여기로 업무 이동</p>}
      </section>;
    })}
    {!!excluded.length && <section className="orbit-excluded">
      <h3>제외 · {excluded.length}</h3>{excluded.map(card)}
    </section>}
  </div>;
}
