import {ArchiveStats} from './WorkTime';
import {api} from './api';
import SearchField from './SearchField';
import React, {useEffect,useState} from 'react';
import {Plus, Pencil, CalendarDays, ArrowRight, Info, CheckCircle2, Layers3, ChartColumn, Archive, ChevronRight, MessageCircle, ArrowUpDown} from 'lucide-react';

export function period(board) {
  return board.start_date ? `${board.start_date} ~ ${board.end_date}` : '일정 미지정';
}

export function BoardHeader({board,edit,add}) {
  return <section className="cycle-header">
    <div className="board-name"><h2>{board.name}</h2>
      <button className="icon-button" aria-label="보드 수정" onClick={edit}><Pencil size={16}/></button>
      <small><CalendarDays size={15}/> {period(board)}</small>
      {board.description && <p className="board-description">{board.description}</p>}</div>
    <button className="secondary" onClick={add}><Plus size={16}/> 업무 추가</button>
  </section>;
}

export function dateValue(date) {
  return [date.getFullYear(),date.getMonth()+1,date.getDate()].map(v=>String(v).padStart(2,'0')).join('-');
}

function boardPeriods(today) {
  const year=today.getFullYear(), month=today.getMonth();
  const monday=today.getDate()-(today.getDay()+6)%7;
  const day=n=>dateValue(new Date(year,month,n));
  return [
    ['이번 주',day(monday),day(monday+6)],
    ['다음 주',day(monday+7),day(monday+13)],
    ['이번 달',day(1),dateValue(new Date(year,month+1,0))],
    ['일정 없음','',''],
  ];
}

function BoardTransition({board,tasks}) {
  const count=status=>tasks.filter(t=>t.status===status).length;
  const todo=count('todo'), progress=count('in_progress'), waiting=count('waiting');
  return <section className="board-transition" aria-label="보드 전환 안내">
    <h3><Info size={17}/> 생성하면 무엇이 바뀌나요?</h3>
    <p>현재 보드 <strong>‘{board.name}’</strong>가 즉시 종료되고 새 보드만 활성화됩니다.</p>
    <div className="transition-row">
      <Layers3 size={17}/><div><strong>새 보드에서 계속</strong>
        <small>할 일 {todo}건 · 진행 중 {progress}건 · 회신 대기 {waiting}건</small></div>
      <b>{todo+progress+waiting}건</b>
    </div>
    <div className="transition-row">
      <Archive size={17}/><div><strong>백로그에 보관</strong>
        <small>완료한 업무는 이전 보드 이름으로 찾을 수 있어요.</small></div>
      <b>{count('done')}건</b>
    </div>
    <p>필터로 숨긴 업무도 포함됩니다. 댓글과 분류는 유지됩니다.
      {count('cancelled')>0 && ' 제외 업무 '+count('cancelled')+'건은 제외 필터에서 확인할 수 있습니다.'}</p>
  </section>;
}

export function BoardForm({editing,board,current,tasks,busy,error,save,cancel}) {
  const [name,setName]=useState(editing?board.name:'');
  const [description,setDescription]=useState(editing?board.description||'':'');
  const [start,setStart]=useState(editing?board.start_date||'':'');
  const [end,setEnd]=useState(editing?board.end_date||'':'');
  const stale=current?.id!==board.id;
  const dateError=!!start!==!!end?'시작일과 종료일을 모두 선택하거나 일정을 비워 주세요.':
    end<start?'종료일은 시작일과 같거나 이후여야 합니다.':'';
  const disabled=busy||stale||!!dateError||!name.trim();
  const nameLabel=editing?'보드 이름':'새 보드 이름';
  function submit(event) {
    event.preventDefault();
    if(!disabled)save({name:name.trim(),description:description.trim(),start_date:start||null,end_date:end||null});
  }
  return <form className="board-form" onSubmit={submit}>
    <div className="board-fields">
      <label>{nameLabel}
        <input data-initial-focus required maxLength={80} value={name} placeholder="예: 4월 2주차 운영 업무"
          onChange={e=>setName(e.target.value)} onKeyDown={e=>{if(e.key==='Enter' && !e.nativeEvent.isComposing)e.preventDefault();}}/>
      </label>
      <div>
        <div className="board-field-title"><label htmlFor="board-description">보드 설명</label>
          <small>선택 · {description.length}/300</small></div>
        <textarea id="board-description" rows={2} maxLength={300} value={description}
          placeholder="이번 보드의 목표나 팀에 공유할 내용을 적어 주세요." onChange={e=>setDescription(e.target.value)}/>
      </div>
      <fieldset>
        <legend><CalendarDays size={16}/> 계획 기간 <small>선택</small></legend>
        <div className="board-periods">
          {boardPeriods(new Date()).map(([title,from,to])=>
            <button type="button" key={title} aria-pressed={start===from && end===to}
              onClick={()=>{setStart(from);setEnd(to);}}>{title}</button>)}
        </div>
        <div className="board-dates">
          <label>시작일<input type="date" value={start} onChange={e=>setStart(e.target.value)}/></label>
          <label>종료일<input type="date" min={start} value={end} onChange={e=>setEnd(e.target.value)}/></label>
        </div>
        {dateError && <p role="alert">{dateError}</p>}
        <p>일정은 계획용입니다. 시작일과 종료일에 보드가 자동 전환되지는 않습니다.</p>
      </fieldset>
      {stale ? <p role="alert">현재 보드가 변경되었습니다. 닫고 다시 열어 주세요.</p> :
        !editing && <BoardTransition board={current} tasks={tasks}/>}
      {error && !stale && <p role="alert">{error}</p>}
    </div>
    <div className="board-form-actions">
      <button className="secondary" type="button" disabled={busy} onClick={cancel}>취소</button>
      <button className="primary" disabled={disabled}>
        {busy?'저장 중…':editing?'변경 저장':'생성하고 전환'}{!editing && <ArrowRight size={16}/>}
      </button>
    </div>
  </form>;
}

function archiveDate(value) {
  return value ? new Date(value).toLocaleDateString('ko-KR',{year:'numeric',month:'2-digit',day:'2-digit'}) : '—';
}

export function Backlog({boards,enrich,revision,renderDetail}) {
  const [boardId,choose]=useState(null);
  const [taskId,open]=useState(null);
  const [search,setSearch]=useState('');
  const [stats,showStats]=useState(false);
  const [order,sort]=useState('recent');
  const board=boards.find(b=>b.id===boardId);
  const names=new Map(boards.map(b=>[b.id,b.name]));
  const needle=search.trim().toLowerCase();
  const [more,setMore]=useState(false);
  const [result,setResult]=useState(null);
  const [error,setError]=useState('');
  const params=new URLSearchParams({q:needle,order});
  if(stats)params.set('stats','true');
  if(board)params.set('board_id',board.id);
  const path='/backlog?'+params;
  const shown=result?.path===path?result.items.length:0;
  useEffect(()=>{
    let active=true;
    setError('');
    // Refresh loaded rows after edits, but append only the next 50 on demand.
    const load=()=>api(path+'&limit='+Math.max(50,shown)).then(value=>{
      if(active)setResult({...value,path});
    }).catch(e=>{if(active)setError(e.message);});
    const timer=needle?setTimeout(load,180):null;
    if(!needle)load();
    return ()=>{active=false;clearTimeout(timer);};
  },[path,revision,enrich,needle]);
  async function loadMore(){
    if(more)return;
    setMore(true);
    try{
      const next=await api(path+'&offset='+shown);
      setResult(old=>old===result?{...next,path,items:[...old.items,...next.items]}:old);
    }catch(e){setError(e.message);}
    finally{setMore(false);}
  }
  const counts=result?.counts||{};
  const total=Object.values(counts).reduce((n,c)=>n+c,0);
  const count=board?counts[board.id]||0:total;
  const loading=path!==result?.path;
  const rows=loading?[]:result.items.map(enrich);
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
            <b>{b.id?(counts[b.id]||0):total}</b>
          </button>)}
      </div>
    </section>
    <section className="archive-main" aria-label="완료 업무">
      <div className="archive-heading">
        <h2>{board?.name||'전체 보드'} <b>완료 {count}건</b></h2>
        {board && <p>{archiveDate(board.closed_at)} 종료{board.description && ' · '+board.description}</p>}
        <div className="archive-tools">
          <SearchField label="백로그 검색" placeholder="제목, 내용, 보드, 태그 검색" value={search}
            onChange={value=>{setSearch(value);open(null);}}/>
          <button className="secondary stats-toggle" aria-pressed={stats} onClick={()=>showStats(!stats)}><ChartColumn size={15}/>통계</button>
          <label className="archive-sort"><ArrowUpDown size={15}/>
            <select aria-label="완료 업무 정렬" value={order} onChange={e=>{sort(e.target.value);}}>
              <option value="recent">최근 완료순</option><option value="old">오래된 순</option>
              <option value="title">제목순</option>
            </select>
          </label>
        </div>
        {stats && !loading && result?.stats && <ArchiveStats stats={result.stats} count={count}/>}
      </div>
      {error?<p role="alert">{error}</p>:loading?<p className="hint">완료 업무를 불러오는 중…</p>:!rows.length ? <div className="empty">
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
              {t.created_at && <span title={new Date(t.created_at).toLocaleString('ko-KR')}>생성 {archiveDate(t.created_at)}</span>}
              {t.labels.map(l=><span className={'classification-chip '+l.kind} key={l.id}>#{l.name}</span>)}
              {!!t.comment_count && <span><MessageCircle size={13}/> {t.comment_count}</span>}
            </span>
          </span>
          <span className={'priority '+t.priority}>{t.priority}</span>
          <time dateTime={t.completed_at||undefined}>{archiveDate(t.completed_at)}</time>
          <ChevronRight size={16}/>
        </button>)}
        {rows.length<count && <button className="secondary" disabled={more} onClick={loadMore}>
          더 보기 · {rows.length} / {count}</button>}
      </>}
    </section>
    {selected && <aside key={selected.id} className="archive-detail board-detail compact-board" aria-label="백로그 업무 상세">
      {renderDetail(selected,()=>open(null))}
    </aside>}
  </div>;
}
