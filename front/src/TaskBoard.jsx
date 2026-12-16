import React,{useState} from 'react';
import {taskStatuses} from './TaskProgress';
export default function TaskBoard({tasks,active,onOpen,renderDetail,canMove,onMove,onPriority}) {
  return <div className={`priority-workspace compact-board ${active?'has-detail':''}`}>
    <Kanban tasks={tasks} activeId={active?.id} onOpen={onOpen} canMove={canMove}
      onMove={onMove} onPriority={onPriority}/>
    {active && <aside className="board-detail" aria-label="업무 상세 패널">
      <div className="detail-panel-heading"><strong>선택한 업무</strong>
        <button className="quiet" onClick={()=>onOpen(null)}>상세 닫기</button>
      </div>
      {renderDetail(active)}
    </aside>}
  </div>;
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
      <button className="orbit-open" aria-label={`${task.priority} ${task.content} ${taskStatuses[task.status]}${task.viewed_at===null?" 미확인":""}`} onClick={() => onOpen(task.id)}>
        <span className="orbit-meta">
          {task.viewed_at===null && <span className="new-task">NEW</span>}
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
        <select data-state={task.status} aria-label={task.content+' 상태 변경'} disabled={!movable} value={task.status}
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
