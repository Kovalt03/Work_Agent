import React, {useState} from 'react';
import {api} from './api';
import {taskStatuses} from './TaskProgress';
import {TaskSort} from './TaskWorkspace';

const relationNames={related:'관련 업무',sequence:'선행·후속',child:'상위·하위'};
const fmt=d=>d?new Date(d).toLocaleString('ko-KR',{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'}):'마감 없음';
export function Relations({task, tasks, links, act, busy, onOpen}) {
  const edges=links.filter(l=>l.source_id===task.id||l.target_id===task.id);
  return <section className="relations"><h3>연결된 업무 {edges.length}개</h3>{edges.map(l=>{
    const outgoing=l.source_id===task.id;
    const other=tasks.find(t=>t.id===(outgoing?l.target_id:l.source_id));
    const label=l.kind==='sequence'?(outgoing?'후속 업무':'선행 업무'):l.kind==='child'?(outgoing?'하위 업무':'상위 업무'):'관련 업무';
    return <div className="relation-row" key={l.id}><button className="quiet" onClick={()=>onOpen(other.id)}>{label} · {other?.content} <span className="badge">{taskStatuses[other?.status]}</span></button><button className="quiet" disabled={busy} aria-label={`${other?.content} 연결 해제`} onClick={()=>act(()=>api('/task-links/'+l.id,{method:'DELETE'}),'연결을 해제했습니다.')}>해제</button></div>;
  })}{!edges.length&&<p className="hint">목록에서 업무 두 개를 선택해 연결하세요.</p>}</section>;
}

function LinkForm({tasks, act, busy, onDone}) {
  const [kind,setKind]=useState('related'),[reverse,setReverse]=useState(false);
  const [a,b]=reverse?[tasks[1],tasks[0]]:tasks;
  return <div className="form"><p className="subtle">각 업무의 상태와 마감은 유지됩니다.</p><div className="relation-options">{Object.entries(relationNames).map(([value,label])=><label key={value}><input type="radio" name="kind" checked={kind===value} onChange={()=>setKind(value)}/>{label}</label>)}</div><div className="link-preview"><strong>{a.content}</strong><span>{kind==='related'?'↔':'→'}</span><strong>{b.content}</strong></div>{kind!=='related'&&<><p className="hint">{kind==='sequence'?'왼쪽이 선행, 오른쪽이 후속 업무입니다. 처리 순서만 표시하며 자동 완료하지 않습니다.':'왼쪽이 상위, 오른쪽이 하위 업무입니다.'}</p><button className="secondary" onClick={()=>setReverse(!reverse)}>순서 바꾸기</button></>}<button className="primary" disabled={busy} onClick={async()=>{if(await act(()=>api('/task-links',{method:'POST',body:{source_id:a.id,target_id:b.id,kind,versions:Object.fromEntries(tasks.map(t=>[t.id,t.version]))}}),'업무를 연결했습니다.'))onDone();}}>연결 저장</button></div>;
}

function MergeForm({tasks, act, busy, onDone}) {
  const [primary,setPrimary]=useState(tasks[0].id);
  const [content,setContent]=useState(tasks[0].content),[priority,setPriority]=useState(tasks[0].priority),[status,setStatus]=useState(tasks[0].status),[due,setDue]=useState(tasks[0].due_at||'');
  const [preview,setPreview]=useState(null),[error,setError]=useState('');
  const versions=Object.fromEntries(tasks.map(t=>[t.id,t.version]));
  const body={primary_id:primary,versions,content,priority,status,due_at:due||null};
  const reset=fn=>e=>{setPreview(null);fn(e.target.value);};
  return <div className="form"><p className="subtle">같은 요청으로 생성된 중복 업무만 병합하세요. 원본 메일·메모·이력은 출처와 함께 보존합니다.</p>{tasks.map(t=><label className="checkbox" key={t.id}><input type="radio" name="primary" checked={primary===t.id} onChange={()=>{setPrimary(t.id);setPreview(null);}}/>{t.content}{primary===t.id&&<span className="badge green">대표 업무</span>}</label>)}<label>병합 후 업무 내용<textarea value={content} onChange={reset(setContent)}/></label><div className="field-row"><label>병합 후 상태<select value={status} onChange={reset(setStatus)}>{Object.entries(taskStatuses).map(([v,l])=><option key={v} value={v}>{l}</option>)}</select></label><label>병합 후 우선순위<select value={priority} onChange={reset(setPriority)}>{['P0','P1','P2','P3'].map(p=><option key={p}>{p}</option>)}</select></label></div><label>병합 후 마감일<select value={due} onChange={reset(setDue)}><option value="">마감 없음</option>{[...new Set(tasks.map(t=>t.due_at).filter(Boolean))].map(d=><option key={d} value={d}>{fmt(d)}</option>)}</select></label>{new Set(tasks.map(t=>t.status)).size>1&&<p className="merge-warning">상태가 서로 다릅니다. 병합 후 상태를 확인하세요.</p>}<p className="merge-warning">기존 발송 기록은 유지합니다. 진행 중인 답장 준비는 멈추고, 초안은 다시 검토·생성해야 합니다.</p>{error&&<p className="error" role="alert">{error}</p>}{preview&&<div className="reason-box"><strong>병합 결과 미리보기</strong><p>{content} · {taskStatuses[status]} · {priority}</p><p>관련 메일 {preview.mail_count}건 · 메모 {preview.note_count}건 · 원본 업무 {preview.task_count}개 보존</p><p>답장 흐름 {preview.review_workflows}개 재검토 필요</p></div>}<button className="primary" disabled={busy||!content.trim()} onClick={async()=>{
    if(!preview){setError('');await act(async()=>{try{setPreview(await api('/task-merges/preview',{method:'POST',body}));}catch(e){setError(e.message);throw e;}});}
    else if(await act(()=>api('/task-merges',{method:'POST',body}),'업무를 병합했습니다.'))onDone(primary);
  }}>{preview?'확인하고 병합':'병합 결과 확인'}</button></div>;
}

export default function RelationsBoard({tasks,allTasks,links,sortOrder,setSortOrder,activeId,onOpen,renderDetail,Modal,act,busy}) {
  const [actionError,setActionError]=useState('');
  const modalAct=async(fn,message)=>{setActionError('');return act(async()=>{try{return await fn();}catch(e){setActionError(e.message);throw e;}},message);};
  const [selected,setSelected]=useState([]),[mode,setMode]=useState(null),[groupBy,setGroupBy]=useState('priority'),[closed,setClosed]=useState({});
  const selectedTasks=selected.map(id=>allTasks.find(t=>t.id===id)).filter(Boolean);
  const active=allTasks.find(t=>t.id===activeId);
  let groups=[];
  if(groupBy==='priority')groups=['P0','P1','P2','P3'].map(p=>[p,tasks.filter(t=>t.priority===p)]);
  else if(['project','tag'].includes(groupBy)){
    const grouped=new Map();
    tasks.forEach(t=>{const labels=(t.labels||[]).filter(l=>l.kind===groupBy);(labels.length?labels:[{id:'unclassified',name:'미분류'}]).forEach(l=>{if(!grouped.has(l.id))grouped.set(l.id,[l.name,[]]);grouped.get(l.id)[1].push(t);});});
    groups=[...grouped.values()].sort((a,b)=>a[0].localeCompare(b[0],'ko'));
  }
  else if(groupBy==='none')groups=[['전체 업무',tasks]];
  else {
    const parent=new Map(allTasks.map(t=>[t.id,t.id]));
    const root=id=>{while(parent.has(id)&&parent.get(id)!==id)id=parent.get(id);return id;};
    links.forEach(l=>{if(parent.has(l.source_id)&&parent.has(l.target_id))parent.set(root(l.target_id),root(l.source_id));});
    const grouped=new Map();tasks.forEach(t=>{const id=root(t.id);if(!grouped.has(id))grouped.set(id,[]);grouped.get(id).push(t);});
    groups=[...grouped].map(([id,items])=>[items.length===1&&!links.some(l=>l.source_id===id||l.target_id===id)?'단독 업무 · '+items[0].content:'연결 업무 · '+(allTasks.find(t=>t.id===id)?.content||''),items]);
    groups.sort((a,b)=>Math.min(...a[1].map(t=>Number(t.priority[1])))-Math.min(...b[1].map(t=>Number(t.priority[1]))));
  }
  const toggle=id=>setSelected(prev=>prev.includes(id)?prev.filter(x=>x!==id):[...prev,id]);
  return <><div className="board-controls"><label className="task-sort">묶어보기<select aria-label="묶어보기" value={groupBy} onChange={e=>setGroupBy(e.target.value)}><option value="priority">우선순위</option><option value="connected">연결 업무</option><option value="project">프로젝트</option><option value="tag">태그</option><option value="none">없음</option></select></label><TaskSort value={sortOrder} onChange={setSortOrder}/></div><div className="priority-workspace"><section aria-label="우선순위 업무 목록" className="priority-list">{groups.filter(([,items])=>items.length).map(([label,items])=><section className="priority-group" key={label}><button className={`priority-group-title ${groupBy==='priority'?label:''}`} onClick={()=>setClosed({...closed,[label]:!closed[label]})} aria-expanded={!closed[label]}>{closed[label]?'▸':'▾'} {label} <span>{items.length}건</span>{groupBy==='connected'&&<small>최고 우선순위 {items.map(t=>t.priority).sort()[0]}</small>}</button>{!closed[label]&&items.map(t=><div className={`priority-task-row ${t.id===activeId?'active':''}`} key={t.id}><input type="checkbox" aria-label={`${t.content} 선택`} checked={selected.includes(t.id)} onChange={()=>toggle(t.id)}/><button className="priority-task-open" onClick={()=>onOpen(t.id)}><span className={`priority ${t.priority}`}>{t.priority}</span><strong>{t.content}</strong><span className="badge">{taskStatuses[t.status]}</span><small className={t.due_at&&Date.parse(t.due_at)<Date.now()&&!['done','cancelled'].includes(t.status)?'overdue':''}>{fmt(t.due_at)}</small><span className="classification-row-tags">{(t.labels||[]).map(l=><span key={l.id} className={`classification-chip ${l.kind}`}>{l.kind==='tag'?'#':''}{l.name}</span>)}{t.suggestionCount>0&&<span className="badge amber">분류 제안 {t.suggestionCount}</span>}</span><small>연결 {links.filter(l=>l.source_id===t.id||l.target_id===t.id).length}개</small></button></div>)}</section>)}{!tasks.length&&<p className="empty">조건에 맞는 업무가 없어요.</p>}<div className="selection-actions"><strong>{selectedTasks.length}개 선택</strong><button className="secondary" disabled={busy||selectedTasks.length!==2} onClick={()=>{setActionError('');setMode('link');}}>업무 연결</button><button className="secondary" disabled={busy||selectedTasks.length<2} onClick={()=>{setActionError('');setMode('merge');}}>중복 업무 병합</button>{selected.length>0&&<button className="quiet" onClick={()=>setSelected([])}>선택 해제</button>}<small>연결은 2개, 병합은 2개 이상 선택하세요.</small></div></section><aside className="board-detail" aria-label="업무 상세 패널">{active?<><Relations task={active} tasks={allTasks} links={links} act={act} busy={busy} onOpen={onOpen}/>{renderDetail(active)}</>:<div className="empty">목록에서 업무를 선택해 주세요.</div>}</aside></div>{mode&&<Modal title={mode==='link'?'업무 연결':'중복 업무 병합'} onClose={()=>setMode(null)}>{actionError&&<p className="error" role="alert">{actionError}</p>}{mode==='link'?<LinkForm tasks={selectedTasks} act={modalAct} busy={busy} onDone={()=>{setMode(null);setSelected([]);}}/>:<MergeForm tasks={selectedTasks} act={modalAct} busy={busy} onDone={id=>{setMode(null);setSelected([]);onOpen(id);}}/>}</Modal>}</>;
}
