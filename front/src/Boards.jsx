import React, {useState} from 'react';
import {Plus, Pencil, CalendarDays, CheckCircle2, Search, Layers3, Archive, ChevronRight, MessageCircle, ArrowUpDown} from 'lucide-react';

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

function archiveDate(value) {
  return value ? new Date(value).toLocaleDateString('ko-KR',{year:'numeric',month:'2-digit',day:'2-digit'}) : '—';
}

export function Backlog({boards,tasks,renderDetail}) {
  const [boardId,choose]=useState(null);
  const [taskId,open]=useState(null);
  const [search,setSearch]=useState('');
  const [order,sort]=useState('recent');
  const board=boards.find(b=>b.id===boardId);
  const names=new Map(boards.map(b=>[b.id,b.name]));
  const needle=search.trim().toLowerCase();
  const counts=new Map();
  const matches=tasks.filter(t=>{
    const hit=[t.content,t.description,names.get(t.archived_board_id),...t.labels.map(l=>l.name)]
      .some(text=>text?.toLowerCase().includes(needle));
    if(hit)counts.set(t.archived_board_id,(counts.get(t.archived_board_id)||0)+1);
    return hit;
  });
  const rows=matches.filter(t=>!board || t.archived_board_id===board.id).sort((a,b)=>{
    if(order==='title')return a.content.localeCompare(b.content,'ko');
    const delta=(Date.parse(b.completed_at)||0)-(Date.parse(a.completed_at)||0);
    return order==='recent'?delta:-delta;
  });
  const selected=rows.find(t=>t.id===taskId);
  const empty=!boards.length?'아직 종료된 보드가 없습니다':needle?'검색 결과가 없습니다':'완료된 업무가 없습니다';
  return <div className={'archive-layout'+(selected?' inspecting':'')}>
    <section aria-label="이전 보드" className="archive-index">
      <h2><Layers3 size={17}/> 이전 보드 <b>{boards.length}</b></h2>
      <div className="archive-choices">
        {[{id:null,name:'전체 보드'},...boards].map(b=>
          <button key={b.id??'all'} aria-pressed={boardId===b.id}
            onClick={()=>{choose(b.id);open(null);}}>
            <span>{b.name}
              {b.id && <small>{b.start_date?period(b):archiveDate(b.closed_at)+' 종료'}</small>}
            </span>
            <b>{b.id?(counts.get(b.id)||0):matches.length}</b>
          </button>)}
      </div>
    </section>
    <section className="archive-main" aria-label="완료 업무">
      <div className="archive-heading">
        <h2>{board?.name||'전체 보드'} <b>완료 {rows.length}건</b></h2>
        {board && <p>{archiveDate(board.closed_at)} 종료{board.description && ' · '+board.description}</p>}
        <div className="archive-tools">
          <label className="search"><Search size={17}/><input type="search" aria-label="백로그 검색"
            placeholder="제목, 내용, 보드, 태그 검색" value={search}
            onChange={e=>{setSearch(e.target.value);open(null);}}/></label>
          <label className="archive-sort"><ArrowUpDown size={15}/>
            <select aria-label="완료 업무 정렬" value={order} onChange={e=>sort(e.target.value)}>
              <option value="recent">최근 완료순</option><option value="old">오래된 순</option>
              <option value="title">제목순</option>
            </select>
          </label>
        </div>
      </div>
      {!rows.length ? <div className="empty">
        <Archive size={34}/><h3>{empty}</h3>
        <p>{!boards.length?'새 보드를 만들면 이전 보드의 완료 업무가 여기에 모입니다.':
          needle?'다른 검색어를 입력하거나 보드를 변경해 보세요.':'다른 보드를 선택해 보세요.'}</p>
        {needle && <button className="secondary" onClick={()=>setSearch('')}>검색 지우기</button>}
      </div> : <>
        <div className="archive-columns" aria-hidden="true"><span>업무</span><span>우선순위</span><span>완료일</span></div>
        {rows.map(t=><button className="archive-row" key={t.id} aria-expanded={selected===t}
          onClick={()=>open(selected===t?null:t.id)}>
          <CheckCircle2 size={18}/>
          <span className="archive-title"><strong>{t.content}</strong>
            <span className="archive-meta">
              {!board && <span>{names.get(t.archived_board_id)}</span>}
              {t.labels.map(l=><span className={'classification-chip '+l.kind} key={l.id}>#{l.name}</span>)}
              {!!t.comments.length && <span><MessageCircle size={13}/> {t.comments.length}</span>}
            </span>
          </span>
          <span className={'priority '+t.priority}>{t.priority}</span>
          <time dateTime={t.completed_at||undefined}>{archiveDate(t.completed_at)}</time>
          <ChevronRight size={16}/>
        </button>)}
      </>}
    </section>
    {selected && <aside key={selected.id} className="archive-detail board-detail compact-board" aria-label="백로그 업무 상세">
      {renderDetail(selected,()=>open(null))}
    </aside>}
  </div>;
}
