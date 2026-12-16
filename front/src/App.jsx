import React, { useCallback, useEffect, useRef, useState } from 'react';
import { BoardHeader, Backlog, period } from "./Boards";
import { Archive, ArrowDownLeft, ArrowRight, Bell, Check, CheckCheck, ChevronRight, CircleHelp, Clock3, Inbox, Layers3, LoaderCircle, Mail, MessageSquareText, Plus, RefreshCw, Search, Send, ShieldCheck, Sparkles, X } from 'lucide-react';
import { api, key } from './api';
import './style.css';
import Classifications from './Classifications';
import {ReplyAssistant,AnswerForm,isActiveReply} from './ReplyAssistant';
import TaskBoard from './TaskBoard';
import {TagFilter, matchesTags, TagLibrary} from './TagPicker';
import PushSettings from './PushSettings';
import { TaskSort, sortTasks } from './TaskSort';
import { TaskStatusSummary, TaskActivity, taskStatuses, matchesTask } from './TaskProgress';

const labels = { todo:'할 일', in_progress:'진행 중', waiting:'회신 대기', done:'완료', cancelled:'제외', queued:'분석 대기', running:'분석 중', succeeded:'분석 완료', failed:'분석 실패', planning:'답장 준비 중', waiting_user:'답변 필요', generating:'초안 생성 중', merge_review:'병합 후 재검토', draft_ready:'승인 대기', queued_send:'발송 대기', sending:'발송 중', sent:'발송 완료', generation_failed:'생성 실패', send_unknown:'발송 확인 필요' };
const eventNames = { 'mail.received':'새 메일이 도착했습니다', 'analysis.completed':'업무 분석이 완료되었습니다', 'analysis.failed':'메일 분석에 실패했습니다', 'analysis.review_required':'재분석 결과를 확인해 주세요', 'reply.input_required':'답장에 필요한 정보가 있습니다', 'reply.draft_ready':'답장 초안이 준비되었습니다', 'reply.sent':'목업 발신함에 저장했습니다', 'reply.generation_failed':'초안 생성에 실패했습니다', 'reply.send_unknown':'발송 결과 확인이 필요합니다' };
const fmt = (date) => date ? new Date(date).toLocaleString('ko-KR', { month:'short', day:'numeric', hour:'2-digit', minute:'2-digit' }) : '마감 없음';
const Badge = ({children, tone = ''}) => <span className={`badge ${tone}`}>{children}</span>;
const Priority = ({value}) => <span className={`priority ${value}`}>{value}</span>;
const Empty = ({title, description, icon: Icon = Inbox}) => <div className="empty"><Icon size={36}/><h3>{title}</h3><p>{description}</p></div>;

function taskLocked(task, workflows) {
  return workflows.some(w=>w.items?.some(i=>i.task_id===task.id)&&['queued_send','sending','send_unknown'].includes(w.status));
}

export default function App() {
  const [boardTaskId, setBoardTaskId] = useState(null);
  const [folder,setFolder] = useState('inbox');
  const [page, setPage] = useState('tasks');
  const [projectFilter,setProjectFilter]=useState('');
  const [tagFilters,setTagFilters]=useState([]);
  const [tagMatch,setTagMatch]=useState('all');
  const [pendingOnly,setPendingOnly]=useState(false);
  const [sortOrder, setSortOrder] = useState('priority');
  useEffect(()=>{if(window.location.hash.startsWith('#/tasks/'))window.history.replaceState({},'',window.location.pathname+window.location.search);},[]);
  const [data, setData] = useState({ boards:[], tasks:[], mails:[], workflows:[], deliveries:[], notifications:[], classification:{labels:[],assignments:[],suggestions:[]}, unread:0 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [toast, setToast] = useState('');
  const [query, setQuery] = useState('');
  const [statuses,setStatuses] = useState([]);
  const [priorities,setPriorities] = useState([]);
  const [unreadOnly,setUnreadOnly] = useState(false);
  const [quickOnly,setQuickOnly] = useState(false);
  const [filtersOpen,setFiltersOpen] = useState(false);
  function resetFilters(status) {
    setStatuses(status==='open' ? ['todo','in_progress','waiting'] :
      taskStatuses[status] ? [status] : []);
    setQuickOnly(status==='quick');
    setPriorities([]);
    setUnreadOnly(false);
    setPendingOnly(false);
    setProjectFilter('');
    setTagFilters([]);
    setQuery('');
    setBoardTaskId(null);
  }
  const [selected, setSelected] = useState(null);
  const [composer, setComposer] = useState(false);
  const [notificationsOpen, setNotificationsOpen] = useState(new URLSearchParams(window.location.search).has('notifications'));
  const [busy, setBusy] = useState(false);
  const refresh = useCallback(async () => {
    try {
      const [tasks,mails,workflows,deliveries,notifications,classification] = await Promise.all(['/tasks','/mails','/reply-workflows','/deliveries','/notifications','/classifications'].map(p => api(p)));
      setData({boards:tasks.boards||[],tasks:tasks.items,mails:mails.items,workflows:workflows.items,deliveries:deliveries.items,notifications:notifications.items,unread:notifications.unread_count,classification});
    } catch(e) { setError(e.message); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => {
    refresh();
    const stream = new EventSource('/api/events');
    Object.keys(eventNames).forEach(event => stream.addEventListener(event, refresh));
    // Polling also recovers in-progress state changes that do not emit terminal events.
    const timer = setInterval(refresh, 5000);
    return () => { stream.close(); clearInterval(timer); };
  }, [refresh]);
  useEffect(() => { if (toast) { const id = setTimeout(() => setToast(''), 4000); return () => clearTimeout(id); } }, [toast]);
  useEffect(() => {
    const receive = event => { if (event.data?.type === 'open-notifications') { setNotificationsOpen(true); refresh(); } };
    navigator.serviceWorker?.addEventListener('message', receive);
    return () => navigator.serviceWorker?.removeEventListener('message', receive);
  }, [refresh]);
  const act = async (fn, message) => {
    setBusy(true);
    setError('');
    try { await fn(); await refresh(); if(message) setToast(message); return true; }
    catch(e) { setError(e.message); return false; }
    finally { setBusy(false); }
  };
  const allTasks = data.tasks.filter(t=>!t.merged_into).map(t=>({...t,labels:data.classification.assignments.filter(a=>a.task_id===t.id).map(a=>data.classification.labels.find(l=>l.id===a.label_id)).filter(Boolean),suggestionCount:data.classification.suggestions.filter(s=>s.task_id===t.id).length}));
  const canonicalTasks = allTasks.filter(t=>!t.archived_board_id);
  const archived = allTasks.filter(t=>t.archived_board_id);
  const [transfer,setTransfer] = useState(null);
  const currentBoard = data.boards.find(b=>!b.closed_at);
  const createBoard = async (name,current_id,dates) => {
    const ok = await act(()=>api('/boards',{method:'POST',body:{name,current_id,...dates}}),'새 보드를 생성했습니다.');
    if (ok) resetFilters();
    return ok;
  };
  async function confirmTransfer() {
    const {task,status,target} = transfer;
    const ok = await act(()=>api(`/tasks/${task.id}`,{method:'PATCH',body:{
      expected_version:task.version,status,target_board_id:target.id
    }}), `${target.name} 보드의 ‘${labels[status]}’ 상태로 이동했습니다.`);
    if (!ok) return;
    setTransfer(null);
    resetFilters(status==='cancelled'?'cancelled':null);
    setBoardTaskId(task.id);
    setPage('tasks');
  }
  const openTasks = canonicalTasks.filter(t => !['done','cancelled'].includes(t.status));
  const filtered = canonicalTasks.filter(t =>
    matchesTask(t, quickOnly?'quick':'all',query) &&
    (statuses.length ? statuses.includes(t.status) : t.status!=='cancelled') &&
    (!priorities.length || priorities.includes(t.priority)) &&
    (!projectFilter || t.labels.some(l=>l.id===projectFilter)) &&
    matchesTags(t.labels,tagFilters,tagMatch) && (!pendingOnly || t.suggestionCount>0));
  const unreadCount = filtered.filter(t=>t.viewed_at===null).length;
  const visibleTasks = sortTasks(filtered.filter(t=>!unreadOnly || t.viewed_at===null), data.mails, sortOrder);
  const extraCount = statuses.length + priorities.length + Number(quickOnly) + Number(pendingOnly) + Number(!!projectFilter);
  const activeTask = canonicalTasks.find(t=>t.id===boardTaskId);
  async function openCard(id) {
    setBoardTaskId(id);
    if (!id || canonicalTasks.find(t=>t.id===id)?.viewed_at!==null) return;
    try {
      const {viewed_at} = await api(`/tasks/${id}/viewed`,{method:'PUT'});
      setData(prev=>({...prev,tasks:prev.tasks.map(t=>t.id===id?{...t,viewed_at}:t)}));
    } catch(e) { setError(e.message); }
  }
  const waiting = data.workflows.filter(w => w.status === 'waiting_user');
  const replies = data.workflows.filter(isActiveReply);
  const [replyId,setReplyId] = useState(null);
  function showAssistant(id) {
    setSelected(null);
    setReplyId(id);
    setPage('assistant');
  }
  async function startReply(id) {
    let reply;
    if (await act(async()=>{reply=await api('/mails/'+id+'/reply',{method:'POST'});})) {
      showAssistant(reply.id);
    }
  }
  const nav = [ ['tasks','업무 보드',Layers3,openTasks.length], ['backlog','백로그',Archive,archived.length], ['mails','메일함',Inbox,data.mails.length], ['assistant','업무 어시스턴트',Sparkles,replies.length] ];
  const titles = { tasks:['업무의 다음 순서, 한눈에.','메일은 Orbit이 정리할게요. 지금 필요한 업무에 집중하세요.'], mails:['메일에서 시작되는 업무','메일 원문과 분석 결과를 함께 확인하세요.'], assistant:['업무 어시스턴트','답장 도우미에서 원본을 보며 답변을 작성하고 발송 전 검토하세요.'], backlog:['백로그','이전 보드에서 완료한 업무를 검색하고 관리하세요.'] };
  const workflow = selected?.kind === 'workflow' ? data.workflows.find(w => w.id === selected.id) : null;
  const renderTaskPanel = detailTask => {
    const sourceIds = data.tasks.filter(t=>t.id===detailTask.id||t.merged_into===detailTask.id).map(t=>t.id);
    const sourceMails = [...new Set(data.tasks.filter(t=>sourceIds.includes(t.id)).map(t=>t.mail_id))];
    return <div key={detailTask.id} className="task-detail-sections">
      <section className="workspace-section"><h2>업무 관리</h2><TaskDetail task={detailTask}
        onTransfer={status=>{setError('');setTransfer({task:detailTask,status,target:currentBoard,
          source:data.boards.find(b=>b.id===detailTask.archived_board_id)});}} data={data} act={act} busy={busy}/></section>
      <Classifications task={detailTask} catalog={data.classification} act={act} busy={busy}/>
      <details className="workspace-section"><summary>관련 메일 · {sourceMails.length}</summary>{sourceMails.map(id=><MailDetail key={id} id={id} act={act} busy={busy}/>)}</details>
      <details className="workspace-section"><summary>질문 · 답변 · 답장 · {data.workflows.filter(w=>w.items?.some(i=>sourceIds.includes(i.task_id))).length}{data.workflows.some(w=>w.items?.some(i=>sourceIds.includes(i.task_id))&&['waiting_user','draft_ready'].includes(w.status))?' · 확인 필요':''}</summary>{data.workflows.filter(w=>w.items?.some(i=>sourceIds.includes(i.task_id))).map(w=><div className="related-workflow" key={w.id}>
        {w.status!=='waiting_user'&&w.questions?.length>0&&<details><summary>저장된 질문과 답변</summary>{w.questions.map(q=><div key={q.question_id}><strong>{q.prompt}</strong><p>{w.answers[q.question_id]?.unknown?'아직 알 수 없음':w.answers[q.question_id]?.value||'답변 없음'}</p></div>)}</details>}
        <Workflow key={w.id+':'+w.version+':'+(w.current_draft?.id||'')} workflow={w} data={data} act={act} busy={busy}/>
      </div>)}</details>
      <details className="workspace-section"><summary>진행 메모 · 변경 기록</summary><TaskActivity task={detailTask} sourceTasks={data.tasks} act={act} busy={busy}/></details>
      <details className="workspace-section"><summary>발송 기록</summary>{data.deliveries.filter(d=>sourceIds.some(id=>d.snapshot.covered_task_ids?.includes(id)||Object.hasOwn(d.snapshot.completion_actions||{},id))).map(d=><details key={d.id}><summary>{d.snapshot.subject} · {labels[d.status]||d.status} · {fmt(d.created_at)}</summary><p>받는 사람: {d.snapshot.to.join(', ')}</p><pre className="mail-body">{d.snapshot.body}</pre></details>)}</details>
    </div>;
  };
  return <div className="app-shell">
    <aside className="sidebar">
      <a className="brand" href="#" onClick={e => {e.preventDefault();setPage('tasks');}}><span className="brand-icon"><Layers3 size={23}/></span>orbit<span className="brand-dot">.</span></a>
      <div className="workspace"><span className="avatar">W</span><div><strong>My workspace</strong><small>개인 업무 공간</small></div><Badge>MVP</Badge></div>
      <div className="nav-label">WORKSPACE</div>
      <nav>{nav.map(([id,label,Icon,count]) => <button key={id} className={page === id ? 'active' : ''} onClick={() => {setPage(id);setQuery('');}}><Icon size={19}/><span>{label}</span><b>{count}</b></button>)}</nav>
      <TaskStatusSummary tasks={canonicalTasks} answers={waiting.length}
        onAnswers={()=>showAssistant(waiting[0]?.id)}
        onFilter={status=>{
          setPage('tasks');
          resetFilters(status);
          setFiltersOpen(true);
        }}/>
      <div className="profile"><span className="avatar dark">나</span><div><strong>나의 워크스페이스</strong><small><i/> 로컬 모드</small></div></div>
    </aside>
    <main>
      <header className="topbar"><div className="breadcrumb">Workspace <ChevronRight size={14}/> <strong>{nav.find(n => n[0] === page)?.[1]}</strong></div><div className="top-actions"><span className="mode-label"><i/> Mock Agent 연결</span><button className="icon-button notification-button" aria-label="알림 열기" onClick={() => setNotificationsOpen(!notificationsOpen)}><Bell size={20}/>{data.unread > 0 && <span className="notification-dot"/>}</button><span className="avatar tiny">나</span></div></header>
      <div className={`content ${['tasks','assistant'].includes(page) ? 'workspace-content' : ''} ${page==='tasks'?'board-content':''}`}>
        <div className="page-heading"><div><div className="eyebrow">YOUR WORK, IN ORBIT</div><h1>{titles[page][0]}</h1><p>{titles[page][1]}</p></div><button className="primary" onClick={() => setComposer(true)}><Plus size={17}/> 테스트 메일 추가</button></div>
        {error && <div className="error app-error" role="alert">{error}<button onClick={() => setError('')} aria-label="오류 닫기"><X size={16}/></button></div>}
        <div className="demo-note"><span><Sparkles size={16}/>로컬 MVP</span> 목업 Agent가 분석하고, 승인한 답장은 로컬 발신함에 저장됩니다. 외부 메일은 발송하지 않습니다.</div>
        {page === 'tasks' && <>
          {currentBoard && <BoardHeader board={currentBoard}
            saveBoard={(id,body)=>act(()=>api(`/boards/${id}`,{method:'PATCH',body}),'보드 정보를 저장했습니다.')} tasks={canonicalTasks} busy={busy} create={createBoard}/>}
          <div className="kanban-tools">
            <h2>나의 업무 <small>{visibleTasks.length}건</small></h2>
            <SearchBox query={query} setQuery={setQuery}/>
            <button className="filter-pill unread" aria-pressed={unreadOnly} onClick={()=>setUnreadOnly(!unreadOnly)}>미확인 {unreadCount}</button>
            <button className="filter-pill" aria-expanded={filtersOpen} onClick={()=>setFiltersOpen(!filtersOpen)}>
              필터{extraCount>0 ? ` · ${extraCount}` : ''} {filtersOpen?'▴':'▾'}
            </button>
            <TaskSort value={sortOrder} onChange={setSortOrder}/>
            {!!(extraCount||unreadOnly||query||tagFilters.length) &&
              <button className="quiet" onClick={()=>resetFilters()}>필터 초기화</button>}
            <button className="quiet" onClick={refresh} aria-label="새로고침"><RefreshCw size={16}/></button>
          </div>
          {filtersOpen && <section className="filter-drawer" aria-label="업무 필터">
            <FilterChoices title="상태" options={Object.entries(taskStatuses)} values={statuses} change={setStatuses}/>
            <FilterChoices title="우선순위" options={['P0','P1','P2','P3'].map(p=>[p,p])} values={priorities} change={setPriorities}/>
            <div><label>프로젝트 <select aria-label="프로젝트 필터" value={projectFilter} onChange={e=>setProjectFilter(e.target.value)}>
              <option value="">전체 프로젝트</option>
              {data.classification.labels.filter(l=>l.kind==='project').map(l=><option key={l.id} value={l.id}>{l.name}</option>)}
            </select></label>
            <button className="filter-pill" aria-pressed={quickOnly} onClick={()=>setQuickOnly(!quickOnly)}>빠른 처리</button>
            <button className="filter-pill" aria-pressed={pendingOnly} onClick={()=>setPendingOnly(!pendingOnly)}>분류 확인 필요</button></div>
          </section>}
          <TagLibrary catalog={data.classification} act={act} busy={busy}/>
          <div className="classification-filters">
            <TagFilter labels={data.classification.labels.filter(l=>l.kind==='tag')}
              selected={tagFilters} onChange={setTagFilters} mode={tagMatch} onModeChange={setTagMatch}/>
          </div>
          {!loading && !visibleTasks.length && <p className="hint" role="status">
            {unreadOnly ? '현재 조건에 맞는 미확인 업무가 없습니다.' : '표시할 업무가 없습니다.'}
          </p>}
          {loading ? <p>업무를 불러오는 중…</p> : <TaskBoard tasks={visibleTasks}
            canMove={task => !busy && !taskLocked(task, data.workflows)}
            onPriority={(task,priority) => act(() => api(`/tasks/${task.id}`, {
              method:'PATCH', body:{expected_version:task.version, priority,
                override_reason:`보드에서 드래그로 우선순위 변경 (${task.priority} → ${priority})`}
            }), `우선순위를 ${priority}로 변경했습니다.`)}
            onMove={(task,status) => act(() => api(`/tasks/${task.id}`, {
              method:'PATCH', body:{expected_version:task.version,status}
            }), '상태를 변경했습니다.')} active={visibleTasks.find(t=>t.id===boardTaskId) || (unreadOnly && filtered.includes(activeTask) ? activeTask : null)} onOpen={openCard} renderDetail={renderTaskPanel}/>}

        </>}
        {page==='backlog' && <Backlog boards={data.boards.filter(b=>b.closed_at)} tasks={archived} renderDetail={renderTaskPanel}/>}
        {page==='mails' && <Mailbox data={data} folder={folder} changeFolder={setFolder} select={setSelected}/>}
        {page==='assistant' && <ReplyAssistant data={data} replies={replies} selectedId={replyId}
          select={setReplyId} openInbox={()=>{setFolder('inbox');setPage('mails');}}
          renderEditor={w=><Workflow key={w.id+':'+w.version+':'+(w.current_draft?.id||'')}
            workflow={w} data={data} act={act} busy={busy} assistant/>}/>}
        <footer className="page-footer"><ShieldCheck size={14}/> Agent는 제안하고, 최종 결정은 사용자가 합니다.<span>Orbit · Local MVP</span></footer>
      </div>
    </main>
    {toast && <div className="toast" role="status"><Check size={18}/>{toast}</div>}
    {selected?.kind==='delivery' && <Modal title="보낸 메일" onClose={()=>setSelected(null)}>
      <h2>{selected.snapshot.subject}</h2>
      <p>받는 사람 · {selected.snapshot.to.join(', ')}</p>
      {!!selected.snapshot.cc?.length && <p>참조 · {selected.snapshot.cc.join(', ')}</p>}
      <p>{labels[selected.status]||selected.status} · {fmt(selected.created_at)}</p>
      <pre className="mail-body">{selected.snapshot.body}</pre>
      <button className="secondary" onClick={()=>setSelected({kind:'workflow',id:selected.workflow_id})}>관련 답장 보기</button>
    </Modal>}
    {transfer && <Modal title="현재 보드로 이동할까요?" onClose={()=>{if(!busy)setTransfer(null);}}>
      <div className="transfer-info">
        <strong>{transfer.task.content}</strong>
        <div>이전 보드 · #{transfer.source.id}<h3>{transfer.source.name}</h3>{period(transfer.source)}</div>
        <div className="destination">현재 열린 보드 · #{transfer.target.id}<h3>{transfer.target.name}</h3>
          {period(transfer.target)}
          {transfer.target.description && <p className="board-description">{transfer.target.description}</p>}
        </div>
        <strong>완료 → {labels[transfer.status]}</strong>
        <p>확인하면 이전 보드의 완료 목록에서 빠지고 현재 보드에서 열립니다. 태그와 메모는 유지되며 보드 필터는 초기화됩니다.</p>
        {currentBoard?.id!==transfer.target.id ? <p role="alert">현재 보드가 바뀌었습니다. 취소 후 다시 선택해 주세요.</p> :
          error && <p role="alert">{error}</p>}
        <div className="cycle-actions">
          <button className="secondary" disabled={busy} onClick={()=>setTransfer(null)}>취소</button>
          <button className="primary" disabled={busy || currentBoard?.id!==transfer.target.id}
            onClick={confirmTransfer}>현재 보드로 이동</button>
        </div>
      </div>
    </Modal>}
    {composer && <Modal title="테스트 메일 추가" onClose={() => setComposer(false)}><Composer busy={busy} act={act} onDone={() => setComposer(false)}/></Modal>}
    {selected?.kind === 'mail' && <Modal title="메일 원문과 분석 이력" onClose={() => setSelected(null)}><button className="primary" disabled={busy} onClick={()=>startReply(selected.id)}>
      <Sparkles size={16}/> 답장 도우미로 열기</button>
      {error && <p role="alert">{error}</p>}
      <MailDetail id={selected.id} act={act} busy={busy}/></Modal>}
    {workflow && <Modal title="질문과 답장" onClose={() => setSelected(null)}><Workflow key={workflow.id + ':' + workflow.version + ':' + (workflow.current_draft?.id || '')} workflow={workflow} data={data} act={act} busy={busy}/></Modal>}
    {notificationsOpen && <Modal title={`알림 · 읽지 않음 ${data.unread}`} onClose={() => setNotificationsOpen(false)}><PushSettings/><div className="notification-actions"><button className="secondary" disabled={busy || !data.unread} onClick={() => act(() => api('/notifications/read-all', {method:'POST'}), '모든 알림을 읽음 처리했습니다.')}>모두 읽음</button><button className="secondary" disabled={busy} onClick={() => act(() => api('/notifications/read', {method:'DELETE'}), '읽은 알림을 삭제했습니다.')}>읽은 알림 삭제</button></div><div className="notification-list">{data.notifications.map(n => <button key={n.id} className={n.read_at ? 'read' : ''} onClick={() => act(async () => {await api(`/notifications/${n.id}`,{method:'PATCH',body:{read:true}});setNotificationsOpen(false);if(replies.some(w=>w.id===n.payload.workflow_id))showAssistant(n.payload.workflow_id);else setSelected({kind:n.payload.workflow_id ? 'workflow':'mail',id:n.payload.workflow_id || n.mail_id});})}><span className="small-icon"><Bell size={17}/></span><div><strong>{eventNames[n.type] || n.type}</strong><p>{fmt(n.created_at)}</p></div>{!n.read_at && <i/>}</button>)}{!data.notifications.length && <Empty title="새로운 알림이 없어요" description="수신과 분석, 초안 생성 결과를 알려드릴게요."/>}</div></Modal>}
  </div>;
}

function FilterChoices({title,options,values,change}) {
  return <div role="group" aria-label={title}><strong>{title}</strong>
    {options.map(([id,label])=>{
      const selected = values.includes(id);
      return <button key={id} className="filter-pill" data-state={id} aria-pressed={selected}
        onClick={()=>change(selected?values.filter(value=>value!==id):[...values,id])}>
        {selected && <span aria-hidden="true">✓ </span>}{label}
      </button>;
    })}
  </div>;
}

function SearchBox({query,setQuery}) {return <label className="search"><Search size={16}/><input aria-label="검색" placeholder="업무 검색" value={query} onChange={e=>setQuery(e.target.value)}/></label>;}
function Modal({title,onClose,children}) {
  const dialog = useRef(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    const previous = document.activeElement;
    const node = dialog.current;
    const selector = 'button:not(:disabled),input:not(:disabled),textarea:not(:disabled),select:not(:disabled),a[href]';
    node.querySelector(selector)?.focus();
    const onKey = e => {
      if(e.key === 'Escape') closeRef.current();
      if(e.key === 'Tab') {
        const fields = [...node.querySelectorAll(selector)];
        const first = fields[0], last = fields[fields.length - 1];
        if(e.shiftKey && document.activeElement === first) {e.preventDefault();last?.focus();}
        else if(!e.shiftKey && document.activeElement === last) {e.preventDefault();first?.focus();}
      }
    };
    document.addEventListener('keydown', onKey);
    const originalOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {document.removeEventListener('keydown',onKey);document.body.style.overflow=originalOverflow;previous?.focus();};
  },[]);
  return <div className="overlay" onClick={onClose}><section ref={dialog} className="modal" role="dialog" aria-modal="true" aria-label={title} onClick={e=>e.stopPropagation()}><header><h2>{title}</h2><button className="icon-button" onClick={onClose} aria-label="닫기"><X/></button></header><div className="modal-body">{children}</div></section></div>;
}
function Composer({busy,act,onDone}) {
  const [samples,setSamples]=useState([]);const [sample,setSample]=useState(null);
  const [loadError,setLoadError]=useState('');
  useEffect(()=>{api('/demo/samples').then(s=>{setSamples(s);setSample(s[0]);}).catch(e=>setLoadError(e.message));},[]);
  const [custom,setCustom]=useState(false);
  const submit=()=>act(async()=>{await api('/demo/ingest',{method:'POST',body:{...sample,external_mail_id:crypto.randomUUID(),received_at:new Date().toISOString()}});onDone();},'메일이 도착했습니다. 분석을 시작합니다.');
  return <>{loadError&&<div role="alert" className="error">{loadError}</div>}<p className="subtle">시나리오를 골라 메일 수신부터 답장까지 체험해 보세요.</p><div className="sample-grid">{samples.map(s=><button className={sample?.external_mail_id===s.external_mail_id?'selected':''} key={s.external_mail_id} onClick={()=>{setSample({...s});setCustom(false);}}><Mail size={16}/>{s.subject}</button>)}</div>{sample&&<div className="form"><label>발신자<input value={sample.sender.email} onChange={e=>setSample({...sample,sender:{...sample.sender,email:e.target.value}})}/></label><label>제목<input value={sample.subject} onChange={e=>{setCustom(true);setSample({...sample,subject:e.target.value});}}/></label><label>본문<textarea rows={5} value={sample.body} onChange={e=>{setCustom(true);setSample({...sample,body:e.target.value});}}/></label><p className="hint">{custom?'목업은 줄마다 업무를 만들고 키워드로 분류합니다. 실제 AI 분석은 Agent 연결 후 가능합니다.':'한 메일에 여러 업무가 있으면 각각 카드로 생성됩니다.'}</p><button className="primary" disabled={busy} onClick={submit}><ArrowDownLeft size={16}/> 메일 수신 테스트</button></div>}</>;
}
function TaskDetail({task,data,act,busy,onTransfer,onWorkflow,onMail}) {
  const [content,setContent]=useState(task.content),[priority,setPriority]=useState(task.priority),[reason,setReason]=useState('');
  const previousTask = useRef(task);
  useEffect(()=>{
    const previous=previousTask.current;
    setContent(value=>value===previous.content?task.content:value);
    setPriority(value=>value===previous.priority?task.priority:value);
    previousTask.current=task;
  },[task.content,task.priority]);
  const wf=data.workflows.find(w=>w.mail_id===task.mail_id&&w.status!=='cancelled');
  const locked=taskLocked(task,data.workflows);
  return <div className="form"><div className="detail-badges"><Priority value={task.priority}/><Badge>{labels[task.status]}</Badge>{task.priority_result.quick_win&&<Badge tone="green">빠른 처리</Badge>}</div><label>업무 내용<textarea rows={2} value={content} onChange={e=>setContent(e.target.value)}/></label><div className="field-row"><label>우선순위<select value={priority} onChange={e=>setPriority(e.target.value)}>{['P0','P1','P2','P3'].map(p=><option key={p}>{p}</option>)}</select></label><label>처리 상태<select data-state={task.status} disabled={busy||locked} value={task.status} onChange={e=>task.archived_board_id ? onTransfer(e.target.value) : act(()=>api(`/tasks/${task.id}`,{method:'PATCH',body:{expected_version:task.version,status:e.target.value}}),'상태를 변경했습니다.')}>{['todo','in_progress','waiting','done','cancelled'].map(s=><option key={s} value={s}>{labels[s]}</option>)}</select></label></div>{priority!==task.priority&&<label>우선순위 변경 사유<input value={reason} onChange={e=>setReason(e.target.value)} placeholder="변경하는 이유를 알려주세요"/></label>}<button className="secondary" disabled={busy||locked||(content===task.content&&priority===task.priority)} onClick={()=>act(()=>api(`/tasks/${task.id}`,{method:'PATCH',body:{expected_version:task.version,content,...(priority!==task.priority?{priority,override_reason:reason}:{})}}),'업무를 저장했습니다.')}>업무 수정 저장</button><details className="reason-box"><summary>분석 근거</summary><p>{task.priority_result.human_readable_reason}</p>{task.extraction.evidence.map((e,i)=><blockquote key={i}>“{e.quote}”</blockquote>)}<small>분석 당시 중요도: {task.extraction.importance} · 마감: {fmt(task.due_at)}</small></details>{onMail&&<button className="secondary" onClick={()=>onMail(task.mail_id)}><Mail size={16}/> 원본 메일 보기</button>}{wf&&onWorkflow&&<button className="primary" onClick={()=>onWorkflow(wf.id)}><MessageSquareText size={16}/> {labels[wf.status] || '답장 흐름 보기'}<ArrowRight size={16}/></button>}</div>;
}
function MailDetail({id,act,busy}) {
  const [mail,setMail]=useState(null),[loadError,setLoadError]=useState('');
  useEffect(()=>{let active=true;setMail(null);setLoadError('');api('/mails/'+id).then(value=>{if(active)setMail(value);}).catch(e=>{if(active)setLoadError(e.message);});return()=>{active=false;};},[id]);
  if(loadError)return <div className='error' role='alert'>{loadError}</div>;
  if(!mail)return <p>메일을 불러오는 중…</p>;
  return <div className="form"><Badge>{labels[mail.analysis_status]}</Badge><h2>{mail.subject}</h2><p className="subtle">{mail.sender.name} &lt;{mail.sender.email}&gt;<br/>{fmt(mail.received_at)}</p><pre className="mail-body">{mail.body}</pre><button className="secondary" disabled={busy||['queued','running'].includes(mail.analysis_status)} onClick={()=>act(async()=>{await api(`/mails/${id}/analyses`,{method:'POST',body:{},headers:key()});setMail(await api('/mails/'+id));},'재분석을 요청했습니다. 기존 업무는 유지됩니다.')}><RefreshCw size={16}/> 재분석</button><p className="hint">재분석은 비교용 결과로 저장하며 기존 업무와 답장을 덮어쓰지 않습니다.</p>{mail.analyses.map(r=><details key={r.id}><summary>{labels[r.status]||r.status} · {fmt(r.created_at)}</summary>{r.error&&<p>{r.error}</p>}{r.result?.requests.map(i=><div className="analysis-item" key={i.item_index}><Priority value={i.priority_result.priority}/>{i.extraction.content}</div>)}</details>)}</div>;
}
function Workflow({workflow:w,data,act,busy,assistant=false}) {
  const d=w.current_draft;
  const [review,setReview]=useState(false);
  const [revise,setRevise]=useState(false);
  const editKey = assistant && w.status==='draft_ready' && d ? 'orbit-draft:'+d.id+':'+d.version : null;
  const [savedEdit] = useState(()=>{
    try { return editKey ? JSON.parse(sessionStorage.getItem(editKey)) : null; }
    catch { return null; }
  });
  const [body,setBody]=useState(savedEdit?.body??(d?.body||'')),[subject,setSubject]=useState(savedEdit?.subject??(d?.subject||'')),[to,setTo]=useState(savedEdit?.to??(d?.to.join(', ')||''));
  const [confirm,setConfirm]=useState(false);
  const [actions,setActions]=useState(Object.fromEntries((d?.covered_task_ids||[]).map(id=>[id,w.items.find(i=>i.task_id===id)?.reply_mode==='reply_then_wait'?'waiting':'done'])));
  const dirty=d&&(body!==d.body||subject!==d.subject||to!==d.to.join(', '));
  useEffect(()=>{
    if (!editKey) return;
    try {
      if (dirty) sessionStorage.setItem(editKey,JSON.stringify({to,subject,body}));
      else sessionStorage.removeItem(editKey);
    } catch { /* Storage may be disabled. */ }
  },[editKey,dirty,to,subject,body]);
  const locked=['queued_send','sending','sent','send_unknown'].includes(w.status);
  const approval = d && !locked && <><label className="checkbox approval"><input type="checkbox" disabled={dirty} checked={confirm} onChange={e=>setConfirm(e.target.checked)}/> 수신자·내용·업무 상태를 확인했고 이 버전의 발송을 승인합니다.</label><button className="primary" disabled={busy||dirty||!confirm} onClick={()=>act(()=>api(`/reply-drafts/${d.id}/approve-and-send`,{method:'POST',headers:key(),body:{expected_draft_version:d.version,expected_workflow_version:w.version,task_versions:d.task_versions,completion_actions:Object.entries(actions).map(([task_id,after_send])=>({task_id,after_send}))}}),'승인한 답장의 발송을 요청했습니다.')}><Send size={16}/> 승인하고 목업 발송</button></>;
  return <div className="form"><Badge tone="green">{labels[w.status]||w.status}</Badge>{!assistant&&<h2>{w.subject}</h2>}{w.error&&<div className="error">{w.error}</div>}
    {(w.status==='waiting_user'||revise) && <AnswerForm w={w} busy={busy} act={act}/>}
    {assistant && w.status!=='waiting_user' && !revise && w.questions.length>0 &&
      <div className="reply-summary"><strong>질문과 답변</strong>{w.questions.map(q=>
        <div key={q.question_id}><small>{q.prompt}</small><p>{w.answers[q.question_id]?.value||'미입력'}</p></div>)}
        {w.status==='draft_ready' && <button className="quiet" disabled={busy||dirty} onClick={()=>{setConfirm(false);setRevise(true);}}>답변 수정</button>}
      </div>}
    {revise && <button className="quiet" disabled={busy} onClick={()=>{
      try { sessionStorage.removeItem('orbit-reply:'+w.id+':'+w.version); } catch {}
      setRevise(false);
    }}>수정 취소</button>}
    {assistant && <h3>답장 초안</h3>}
    {assistant && w.status==='waiting_user' && <p className="reply-placeholder">필수 정보 입력 대기 중 · 자동으로 발송되지 않습니다.</p>}
    {['planning','generating'].includes(w.status)&&<div className="loading"><LoaderCircle className="spin"/> 내용을 정리하고 있어요. 잠시만 기다려 주세요.</div>}
    {w.status==='merge_review'&&<><p className="merge-warning">업무가 병합되어 이전 초안을 바로 발송할 수 없습니다. 원래 수신자와 질문을 확인하고 다시 준비하세요.</p>{d&&<details><summary>병합 전 초안 보기</summary><p>받는 사람: {d.to.join(', ')}</p><pre className="mail-body">{d.body}</pre></details>}<button className="primary" disabled={busy} onClick={()=>act(()=>api(`/reply-workflows/${w.id}/generate`,{method:'POST',body:{expected_version:w.version}}),'병합 후 답장 준비를 다시 시작했습니다.')}>검토 후 답장 다시 준비</button></>}
    {w.status==='generation_failed'&&<button className="primary" disabled={busy} onClick={()=>act(()=>api(`/reply-workflows/${w.id}/generate`,{method:'POST',body:{expected_version:w.version}}))}><RefreshCw size={16}/> 다시 생성</button>}
    {!revise&&d&&['draft_ready',...['queued_send','sending','sent','send_unknown']].includes(w.status)&&<><label>받는 사람<input disabled={locked} value={to} onChange={e=>{setTo(e.target.value);setConfirm(false);}}/></label><label>제목<input disabled={locked} value={subject} onChange={e=>{setSubject(e.target.value);setConfirm(false);}}/></label><label>답장 내용<textarea className="draft-body" rows={11} disabled={locked} value={body} onChange={e=>{setBody(e.target.value);setConfirm(false);}}/></label><div className="completion-box"><strong>{d.covered_task_ids.length?"발송 후 업무 상태":"발송 후 변경되는 업무가 없습니다."}</strong>{d.covered_task_ids.map(id=><label className="completion-row" key={id}><span>{data.tasks.find(t=>t.id===id)?.content}</span><select disabled={locked} value={locked?w.delivery?.snapshot.completion_actions[id]||actions[id]:actions[id]} onChange={e=>{setActions({...actions,[id]:e.target.value});setConfirm(false);}}><option value="done">완료</option><option value="waiting">회신 대기</option><option value="unchanged">변경 없음</option></select></label>)}</div>{!locked&&<><button className="secondary" disabled={busy||!dirty} onClick={()=>act(()=>api(`/reply-drafts/${d.id}`,{method:'PATCH',body:{expected_version:d.version,to:to.split(',').map(x=>x.trim()).filter(Boolean),subject,body}}),'초안 수정을 저장했습니다.')}><Check size={16}/> 수정 내용 저장</button>{dirty&&<p className="hint">수정 내용을 저장한 뒤 승인할 수 있습니다.</p>}{assistant && <button className="secondary" disabled={busy||dirty}
        onClick={()=>window.confirm("현재 초안을 새 초안으로 교체할까요?") && act(()=>api('/reply-workflows/'+w.id+'/generate',{method:'POST',body:{expected_version:w.version}}),'초안을 다시 생성합니다.')}>다시 생성</button>}
      {assistant ? <>
        <button className="primary" disabled={busy||dirty} onClick={()=>setReview(true)}>검토 및 발송</button>
        {review && <Modal title="발송 전 최종 확인" onClose={()=>{setReview(false);setConfirm(false);}}>
          <h3>{subject}</h3><p>받는 사람 · {to}</p>
          {!!d.cc?.length && <p>참조 · {d.cc.join(', ')}</p>}
          <pre className="mail-body">{body}</pre>
          {Object.entries(actions).map(([id,value])=><p key={id}>{data.tasks.find(t=>t.id===id)?.content} → {labels[value]||'변경 없음'}</p>)}
          <p>로컬 목업 발신함에만 저장됩니다.</p>
          {approval}
        </Modal>}
      </> : approval}</>}{w.status==='sent'&&<div className="success"><CheckCheck size={20}/> 승인한 답장이 로컬 목업 발신함에 저장되었습니다.<small>외부 수신자에게는 전송되지 않았습니다.</small></div>}{w.status==='send_unknown'&&<div className="error">발송 여부를 확인하지 못했습니다. 중복 전송을 막기 위해 자동 재시도하지 않습니다.</div>}</>}
    {!locked&&w.status!=='cancelled'&&<button className="quiet" disabled={busy} onClick={()=>act(()=>api(`/reply-workflows/${w.id}/cancel`,{method:'POST',body:{expected_version:w.version}}),'답장 준비를 취소했습니다.')}>답장 준비 취소</button>}
    {w.status==='cancelled'&&<p className="subtle">직접 처리해야 하는 업무이거나 답장 준비가 취소되었습니다. 업무 보드에서 상태를 관리할 수 있습니다.</p>}
  </div>;
}

function Mailbox({data,folder,changeFolder,select}) {
  const [search,setSearch] = useState('');
  const inbox = folder==='inbox';
  const rows = (inbox ? data.mails : data.deliveries).filter(item=>{
    const fields = inbox ? [item.subject,item.sender.name,item.sender.email] :
      [item.snapshot.subject,...item.snapshot.to,item.snapshot.body];
    return fields.join(' ').toLocaleLowerCase().includes(search.trim().toLocaleLowerCase());
  });
  return <>
    <div className="toolbar">
      <div className="tabs">{[['inbox','받은 메일',data.mails.length],['sent','보낸 메일',data.deliveries.length]].map(([id,title,count])=>
        <button key={id} aria-pressed={folder===id} className={folder===id?'selected':''}
          onClick={()=>{changeFolder(id);setSearch('');}}>{title} · {count}</button>)}</div>
      <label className="search"><Search size={16}/><input type="search" aria-label="메일 검색"
        placeholder={inbox?'제목, 보낸 사람 검색':'제목, 받는 사람, 본문 검색'} value={search} onChange={e=>setSearch(e.target.value)}/></label>
    </div>
    <div className="list-panel">
      {rows.map(item=>{
        const status = inbox ? item.analysis_status : item.status;
        return <button className="mail-row" key={item.id} onClick={()=>select(inbox ?
          {kind:'mail',id:item.id} : {...item,kind:'delivery'})}>
          <span className="mail-icon">{inbox?<Mail size={21}/>:<Send size={21}/>}</span>
          <div><strong>{(inbox?item.subject:item.snapshot.subject)||'(제목 없음)'}</strong>
            <p>{inbox ? item.sender.name+' · '+item.sender.email : '받는 사람 · '+item.snapshot.to.join(', ')}</p></div>
          <Badge tone={status==='failed'?'red':inbox?'':status==='sent'?'green':'amber'}>{labels[status]||status}</Badge>
          <time>{fmt(inbox?item.received_at:item.created_at)}</time><ChevronRight size={18}/>
        </button>;
      })}
    </div>
    {!rows.length && <Empty title={search?'검색 결과가 없습니다':inbox?'받은 메일이 없습니다':'보낸 메일이 없습니다'}
      description={search?'다른 검색어를 입력해 보세요.':inbox?'테스트 메일을 추가해 보세요.':'승인한 답장의 발송 내역이 여기에 표시됩니다.'}/>}
  </>;
}
