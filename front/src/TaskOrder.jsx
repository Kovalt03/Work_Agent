import React,{useRef,useState} from 'react';
import {ChevronDown,ChevronUp} from 'lucide-react';
import {laneFor} from './TaskBoard';
import {sortTasks} from './TaskSort';

const levels=['P0','P1','P2','P3'];

export function orderedTasks(tasks) {
  const counts=new Map();
  return sortTasks(tasks,[],'priority').map(t=>{
    const key=laneFor(t)+t.priority;
    const place=(counts.get(key)||0)+1;
    counts.set(key,place);
    return {...t,place};
  });
}

export default function TaskOrder({task,tasks,busy,save,cancel}) {
  const [priority,setPriority]=useState(task.priority);
  const [position,setPosition]=useState(task.place-1);
  const wheel=useRef({sum:0,time:0});
  const peers=tasks.filter(t=>laneFor(t)===laneFor(task) && t.id!==task.id && t.priority===priority);
  const index=Math.min(position,peers.length);
  const changed=priority!==task.priority || index!==task.place-1;
  function step(direction){
    setPosition(Math.max(0,Math.min(peers.length,index+direction)));
  }
  function choose(level){
    if(!level || level===priority)return;
    setPriority(level);
    setPosition(level===task.priority?task.place-1:0);
  }
  function scroll(e,changeLevel=false){
    if(e.ctrlKey || !e.deltaY)return;
    const state=wheel.current;
    if(e.timeStamp-state.time>200 || state.sum*e.deltaY<0)state.sum=0;
    state.time=e.timeStamp;
    state.sum+=e.deltaY*(e.deltaMode?32:1);
    if(Math.abs(state.sum)>=45){
      const direction=Math.sign(state.sum);
      if(changeLevel)choose(levels[levels.indexOf(priority)+direction]);
      else step(direction);
      state.sum=0;
    }
  }
  return <div className="order-editor">
    <strong>{task.content}</strong>
    <div className="order-levels" onWheel={e=>scroll(e,true)} role="group" aria-label="우선순위 구간">
      {levels.map(p=><button key={p} className={'priority '+p} aria-pressed={p===priority}
        onClick={()=>choose(p)}>{p}</button>)}
    </div>
    <div className="order-wheel" onWheel={scroll}>
      <button aria-label="한 칸 위로" disabled={!index} onClick={()=>step(-1)}><ChevronUp size={17}/>
        <span>{peers[index-1]?.content||'구간 맨 위'}</span></button>
      <div><b>{priority} · {index+1} / {peers.length+1}</b><strong>{task.content}</strong></div>
      <button aria-label="한 칸 아래로" disabled={index===peers.length} onClick={()=>step(1)}><ChevronDown size={17}/>
        <span>{peers[index]?.content||'구간 맨 아래'}</span></button>
    </div>
    <input type="range" aria-label="구간 내 순서" min={1} max={peers.length+1} value={index+1}
      disabled={!peers.length} onChange={e=>setPosition(Number(e.target.value)-1)}/>
    <p>P0~P3 위에서 휠을 돌리면 구간이, 카드 위에서는 순서가 바뀝니다. 같은 열에서 필터로 숨긴 업무도 포함됩니다.</p>
    <div className="cycle-actions">
      <button className="secondary" disabled={busy} onClick={cancel}>취소</button>
      <button className="primary" disabled={busy||!changed}
        onClick={()=>save(task,priority,peers[index]?.id||peers[index-1]?.id,peers[index]?'before':'after')}>순서 저장</button>
    </div>
  </div>;
}
