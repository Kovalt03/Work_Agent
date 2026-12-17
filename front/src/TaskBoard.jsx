import LaneList from './LaneList';
import React,{useEffect,useState} from 'react';
import {CalendarDays,CalendarClock,Folder,Hash,Plus,MessageCircle,Mail,GripVertical,ChevronUp,ChevronDown} from 'lucide-react';
import {taskStatuses} from './TaskProgress';
export default function TaskBoard({active,...props}) {
  return <Kanban {...props} activeId={active?.id}/>;
}

const lanes = ['todo','in_progress','done'].map(id=>[id,taskStatuses[id]]);

const creationDate=new Intl.DateTimeFormat('ko-KR',{month:'short',day:'numeric'});
function Created({value}){
  if(!value)return null;
  const date=new Date(value);
  const label=date.getFullYear()===new Date().getFullYear()?creationDate.format(date):date.toLocaleDateString('ko-KR');
  return <time className="card-created" dateTime={value} title={'생성 일시 · '+date.toLocaleString('ko-KR')}>생성 {label}</time>;
}

function Deadline({task}) {
  const {overdue,today,imminent}=task.flags||{};
  const due=task.due_at && new Date(task.due_at);
  const Icon=imminent||overdue?CalendarClock:CalendarDays;
  const label=!due?'마감 미정':overdue?'기한 초과':today?
    '오늘 '+due.toLocaleTimeString('ko-KR',{hour:'2-digit',minute:'2-digit',hour12:false}):
    due.toLocaleDateString('ko-KR',{month:'short',day:'numeric',year:due.getFullYear()===new Date().getFullYear()?undefined:'numeric'});
  return <small className={'card-due '+(overdue||imminent?'late':today?'due-today':'')}
    title={due?due.toLocaleString('ko-KR'):undefined}><Icon size={14}/>{label}</small>;
}

export function laneFor(task) {
  return task.status === 'waiting' ? 'in_progress' : task.status;
}

export function Kanban({tasks, activeId, onOpen, onMail, onComments, canMove, onMove, onPriority, onArrange, ordered=true, add, searching=false, filterKey}) {
  const [dragged, setDragged] = useState(null);
  const [target, setTarget] = useState(null);
  const excluded = tasks.filter(task => task.status === 'cancelled');
  function resetDrag() {
    setDragged(null);
    setTarget(null);
  }

  useEffect(()=>{
    if(!dragged)return;
    let speed=0,frame,list;
    function track(event) {
      const y=event.clientY;
      list=event.target.closest?.('.orbit-lane')?.querySelector('.lane-list');
      const rect=list?.getBoundingClientRect();
      if(!rect || list.scrollHeight<=list.clientHeight)list=null;
      const top=list?Math.max(0,rect.top):0;
      const bottom=list?Math.min(window.innerHeight,rect.bottom):window.innerHeight;
      speed=y<top+50?-Math.min(18,Math.ceil((top+50-y)/4)):
        y>bottom-50?Math.min(18,Math.ceil((y-bottom+50)/4)):0;
    }
    function scroll(){
      if(speed)(list||window).scrollBy(0,speed);
      frame=requestAnimationFrame(scroll);
    }
    function stop(){speed=0;list=null;}
    document.addEventListener('dragover',track,true);
    window.addEventListener('blur',stop);
    frame=requestAnimationFrame(scroll);
    return ()=>{
      document.removeEventListener('dragover',track,true);
      window.removeEventListener('blur',stop);
      cancelAnimationFrame(frame);
    };
  },[dragged]);

  function priorityTarget(status,priority,anchor) {
    if (!ordered || !dragged || laneFor(dragged)!==status || status==='cancelled' ||
        dragged.id===anchor?.id || !canMove(dragged)) return {};
    const side=event=>{
      if(!anchor)return 'after';
      const rect=event.currentTarget.getBoundingClientRect();
      return event.clientY>rect.top+rect.height/2?'after':'before';
    };
    const key=anchor?.id||priority;
    return {
      'data-insert':target?.key===key?target.side:undefined,
      onDragOver(event) {
        event.preventDefault();
        event.stopPropagation();
        const next=side(event);
        if(target?.key!==key || target.side!==next)setTarget({key,side:next});
      },
      onDragLeave(event) {
        if (!event.currentTarget.contains(event.relatedTarget)) setTarget(null);
      },
      onDrop(event) {
        event.preventDefault();
        event.stopPropagation();
        if(anchor)onPriority(dragged,priority,anchor.id,side(event));
        else onPriority(dragged,priority);
        resetDrag();
      },
    };
  }

  function card(task,index,items) {
    const previous=items[index-1], next=items[index+1];
    const controls=onArrange && task.status!=='cancelled';
    const canStep=ordered && canMove(task);
    function step(neighbor,side) {
      if(canStep && neighbor?.priority===task.priority)onPriority(task,task.priority,neighbor.id,side);
    }
    const movable = canMove(task);
    const comments=task.comment_count??task.comments?.length;
    return <article {...priorityTarget(laneFor(task),task.priority,task)} key={task.id} className="orbit-card" draggable={movable}
      data-imminent={task.flags?.imminent} data-active={activeId === task.id} data-dragging={dragged?.id === task.id}
      onDragStart={event => {
        event.dataTransfer.effectAllowed = 'move';
        event.dataTransfer.setData('text/plain', String(task.id));
        setDragged(task);
      }} onDragEnd={resetDrag}>
      {controls && <div className="card-order">
        <select className={'priority '+task.priority} value={task.priority} disabled={!movable}
          aria-label={task.content+' 우선순위 변경'} title="선택한 구간 맨 위로 이동"
          onChange={event=>onPriority(task,event.target.value,undefined,'before')}>
          {['P0','P1','P2','P3'].map(p=><option key={p} value={p}>{p}</option>)}
        </select>
        <Created value={task.created_at}/>
        <div className="order-steps">
          {ordered && <button disabled={!canStep || previous?.priority!==task.priority}
            aria-label={task.content+' 한 칸 위로'} title="같은 구간에서 한 칸 위로"
            onClick={()=>step(previous,'before')}><ChevronUp size={16}/></button>}
          <button className="order-handle" disabled={!movable} aria-label={task.content+' 우선순위와 순서 조정'}
            title="휠이나 슬라이더로 순서 조정" onClick={()=>onArrange(task)}>
            <GripVertical size={14}/>{task.place}
          </button>
          {ordered && <button disabled={!canStep || next?.priority!==task.priority}
            aria-label={task.content+' 한 칸 아래로'} title="같은 구간에서 한 칸 아래로"
            onClick={()=>step(next,'after')}><ChevronDown size={16}/></button>}
        </div>
      </div>}
      <button className="orbit-open" aria-label={`${task.priority} ${task.content} ${taskStatuses[task.status]}${task.viewed_at===null?" 미확인":""}`} onClick={() => onOpen(task.id)}>
        <span className="orbit-meta">
          {task.viewed_at===null && <span className="new-task">NEW</span>}
          {!controls && <><span className={'priority '+task.priority}>{task.priority}</span><Created value={task.created_at}/></>}
          {task.status === 'waiting' && <span className="badge amber">회신 대기</span>}
          {task.flags?.imminent && <span className="deadline-alert">마감 임박 · {Math.ceil((Date.parse(task.due_at)-Date.now())/60000)}분 남음</span>}
          {task.flags?.reply && <span className="reply-flag">답장 필요</span>}
          {task.suggestionCount > 0 && <span className="badge amber">분류 제안 {task.suggestionCount}</span>}
        </span>
        <strong>{task.content}</strong>
        {!!task.labels?.length && <span className="orbit-meta">{task.labels.map(label =>
          <span key={label.id} className={'classification-chip '+label.kind}>{label.kind==='project'?<Folder size={12}/>:<Hash size={12}/>}{label.name}</span>)}</span>}
      </button>
      <footer>
        <Deadline task={task}/>
        <div className="card-links">
          {!!comments && <button type="button" aria-label={task.content+' 댓글 '+comments+'개 보기'}
            title="댓글 보기" onClick={()=>onComments(task.id)}><MessageCircle size={15}/>{comments}</button>}
          {task.mail_id && <button type="button" aria-label={task.content+' 원본 메일 보기'} title="원본 메일 보기"
            onClick={()=>onMail(task.mail_id)}><Mail size={15}/></button>}
        </div>
        <select data-state={task.status} aria-label={task.content+' 상태 변경'} disabled={!movable} value={task.status}
          onChange={event => onMove(task, event.target.value)}>
          {Object.entries(taskStatuses).map(([value,name]) => <option key={value} value={value}>{name}</option>)}
        </select>
      </footer>
    </article>;
  }

  return <div className="orbit-board" aria-label="업무 목록">
    {onArrange && <small className="order-guide"><GripVertical size={14}/>
      {ordered?'구간은 P0~P3에서 선택하고, 순서는 화살표나 드래그로 바꾸세요.':'구간이나 순번을 바꾸면 우선순위 순으로 표시됩니다.'}
    </small>}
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
        <div className="lane-heading">
        <h3>{title}<span>{items.length}</span>{add && <button className="icon-button" aria-label={title+' 업무 추가'} onClick={()=>add(status)}><Plus size={16}/></button>}</h3>
        {items.length > 0 && <div hidden={!dragged || !ordered || laneFor(dragged)!==status} className="orbit-priorities" aria-label="우선순위 드롭 영역">
          {['P0','P1','P2','P3'].map(priority =>
            <span key={priority} className={'priority '+priority}
              {...priorityTarget(status, priority)}>{priority}</span>)}
        </div>}
        </div>
        {!!items.length && <LaneList items={items} status={status} card={card} ordered={ordered}
          searching={searching} filterKey={filterKey} dragId={dragged?.id}/>}
        {!items.length && <p>여기로 업무 이동</p>}
      </section>;
    })}
    {!!excluded.length && <section className="orbit-excluded">
      <h3>제외 · {excluded.length}</h3><LaneList items={excluded} status="cancelled" card={card} filterKey={filterKey}/>
    </section>}
  </div>;
}
