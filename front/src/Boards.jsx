import React, {useState} from 'react';
import {Plus, Pencil, CalendarDays, CheckCircle2} from 'lucide-react';

export function period(board) {
  return board.start_date ? `${board.start_date} ~ ${board.end_date}` : '일정 미지정';
}

export function BoardHeader({board, tasks, busy, create, saveBoard,draft,setDraft,add}) {
  const done = tasks.filter(t => t.status === 'done').length;
  const begin = editing => setDraft({
    editing, id:board.id, name:editing ? board.name : '',
    description:editing ? board.description || '' : '',
    start:editing ? board.start_date || '' : '',
    end:editing ? board.end_date || '' : '',
  });
  const invalid = draft && (Boolean(draft.start)!==Boolean(draft.end) || draft.end<draft.start);
  async function submit(event) {
    event.preventDefault();
    if (invalid || busy || board.id!==draft.id) return;
    const dates = {description:draft.description.trim(),start_date:draft.start||null,end_date:draft.end||null};
    const saved = draft.editing ? await saveBoard(draft.id,{...dates,name:draft.name.trim()})
      : await create(draft.name.trim(),draft.id,dates);
    if (saved) setDraft(null);
  }
  return <section className="cycle-header">
    <div className="board-name"><h2>{board.name}</h2>
      <button disabled={!!draft} className="icon-button" aria-label="보드 수정" onClick={()=>begin(true)}><Pencil size={16}/></button>
      <small><CalendarDays size={15}/> {period(board)}</small>
      {board.description && <p className="board-description">{board.description}</p>}</div>
    {!draft ? <button className="secondary" onClick={add}><Plus size={16}/> 업무 추가</button> :
      <form onSubmit={submit}>
        <input required autoFocus maxLength={80} placeholder="보드 이름" aria-label={draft.editing?'보드 이름':'새 보드 이름'}
          value={draft.name} onChange={e=>setDraft({...draft,name:e.target.value})}/>
        <textarea aria-label="보드 설명" rows={2} maxLength={300} placeholder="보드 목표나 간단한 설명 (선택, 최대 300자)"
          value={draft.description} onChange={e=>setDraft({...draft,description:e.target.value})}/>
        <label>시작일<input type="date" value={draft.start}
          onChange={e=>setDraft({...draft,start:e.target.value})}/></label>
        <label>종료일<input type="date" min={draft.start} value={draft.end}
          onChange={e=>setDraft({...draft,end:e.target.value})}/></label>
        <button className="primary" disabled={busy || invalid || !draft.name.trim() || draft.id!==board.id}>
          {draft.editing?'변경 저장':'생성'}
        </button>
        <button type="button" className="quiet" disabled={busy} onClick={()=>setDraft(null)}>취소</button>
        {draft.id!==board.id ? <small>현재 보드가 변경되었습니다. 취소 후 다시 시작하세요.</small> :
          invalid ? <small role="alert">시작일과 종료일을 순서대로 선택하거나 두 날짜를 모두 비워 주세요.</small> :
          !draft.editing && <small>계획 기간과 관계없이 생성 즉시 현재 보드를 종료합니다. 완료 업무 {done}건은 백로그에 보관하고 할 일·진행 중·회신 대기는 새 보드로 이어집니다.</small>}
      </form>}
  </section>;
}

export function Backlog({boards, tasks, renderDetail}) {
  const [boardId, choose] = useState(null);
  const [taskId, open] = useState(null);
  const [search, setSearch] = useState('');
  const needle = search.trim().toLocaleLowerCase();
  const names = new Map(boards.map(b=>[b.id,b.name]));
  const matches = tasks.filter(t=>[t.content,names.get(t.archived_board_id),...t.labels.map(l=>l.name)]
    .some(text=>text?.toLocaleLowerCase().includes(needle)));
  const rows = matches.filter(t=>!boardId || t.archived_board_id===boardId)
    .sort((a,b)=>(b.completed_at||'').localeCompare(a.completed_at||''));
  const selected = rows.find(t=>t.id===taskId);
  return <div className="archive-layout">
    <section aria-label="이전 보드" className="archive-index">
      {[{id:null,name:'전체 보드'},...boards].map(b=>
        <button key={b.id??'all'} aria-pressed={boardId===b.id} onClick={()=>{choose(b.id);open(null);}}>
          <span>{b.name}{b.id && <small>#{b.id} · {period(b)}<br/>{new Date(b.closed_at).toLocaleDateString('ko-KR')} 종료</small>}</span>
          <b>{b.id ? matches.filter(t=>t.archived_board_id===b.id).length : matches.length}</b>
        </button>)}
    </section>
    <section className="archive-main">
      <input type="search" aria-label="백로그 검색" placeholder="업무 내용, 보드 이름, 태그 검색"
        value={search} onChange={e=>{setSearch(e.target.value);open(null);}}/>
      <h2>{names.get(boardId)||'전체 보드'} · 완료 {rows.length}건</h2>
      {!rows.length && <p>{boards.length ? '조건에 맞는 완료 업무가 없습니다.' : '새 보드를 만들면 이전 보드의 완료 업무가 여기에 표시됩니다.'}</p>}
      {rows.map(t=><React.Fragment key={t.id}>
        <button className="archive-row" aria-expanded={selected===t} onClick={()=>open(selected===t?null:t.id)}>
          <CheckCircle2 size={18}/><span>{t.content}<small>{names.get(t.archived_board_id)} · {t.priority} {t.labels.map(l=>' #'+l.name).join('')}</small></span>
          <time>{t.completed_at && new Date(t.completed_at).toLocaleDateString('ko-KR')}</time>
        </button>
        {selected===t && <div className="compact-board">
          <p>완료 상태를 변경하면 이 업무는 현재 보드로 돌아갑니다.</p>
          {renderDetail(t)}
        </div>}
      </React.Fragment>)}
    </section>
  </div>;
}
