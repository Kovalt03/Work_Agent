import React,{useState} from 'react';
import {CalendarDays,CalendarOff,ChevronLeft,ChevronRight,Columns3,Plus} from 'lucide-react';
import Modal from './Modal';
import {taskStatuses} from './TaskProgress';
import {dateValue} from './Boards';
import './calendar.css';

const weekdays=['월','화','수','목','금','토','일'];
const clock=new Intl.DateTimeFormat('ko-KR',{hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
const dayTitle=new Intl.DateTimeFormat('ko-KR',{year:'numeric',month:'long',day:'numeric',weekday:'short'});

export function BoardView({calendar,change}){
  return <div className="view-switch tabs" role="group" aria-label="업무 보기">
    {[[false,'칸반',Columns3],[true,'캘린더',CalendarDays]].map(([value,name,Icon])=>
      <button key={name} className={calendar===value?'selected':''} aria-pressed={calendar===value}
        onClick={()=>change(value)}><Icon size={15}/>{name}</button>)}
  </div>;
}

export function monthDays(month){
  const y=month.getFullYear(),m=month.getMonth();
  const offset=(new Date(y,m,1).getDay()+6)%7;
  const length=new Date(y,m+1,0).getDate();
  return Array.from({length:Math.ceil((length+offset)/7)*7},(_,i)=>new Date(y,m,i+1-offset));
}

function tone(task){
  return task.flags?.overdue?'overdue':task.status;
}

function Agenda({date,items,close,onOpen,onAdd}){
  const [limit,setLimit]=useState(30);
  const title=date?dayTitle.format(date):'마감 미정';
  return <Modal title={title} onClose={close} className="agenda-modal">
    <div className="agenda-heading">
      <strong>{date?'마감 업무':'업무'} {items.length}건</strong>
      {date && <button className="secondary" onClick={()=>{close();onAdd(date);}}>
        <Plus size={15}/>이 날짜에 업무 추가</button>}
    </div>
    {!items.length && <p className="hint">현재 조건에 맞는 업무가 없습니다.</p>}
    {items.slice(0,limit).map(t=><button className="agenda-item" key={t.id} data-tone={tone(t)}
      onClick={()=>{close();onOpen(t.id);}}>
      <span className={'priority '+t.priority}>{t.priority}</span>
      <span>{t.content}<small>{t.boardName && t.boardName+' · '}{taskStatuses[t.status]}{t.flags?.overdue?' · 기한 초과':''}</small></span>
      {date && <time dateTime={t.due_at}>{clock.format(new Date(t.due_at))}</time>}
      <ChevronRight size={16}/>
    </button>)}
    {items.length>limit && <button className="quiet" onClick={()=>setLimit(limit+30)}>더 보기 · {limit} / {items.length}</button>}
  </Modal>;
}

export default function TaskCalendar({tasks,month,setMonth,onOpen,onAdd,activeId}){
  const [agenda,setAgenda]=useState(null);
  const today=new Date(),todayKey=dateValue(today);
  const year=month.getFullYear(),index=month.getMonth();
  const byDay=new Map();
  let count=0;
  for(const task of tasks){
    const due=task.due_at?new Date(task.due_at):null;
    const key=due?dateValue(due):'undated';
    if(due && due.getFullYear()===year && due.getMonth()===index)count++;
    if(!byDay.has(key))byDay.set(key,[]);
    byDay.get(key).push(task);
  }
  const undated=byDay.get('undated')||[];
  return <section className="task-calendar" aria-label="월간 업무 캘린더">
    <div className="calendar-bar">
      <div className="month-nav">
        <button className="icon-button" aria-label="이전 달" onClick={()=>setMonth(new Date(year,index-1,1))}><ChevronLeft size={18}/></button>
        <h3 aria-live="polite">{year}년 {index+1}월</h3>
        <button className="icon-button" aria-label="다음 달" onClick={()=>setMonth(new Date(year,index+1,1))}><ChevronRight size={18}/></button>
        <button className="secondary" onClick={()=>setMonth(today)}>오늘</button>
      </div>
      <span className="month-count">이달 마감 <b>{count}건</b></span>
      <button className="undated" disabled={!undated.length} onClick={()=>setAgenda('undated')}>
        <CalendarOff size={14}/>마감 미정 {undated.length}건</button>
    </div>
    <div className="calendar-grid">
      {weekdays.map(name=><span key={name} className="weekday">{name}</span>)}
      {monthDays(month).map(date=>{
        const key=dateValue(date),items=byDay.get(key)||[];
        const title=dayTitle.format(date);
        return <div className="month-day" key={key} data-outside={date.getMonth()!==index} data-today={key===todayKey}>
          <button className="day-open" aria-label={title+' 마감 '+items.length+'건'} aria-current={key===todayKey?'date':undefined}
            onClick={()=>setAgenda(date)}>
            <span>{date.getDate()}</span>
            {items.length>0 && <b>{items.length}</b>}
          </button>
          {items.slice(0,2).map(task=>{
            const time=clock.format(new Date(task.due_at));
            const label=[time,task.content,task.boardName,taskStatuses[task.status],task.flags?.overdue?'기한 초과':''].filter(Boolean).join(' ');
            return <button key={task.id} data-tone={tone(task)} className="calendar-event" title={label}
              aria-label={label} aria-pressed={activeId===task.id} onClick={()=>onOpen(task.id)}>
              <time dateTime={task.due_at}>{time}</time><span>{task.content}</span>
            </button>;
          })}
          {items.length>2 && <button className="day-more" aria-label={title+' '+(items.length-2)+'건 더보기'}
            onClick={()=>setAgenda(date)}>+{items.length-2}건 더보기</button>}
        </div>;
      })}
    </div>
    <div className="calendar-key">
      {['todo','in_progress','waiting','done','overdue'].map(id=><span key={id} data-tone={id}>{taskStatuses[id]||'기한 초과'}</span>)}
      <small>날짜를 누르면 그날의 업무를 확인하거나 추가할 수 있어요.</small>
    </div>
    {agenda && <Agenda date={agenda==='undated'?null:agenda} items={agenda==='undated'?undated:byDay.get(dateValue(agenda))||[]}
      close={()=>setAgenda(null)} onOpen={onOpen} onAdd={onAdd}/>}
  </section>;
}
