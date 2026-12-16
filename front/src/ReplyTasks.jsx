import React, {useState} from 'react';
import {api} from './api';
import {taskStatuses} from './TaskProgress';

function available(t) {
  return t && !t.merged_into && !t.archived_board_id && !['done','cancelled'].includes(t.status);
}

export function ReplyTasks({workflow, tasks, linked, act, busy, dirty}) {
  const [query,setQuery] = useState('');
  const editable = workflow.status==='draft_ready';
  const matches = tasks.filter(t=>available(t) && !linked.includes(t.id) &&
    t.content.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));
  function save(task_ids) {
    return act(()=>api('/reply-workflows/'+workflow.id+'/tasks',{
      method:'PUT',body:{expected_version:workflow.version,task_ids}
    }), '연결된 업무를 저장했습니다.');
  }
  return <section className="reply-links" aria-label="연결된 업무">
    <strong>연결된 업무 · {linked.length}</strong>
    {linked.map(id=><div className="link-row" key={id}>
      <span>{tasks.find(t=>t.id===id)?.content||'업무를 찾을 수 없습니다.'}</span>
      {editable && <button type="button" className="quiet" disabled={busy||dirty}
        onClick={()=>save(linked.filter(item=>item!==id))}>연결 해제</button>}
    </div>)}
    {editable && <>
      <details>
        <summary>+ 업무 카드 연결</summary>
        <input type="search" placeholder="진행할 업무 검색" aria-label="연결할 업무 검색"
          value={query} onChange={e=>setQuery(e.target.value)}/>
        <div className="link-options">
          {matches.map(t=><button type="button" key={t.id} disabled={busy||dirty}
            onClick={()=>save([...linked,t.id])}>
            <small>{t.priority} · {taskStatuses[t.status]}</small>{t.content}
          </button>)}
          {!matches.length && <p>연결할 업무가 없습니다.</p>}
        </div>
      </details>
      <small>{dirty?'초안 수정을 저장한 후 연결을 변경하세요.':'업무 연결은 메일 본문을 바꾸지 않습니다. 발송 후 연결된 업무의 완료 여부를 묻습니다.'}</small>
    </>}
  </section>;
}

export function CompletionPrompt({delivery,tasks,act,busy,later,error}) {
  const [chosen,setChosen] = useState({});
  const linked = delivery.linked_task_ids.map(id=>tasks.find(t=>t.id===id)).filter(available);
  const complete = Object.fromEntries(linked.filter(t=>chosen[t.id]===t.version).map(t=>[t.id,t.version]));
  const count = Object.keys(complete).length;
  function resolve(selection) {
    return act(()=>api('/deliveries/'+delivery.id+'/resolve',{method:'POST',body:{complete:selection}}),
      Object.keys(selection).length?'선택한 업무를 완료했습니다.':'업무 상태를 유지했습니다.');
  }
  return <div className="reply-resolution">
    <strong>{delivery.snapshot.subject}</strong>
    <p>목업 발송이 완료되었습니다. 지금 완료할 업무만 선택하세요. 선택하지 않은 업무는 현재 상태를 유지합니다.</p>
    {linked.map(t=><label className="link-row" key={t.id}>
      <input type="checkbox" disabled={busy} checked={chosen[t.id]===t.version}
        onChange={e=>setChosen({...chosen,[t.id]:e.target.checked?t.version:null})}/>
      <span>{t.content}<small>{t.priority} · {taskStatuses[t.status]}</small></span>
    </label>)}
    {!linked.length && <p>현재 완료할 수 있는 연결 업무가 없습니다.</p>}
    {error && <p className="error" role="alert">{error}</p>}
    <div className="cycle-actions">
      <button className="quiet" disabled={busy} onClick={later}>나중에</button>
      <button className="secondary" disabled={busy} onClick={()=>resolve({})}>상태 유지</button>
      <button className="primary" disabled={busy||!count} onClick={()=>resolve(complete)}>선택한 업무 완료 ({count})</button>
    </div>
    <small>나중에 선택하면 메일함의 보낸 메일에서 다시 확인할 수 있습니다.</small>
  </div>;
}
