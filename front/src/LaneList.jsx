import React,{useLayoutEffect,useRef,useState} from 'react';
import {defaultRangeExtractor,useVirtualizer} from '@tanstack/react-virtual';
import {ChevronDown,ChevronRight} from 'lucide-react';

const priorities={P0:'긴급',P1:'높음',P2:'보통',P3:'낮음'};
const dates={today:'오늘 완료',yesterday:'어제 완료',older:'이전 완료',unknown:'완료일 미지정'};

function groupsFor(items,done){
  const groups=new Map(Object.keys(done?dates:priorities).map(key=>[key,[]]));
  const today=new Date();
  today.setHours(0,0,0,0);
  const yesterday=new Date(today);
  yesterday.setDate(today.getDate()-1);
  for(const item of items){
    const time=Date.parse(item.completed_at);
    const key=!done?item.priority:!Number.isFinite(time)?'unknown':
      time>=today?'today':time>=yesterday?'yesterday':'older';
    groups.get(key).push(item);
  }
  return groups;
}

// Preserve the drag source even when scrolling far outside the rendered range.
function WindowedList({rows,render,dragId,filterKey}){
  const container=useRef(null);
  const pinned=dragId?rows.findIndex(row=>row.task?.id===dragId):-1;
  const virtual=useVirtualizer({
    count:rows.length,getScrollElement:()=>container.current,
    estimateSize:i=>rows[i].task?185:38,overscan:4,
    getItemKey:i=>rows[i].key,
    rangeExtractor:range=>{
      const indices=defaultRangeExtractor(range);
      if(pinned>=0&&!indices.includes(pinned))indices.push(pinned);
      return indices;
    },
  });
  useLayoutEffect(()=>{container.current.scrollTop=0;},[filterKey]);
  return <div ref={container} className="lane-list">
    <div style={{height:virtual.getTotalSize(),position:'relative'}}>
      {virtual.getVirtualItems().map(v=><div key={v.key} ref={virtual.measureElement} data-index={v.index}
        style={{position:'absolute',top:0,left:0,width:'100%',display:'flow-root',transform:'translateY('+v.start+'px)'}}>
        {render(rows[v.index])}
      </div>)}
    </div>
  </div>;
}

export default function LaneList({items,status,card,ordered,searching,dragId,filterKey}){
  const [collapsed,setCollapsed]=useState({yesterday:true,older:true});
  const [filtered,setFiltered]=useState({});
  useLayoutEffect(()=>setFiltered({}),[filterKey,searching]);
  const done=status==='done';
  const rows=[];
  const append=peers=>peers.forEach((task,index)=>rows.push({key:'card-'+task.id,task,index,peers}));
  if(!ordered || status==='cancelled')append(items);
  else for(const [name,group] of groupsFor(items,done)){
    if(!group.length)continue;
    const folded=searching?filtered[name]:collapsed[name];
    rows.push({key:'group-'+name,name,count:group.length,folded});
    if(!folded)append(group);
  }
  function render(row){
    if(row.task)return card(row.task,row.index,row.peers);
    const {key,name,count,folded}=row;
    const Arrow=folded?ChevronRight:ChevronDown;
    return <button key={key} className="lane-group" aria-expanded={!folded}
      onClick={()=> (searching?setFiltered:setCollapsed)(old=>({...old,[name]:!folded}))}>
      <Arrow size={14}/>{!done&&<span className={'priority '+name}>{name}</span>}
      {done?dates[name]:priorities[name]} <small>{count}건</small>
    </button>;
  }
  return rows.length>24?<WindowedList rows={rows} render={render} dragId={dragId} filterKey={filterKey}/>:
    <div className="lane-list" key={filterKey}>{rows.map(render)}</div>;
}
