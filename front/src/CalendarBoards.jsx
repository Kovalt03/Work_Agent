import React,{useEffect,useState} from 'react';
import {Layers3} from 'lucide-react';
import SearchField from './SearchField';
import Modal from './Modal';
import {period} from './Boards';
import {api} from './api';

export function useCalendarArchive(data,selection,enabled){
  const ids=enabled?selection.filter(id=>id!=='current'):[];
  const key=ids.length?ids.join(','):'';
  const all=ids.length===data.boards.filter(b=>b.closed_at).length;
  const [result,setResult]=useState(null);
  const [attempt,retry]=useState(0);
  const limit=data.archiveCount;
  useEffect(()=>{
    if(!key || !limit)return;
    const controller=new AbortController();
    const paths=all?['']:key.split(',').map(id=>'&board_id='+id);
    const load=async()=>{
      const cards=[];
      for(const path of paths){
        const page=await api('/backlog?q=&limit='+limit+path,{signal:controller.signal});
        for(const task of page.items)cards.push(task);
      }
      if(!controller.signal.aborted)setResult({key,cards});
    };
    load().catch(error=>{
      if(!controller.signal.aborted)setResult({key,error:error.message});
    });
    return ()=>controller.abort();
  },[key,all,limit,data.cursor,attempt]);
  if(!key||!limit)return {cards:[]};
  if(result?.key!==key)return {cards:[],loading:true};
  return {...result,cards:result.cards||[],retry:()=>{setResult(null);retry(n=>n+1);}};
}

export default function CalendarBoards({boards,selection,apply}){
  const [draft,setDraft]=useState(null);
  const [query,setQuery]=useState('');
  const choices=boards.map(b=>({...b,value:b.closed_at?b.id:'current'}));
  const term=query.trim().toLowerCase();
  const matches=choices.filter(b=>b.name.toLowerCase().includes(term));
  const close=()=>{setDraft(null);setQuery('');};
  const selected=choices.filter(b=>selection.includes(b.value));
  const summary=selected.length===1?selected[0].name: selected.length+'개 보드';
  return <>
    <button className="secondary calendar-select" onClick={()=>setDraft(selection)} aria-haspopup="dialog"
      title={selected.map(b=>b.name).join(', ')}><Layers3 size={15}/><span>보드 선택 · {summary}</span></button>
    {draft && <Modal title="캘린더 보드 선택" className="calendar-picker" onClose={close}>
      <SearchField label="보드 이름 검색" placeholder="보드 이름으로 검색" value={query} onChange={setQuery}/>
      <div className="calendar-actions">
        <span role="status">{term?'검색 결과':'전체'} {matches.length}개</span>
        {term ? <button className="quiet" disabled={!matches.length}
          onClick={()=>setDraft([...new Set([...draft,...matches.map(b=>b.value)])])}>검색 결과 선택</button> :
          <button className="quiet" onClick={()=>setDraft(choices.map(b=>b.value))}>전체 선택</button>}
        <button className="quiet" onClick={()=>setDraft(['current'])}>현재 보드만</button>
      </div>
      <div className="calendar-choices">
        {!matches.length && <div className="calendar-empty">일치하는 보드가 없습니다.
          <button className="quiet" onClick={()=>setQuery('')}>검색어 지우기</button>
        </div>}
        {matches.map(b=>
          <label key={b.id}>
            <input type="checkbox" checked={draft.includes(b.value)} onChange={e=>setDraft(
              e.target.checked?[...draft,b.value]:draft.filter(v=>v!==b.value))}/>
            <span>{b.name}<small>{period(b)}</small></span>
            <strong data-current={!b.closed_at}>{b.closed_at?'종료':'현재'}</strong>
          </label>)}
      </div>
      <p>이전 보드에는 완료 업무만, 현재 보드에는 이월된 업무와 새 업무가 표시됩니다.</p>
      <div className="calendar-actions">
        <button className="secondary" onClick={close}>취소</button>
        <button className="primary" disabled={!draft.length} onClick={()=>{apply(draft);close();}}>{draft.length}개 보드 적용</button>
      </div>
    </Modal>}
  </>;
}
