import SearchField from './SearchField';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { BoardHeader, BoardForm, Backlog, period } from "./Boards";
import { Archive, ArrowDownLeft, ArrowRight, Bell, Check, CheckCheck, ChevronRight, CircleHelp, Clock3, Inbox, Layers3, LoaderCircle, Mail, MessageSquareText, Plus, RefreshCw, Send, ShieldCheck, Sparkles, X } from 'lucide-react';
import { api, key } from './api';
import './style.css';
import {CardDetail,CardForm,Comments} from './CardDetail';
import './onavi.css';
import {ReplyTasks,CompletionPrompt} from './ReplyTasks';
import {ReplyAssistant,AnswerForm,isActiveReply} from './ReplyAssistant';
import TaskLinks from './TaskLinks';
import {BoardFilters,prepareTasks,filterBoard,detailCount} from './BoardFilters';
import TaskOrder,{orderedTasks} from './TaskOrder';
import TaskBoard,{laneFor} from './TaskBoard';
import {TagFilter, matchesTags, AddLabel} from './TagPicker';
import Notifications,{CountBadge,eventNames,markRead} from './Notifications';
import { TaskSort, sortTasks } from './TaskSort';
import { TaskStatusSummary, TaskActivity, taskStatuses } from './TaskProgress';

const labels = { todo:'할 일', in_progress:'진행 중', waiting:'회신 대기', done:'완료', cancelled:'제외', queued:'분석 대기', running:'분석 중', succeeded:'분석 완료', failed:'분석 실패', planning:'답장 준비 중', waiting_user:'답변 필요', generating:'초안 생성 중', merge_review:'병합 후 재검토', draft_ready:'승인 대기', queued_send:'발송 대기', sending:'발송 중', sent:'발송 완료', generation_failed:'생성 실패', send_unknown:'발송 확인 필요' };
const fmt = (date) => date ? new Date(date).toLocaleString('ko-KR', { month:'short', day:'numeric', hour:'2-digit', minute:'2-digit' }) : '마감 없음';
const Badge = ({children, tone = ''}) => <span className={`badge ${tone}`}>{children}</span>;
const Priority = ({value}) => <span className={`priority ${value}`}>{value}</span>;
const Empty = ({title, description, icon: Icon = Inbox}) => <div className="empty"><Icon size={36}/><h3>{title}</h3><p>{description}</p></div>;

function taskLocked(task, workflows) {
  return workflows.some(w=>w.items?.some(i=>i.task_id===task.id)&&['queued_send','sending','send_unknown'].includes(w.status));
}

export default function App() {
  const [newCard,setNewCard]=useState(null);
  const [boardDraft,setBoardDraft]=useState(null);
  const commentsHeading = useRef(null);
  const [boardTaskId, setBoardTaskId] = useState(null);
  const [folder,setFolder] = useState('inbox');
  const [page, setPage] = useState('tasks');
  const [projectFilter,setProjectFilter]=useState('');
  const [tagFilters,setTagFilters]=useState([]);
  const [tagMatch,setTagMatch]=useState('all');
  const [sortOrder, setSortOrder] = useState('priority');
  useEffect(()=>{if(window.location.hash.startsWith('#/tasks/'))window.history.replaceState({},'',window.location.pathname+window.location.search);},[]);
  const [data, setData] = useState({ boards:[], tasks:[], mails:[], workflows:[], deliveries:[], notifications:[], unreadMail:{}, classification:{labels:[],assignments:[],suggestions:[]}, unread:0 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [toast, setToast] = useState('');
  const [query, setQuery] = useState('');
  const [filters,setFilters]=useState([]);
  const [filtersOpen,setFiltersOpen] = useState(false);
  function resetFilters(status) {
    setFilters(status==='open' ? ['todo','in_progress','waiting'] :
      taskStatuses[status] || status==='quick' || status==='urgent' ? [status] : []);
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
      setData({comments:tasks.comments||[],boards:tasks.boards||[],tasks:tasks.items,mails:mails.items,workflows:workflows.items,deliveries:deliveries.items,notifications:notifications.items,unread:notifications.unread_count,unreadMail:notifications.unread_mail??Object.fromEntries(notifications.items.filter(n=>!n.read_at && n.type==="mail.received").map(n=>[n.mail_id,n.id])),classification});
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
  useEffect(() => { if (toast) { const id = setTimeout(() => setToast(''), toast.restore?7000:4000); return () => clearTimeout(id); } }, [toast]);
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
  const allTasks = data.tasks.filter(t=>!t.merged_into).map(t=>({...t,comments:(data.comments||[]).filter(c=>c.task_id===t.id),labels:data.classification.assignments.filter(a=>a.task_id===t.id).map(a=>data.classification.labels.find(l=>l.id===a.label_id)).filter(Boolean),suggestionCount:data.classification.suggestions.filter(s=>s.task_id===t.id).length}));
  const canonicalTasks = allTasks.filter(t=>!t.archived_board_id);
  const archived = allTasks.filter(t=>t.archived_board_id);
  const [transfer,setTransfer] = useState(null);
  const currentBoard = data.boards.find(b=>!b.closed_at);
  function openBoardForm(editing) {
    setError('');
    setBoardDraft({editing,board:currentBoard});
  }
  function closeBoardForm() {
    if(!busy)setBoardDraft(null);
  }
  async function saveBoard(fields) {
    const {editing,board}=boardDraft;
    const saved=editing
      ? await act(()=>api('/boards/'+board.id,{method:'PATCH',body:fields}),'보드 정보를 저장했습니다.')
      : await act(()=>api('/boards',{method:'POST',body:{...fields,current_id:board.id}}),'새 보드로 전환했습니다.');
    if(saved){
      if(!editing)resetFilters();
      setBoardDraft(null);
    }
  }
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
  const term=query.trim().toLowerCase();
  const [arranging,arrange]=useState(null);
  const ordered=orderedTasks(canonicalTasks);
  async function placeTask(task,priority,anchor_id,side='after',undo=false) {
    if(busy)return;
    const peers=ordered.filter(t=>laneFor(t)===laneFor(task) && t.priority===task.priority);
    const original=peers.findIndex(t=>t.id===task.id);
    if(original<0)return;
    const next=peers[original+1];
    const previous=peers[original-1];
    const body={expected_version:task.version,expected_position:task.board_position??null,priority,anchor_id,side};
    let saved;
    if(await act(async()=>{saved=await api('/tasks/'+task.id+'/position',{method:'PUT',body});})){
      setSortOrder('priority');
      arrange(null);
      if(undo)setToast('이전 순서로 되돌렸습니다.');
      else setToast({
        message:priority+' · '+saved.board_position+'번째로 이동했습니다.',
        restore:[saved,task.priority,next?.id||previous?.id,next?'before':'after',true],
      });
    }
  }
  const candidates=prepareTasks(ordered,data).filter(t=>
    t.searchText.includes(term) &&
    (!projectFilter || t.labels.some(l=>l.id===projectFilter)) &&
    matchesTags(t.labels,tagFilters,tagMatch));
  const {items,counts}=filterBoard(candidates,filters);
  const visibleTasks=sortOrder==='priority'?items:sortTasks(items,data.mails,sortOrder);
  const extraCount=detailCount(filters);
  const activeTask = canonicalTasks.find(t=>t.id===boardTaskId);
  function openComments(id) {
    openCard(id);
    requestAnimationFrame(()=>commentsHeading.current?.focus());
  }
  async function openCard(id) {
    setBoardTaskId(id);
    const reminder=data.notifications.some(n=>!n.read_at && n.payload.task_id===id);
    if (!id || (!reminder && canonicalTasks.find(t=>t.id===id)?.viewed_at!==null)) return;
    try {
      const {viewed_at} = await api(`/tasks/${id}/viewed`,{method:'PUT'});
      setData(prev=>({...prev,tasks:prev.tasks.map(t=>t.id===id?{...t,viewed_at}:t)}));
      if(data.unread)await refresh();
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
    const active=replies.find(w=>w.mail_id===id);
    if(active) return showAssistant(active.id);
    let reply;
    if (await act(async()=>{reply=await api('/mails/'+id+'/reply',{method:'POST'});})) {
      showAssistant(reply.id);
    }
  }
  const newCounts={tasks:openTasks.filter(t=>t.viewed_at===null).length,mails:Object.keys(data.unreadMail).length};
  function selectMail(item){
    setSelected(item);
    const notification=item.kind==='mail' && data.unreadMail[item.id];
    if(notification)act(()=>markRead(notification));
  }
  async function openNotice(n,task){
    if(!n.read_at && !await act(()=>markRead(n.id)))return;
    setNotificationsOpen(false);
    const workflowId=n.payload.workflow_id;
    if(task){
      setPage('tasks');
      resetFilters();
      await openCard(task.id);
    }else if(replies.some(w=>w.id===workflowId))showAssistant(workflowId);
    else if(workflowId && data.workflows.some(w=>w.id===workflowId))setSelected({kind:'workflow',id:workflowId});
    else if(n.mail_id && n.type==='mail.received')setSelected({kind:'mail',id:n.mail_id});
    else if(n.mail_id)selectMail({kind:'mail',id:n.mail_id});
  }
  const nav = [ ['tasks','업무 보드',Layers3,openTasks.length], ['backlog','백로그',Archive,archived.length], ['mails','메일함',Inbox,data.mails.length], ['assistant','업무 어시스턴트',Sparkles,replies.length] ];
  const titles = {
    mails:['메일함','받은 메일과 보낸 답장을 확인하세요.'],
    assistant:['업무 어시스턴트','원본 메일을 보면서 답변을 작성하고 초안을 검토하세요.'],
    backlog:['백로그','이전 보드에서 완료한 업무를 찾아보세요.'],
  };
  const workflow = selected?.kind === 'workflow' ? data.workflows.find(w => w.id === selected.id) : null;
  const [deferred,setDeferred] = useState([]);
  const pending = data.deliveries.find(d=>d.status==='sent' && d.completion_pending && !deferred.includes(d.id));
  function deferCompletion() {
    if (!busy) setDeferred(ids=>[...ids,pending.id]);
  }
  const renderTaskPanel = (detailTask,onClose=()=>setBoardTaskId(null)) => {
    return <div key={detailTask.id} className="task-detail-sections">
      <CardDetail task={detailTask} data={data} busy={busy} act={act} locked={taskLocked(detailTask,data.workflows)}
        onClose={onClose}
        onTransfer={status=>{setError('');setTransfer({task:detailTask,status,target:currentBoard,
          source:data.boards.find(b=>b.id===detailTask.archived_board_id)});}}/>
      <TaskLinks task={detailTask} data={data} labels={labels} busy={busy}
        select={selectMail} showAssistant={showAssistant} startReply={startReply}/>
      <Comments headingRef={commentsHeading} task={detailTask} act={act} busy={busy}/>
      <details className="workspace-section"><summary>진행 메모 · 변경 기록</summary><TaskActivity task={detailTask} sourceTasks={data.tasks} act={act} busy={busy}/></details>
    </div>;
  };
  return <div className="app-shell">
    <aside className="sidebar">
      <a className="brand" href="#" onClick={e => {e.preventDefault();setPage('tasks');}}><span className="brand-icon"><Layers3 size={23}/></span>O'Navi</a>
      <div className="workspace"><span className="avatar">W</span><div><strong>My workspace</strong><small>개인 업무 공간</small></div><Badge>MVP</Badge></div>
      <div className="nav-label">WORKSPACE</div>
      <nav>{nav.map(([id,label,Icon,count]) => <button key={id} className={page === id ? 'active' : ''} onClick={() => {setPage(id);setQuery('');}}><Icon size={19}/><span>{label}</span>{newCounts[id]?<CountBadge count={newCounts[id]} label={id==='tasks'?'미확인 업무':'새 메일'}/>:<b>{count}</b>}</button>)}</nav>
      <TaskStatusSummary tasks={canonicalTasks} answers={waiting.length}
        onAnswers={()=>showAssistant(waiting[0]?.id)}
        onFilter={status=>{
          setPage('tasks');
          resetFilters(status);
          setFiltersOpen(status!=='urgent');
        }}/>
      <div className="profile"><span className="avatar dark">나</span><div><strong>나의 워크스페이스</strong><small><i/> 로컬 모드</small></div></div>
    </aside>
    <main>
      <header className="topbar"><div className="breadcrumb">Workspace <ChevronRight size={14}/> <strong>{nav.find(n => n[0] === page)?.[1]}</strong></div><div className="top-actions"><span className="mode-label"><i/> Mock Agent 연결</span><button className="icon-button notification-button" aria-label="알림 열기" aria-describedby="notice-total" onClick={() => setNotificationsOpen(!notificationsOpen)}><Bell size={20}/><CountBadge count={data.unread} label="읽지 않은 알림"/><span id="notice-total" className="notice-sr" aria-live="polite">읽지 않은 알림 {data.unread}건</span></button>{page==='tasks' && currentBoard && <button className="primary" onClick={()=>openBoardForm(false)}><Plus size={16}/>새 보드 생성</button>}</div></header>
      <div className={page==='tasks'?'content workspace-content board-content':'content navi-page'}>
        {page!=='tasks' && <div className="page-heading">
          <div><h1>{titles[page][0]}</h1><p>{titles[page][1]}</p></div>
          {page!=='backlog' && <button className="primary" onClick={()=>setComposer(true)}><Plus size={17}/> 테스트 메일 추가</button>}
        </div>}
        {error && <div className="error app-error" role="alert">{error}<button onClick={() => setError('')} aria-label="오류 닫기"><X size={16}/></button></div>}
        {page === 'tasks' && <div className={'board-layout'+(activeTask?' split':'')}><div className="board-main">
          {currentBoard && <BoardHeader board={currentBoard} edit={()=>openBoardForm(true)} add={()=>setNewCard("todo")}/>}
          <div className="kanban-tools">
            <strong>{visibleTasks.length}건</strong>
            <SearchField label="검색" placeholder="업무·태그·메일·발신자" value={query} onChange={setQuery}/>
            <button className="filter-pill" aria-expanded={filtersOpen} onClick={()=>setFiltersOpen(!filtersOpen)}>
              필터{extraCount>0 ? ` · ${extraCount}` : ''} {filtersOpen?'▴':'▾'}
            </button>
            <TaskSort value={sortOrder} onChange={setSortOrder}/>
            {!!(filters.length||projectFilter||query||tagFilters.length) &&
              <button className="quiet" onClick={()=>resetFilters()}>필터 초기화</button>}
            <button className="quiet" onClick={refresh} aria-label="새로고침"><RefreshCw size={16}/></button>
          </div>
          <BoardFilters expanded={filtersOpen} values={filters} change={setFilters} counts={counts}/>
          <div className="navi-tags">
            <div className="project-toggles"><strong>프로젝트</strong>
              <AddLabel kind="project" labels={data.classification.labels} act={act} busy={busy}/>
              <button aria-pressed={!projectFilter} onClick={()=>setProjectFilter('')}>전체</button>
              {data.classification.labels.filter(l=>l.kind==='project').map(l=>
                <button key={l.id} aria-pressed={projectFilter===l.id} onClick={()=>setProjectFilter(projectFilter===l.id?'':l.id)}>#{l.name}</button>)}
            </div>
          <div className="classification-filters">
            <TagFilter act={act} busy={busy} labels={data.classification.labels.filter(l=>l.kind==='tag')}
              selected={tagFilters} onChange={setTagFilters} mode={tagMatch} onModeChange={setTagMatch}/>
          </div>
          </div>
          {!loading && !visibleTasks.length && <p className="hint" role="status">
            {filters.includes('unread') ? '현재 조건에 맞는 미확인 업무가 없습니다.' : '조건에 맞는 업무가 없습니다.'}
          </p>}
          {loading ? <p>업무를 불러오는 중…</p> : <TaskBoard tasks={visibleTasks}
            canMove={task => !busy && !taskLocked(task, data.workflows)}
            ordered={sortOrder==='priority'} onPriority={placeTask}
            onArrange={task=>{setError('');arrange(task);}}
            onMove={(task,status) => act(() => api(`/tasks/${task.id}`, {
              method:'PATCH', body:{expected_version:task.version,status}
            }), '상태를 변경했습니다.')} active={activeTask} onOpen={openCard} onComments={openComments} onMail={id=>selectMail({kind:'mail',id})} add={setNewCard}/>}
          </div>
          {activeTask && <aside className="board-detail compact-board" aria-label="업무 상세 패널">{renderTaskPanel(activeTask)}</aside>}
        </div>}
        {page==='backlog' && <Backlog boards={data.boards.filter(b=>b.closed_at)} tasks={archived} renderDetail={renderTaskPanel}/>}
        {page==='mails' && <Mailbox data={data} folder={folder} changeFolder={setFolder} select={selectMail}/>}
        {page==='assistant' && <ReplyAssistant data={data} replies={replies} selectedId={replyId}
          select={setReplyId} openInbox={()=>{setFolder('inbox');setPage('mails');}}
          renderEditor={w=><Workflow key={w.id+':'+w.version+':'+(w.current_draft?.id||'')}
            workflow={w} data={data} act={act} busy={busy} assistant/>}/>}
        <footer className="page-footer"><ShieldCheck size={14}/> {page==='mails'||page==='assistant'?'승인한 답장은 로컬 발신함에만 저장되며 외부로 발송되지 않습니다.':'Agent는 제안하고, 최종 결정은 사용자가 합니다.'}<span>O'Navi · Local MVP</span></footer>
      </div>
    </main>
    {toast && <div className="toast" role="status"><Check size={18}/>{toast.message||toast}
      {toast.restore && <button disabled={busy} onClick={()=>placeTask(...toast.restore)}>되돌리기</button>}
    </div>}
    {boardDraft && <Modal title={boardDraft.editing?'보드 수정':'새 보드 생성'} onClose={closeBoardForm} className="board-modal">
      <BoardForm {...boardDraft} current={currentBoard} tasks={canonicalTasks} busy={busy}
        error={error} save={saveBoard} cancel={closeBoardForm}/>
    </Modal>}
    {arranging && <Modal title="우선순위와 순서 조정" className="order-modal" onClose={()=>{if(!busy)arrange(null);}}>
      <TaskOrder task={arranging} tasks={ordered} save={placeTask} cancel={()=>arrange(null)} busy={busy}/>
      {error && <p role="alert">{error}</p>}
    </Modal>}
    {pending && !arranging && !boardDraft && !composer && !transfer && !notificationsOpen && (!selected || workflow?.status==='sent') &&
      <Modal key={pending.id} title="연결된 업무를 완료할까요?" onClose={deferCompletion}>
        <CompletionPrompt delivery={pending} tasks={data.tasks} act={act} busy={busy} later={deferCompletion} error={error}/>
      </Modal>}
    {selected?.kind==='delivery' && <Modal title="보낸 메일" onClose={()=>setSelected(null)}>
      <h2>{selected.snapshot.subject}</h2>
      <p>받는 사람 · {selected.snapshot.to.join(', ')}</p>
      {!!selected.snapshot.cc?.length && <p>참조 · {selected.snapshot.cc.join(', ')}</p>}
      <p>{labels[selected.status]||selected.status} · {fmt(selected.created_at)}</p>
      <pre className="mail-body">{selected.snapshot.body}</pre>
      {selected.completion_pending && <button className="primary" onClick={()=>{
        setDeferred(ids=>ids.filter(id=>id!==selected.id));setSelected(null);
      }}>업무 완료 여부 확인</button>}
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
    {newCard && <Modal className="task-modal" title="업무 추가" onClose={()=>setNewCard(null)}>
      {error && <p role="alert">{error}</p>}
      <CardForm labels={data.classification.labels} task={{status:newCard}} busy={busy} cancel={()=>setNewCard(null)} save={async body=>{
        let created;
        if(await act(async()=>{created=await api('/tasks',{method:'POST',body});},'업무를 등록했습니다.')){
          resetFilters();setNewCard(null);setBoardTaskId(created.id);
        }
      }}/>
    </Modal>}
    {composer && <Modal title="테스트 메일 추가" onClose={() => setComposer(false)}><Composer busy={busy} act={act} onDone={() => setComposer(false)}/></Modal>}
    {selected?.kind === 'mail' && <Modal title="메일 원문과 분석 이력" onClose={() => setSelected(null)}>
      {error && <p role="alert">{error}</p>}
      <MailDetail onReply={()=>startReply(selected.id)} id={selected.id} act={act} busy={busy}/></Modal>}
    {workflow && !(pending && workflow.status==='sent') && <Modal title="질문과 답장" onClose={() => setSelected(null)}><Workflow key={workflow.id + ':' + workflow.version + ':' + (workflow.current_draft?.id || '')} workflow={workflow} data={data} act={act} busy={busy}/></Modal>}
    {notificationsOpen && <Modal className="notice-modal" title={`알림 · 읽지 않음 ${data.unread}`} onClose={()=>setNotificationsOpen(false)}>
      {error && <p role="alert">{error}</p>}
      <Notifications data={data} busy={busy} act={act} open={openNotice}/>
    </Modal>}
  </div>;
}

function Modal({title,onClose,children,className=''}) {
  const dialog = useRef(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    const previous = document.activeElement;
    const node = dialog.current;
    const selector = 'button:not(:disabled),input:not(:disabled),textarea:not(:disabled),select:not(:disabled),a[href]';
    (node.querySelector('[data-initial-focus]') || node.querySelector(selector))?.focus();
    const onKey = e => {
      if(e.key === 'Escape' && !e.isComposing) closeRef.current();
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
  return <div className="overlay" onClick={onClose}><section ref={dialog} className={'modal '+className} role="dialog" aria-modal="true" aria-label={title} onClick={e=>e.stopPropagation()}><header><h2>{title}</h2><button className="icon-button" onClick={onClose} aria-label="닫기"><X/></button></header><div className="modal-body">{children}</div></section></div>;
}
function Composer({busy,act,onDone}) {
  const [samples,setSamples]=useState([]);const [sample,setSample]=useState(null);
  const [loadError,setLoadError]=useState('');
  useEffect(()=>{api('/demo/samples').then(s=>{setSamples(s);setSample(s[0]);}).catch(e=>setLoadError(e.message));},[]);
  const [custom,setCustom]=useState(false);
  const submit=()=>act(async()=>{await api('/demo/ingest',{method:'POST',body:{...sample,external_mail_id:crypto.randomUUID(),received_at:new Date().toISOString()}});onDone();},'메일이 도착했습니다. 분석을 시작합니다.');
  return <>{loadError&&<div role="alert" className="error">{loadError}</div>}<p className="subtle">시나리오를 골라 메일 수신부터 답장까지 체험해 보세요.</p><div className="sample-grid">{samples.map(s=><button className={sample?.external_mail_id===s.external_mail_id?'selected':''} key={s.external_mail_id} onClick={()=>{setSample({...s});setCustom(false);}}><Mail size={16}/>{s.subject}</button>)}</div>{sample&&<div className="form"><label>발신자<input value={sample.sender.email} onChange={e=>setSample({...sample,sender:{...sample.sender,email:e.target.value}})}/></label><label>제목<input value={sample.subject} onChange={e=>{setCustom(true);setSample({...sample,subject:e.target.value});}}/></label><label>본문<textarea rows={5} value={sample.body} onChange={e=>{setCustom(true);setSample({...sample,body:e.target.value});}}/></label><p className="hint">{custom?'목업은 줄마다 업무를 만들고 키워드로 분류합니다. 실제 AI 분석은 Agent 연결 후 가능합니다.':'한 메일에 여러 업무가 있으면 각각 카드로 생성됩니다.'}</p><button className="primary" disabled={busy} onClick={submit}><ArrowDownLeft size={16}/> 메일 수신 테스트</button></div>}</>;
}
function MailDetail({id,act,busy,onReply}) {
  const [mail,setMail]=useState(null),[loadError,setLoadError]=useState('');
  useEffect(()=>{let active=true;setMail(null);setLoadError('');api('/mails/'+id).then(value=>{if(active)setMail(value);}).catch(e=>{if(active)setLoadError(e.message);});return()=>{active=false;};},[id]);
  if(loadError)return <div className='error' role='alert'>{loadError}</div>;
  if(!mail)return <p>메일을 불러오는 중…</p>;
  const reanalyze=()=>act(async()=>{
    await api(`/mails/${id}/analyses`,{method:'POST',body:{},headers:key()});
    setMail(await api('/mails/'+id));
  },'재분석을 요청했습니다. 기존 업무는 유지됩니다.');
  return <article className="mail-detail">
    <header>
      <Badge tone={mail.analysis_status==='failed'?'red':''}>{labels[mail.analysis_status]}</Badge>
      <time>{fmt(mail.received_at)}</time>
    </header>
    <h3>{mail.subject||'(제목 없음)'}</h3>
    <p className="subtle">{mail.sender.name} &lt;{mail.sender.email}&gt;</p>
    <pre className="mail-body">{mail.body}</pre>
    <div className="cycle-actions">
      <button className="primary" disabled={busy} onClick={onReply}><Sparkles size={16}/> 답장 도우미로 열기</button>
    </div>
    <section className="analysis-history">
      <header><h4>분석 이력 · {mail.analyses.length}</h4>
        <button className="secondary" disabled={busy||['queued','running'].includes(mail.analysis_status)}
          onClick={reanalyze}><RefreshCw size={15}/> 재분석</button>
      </header>
      <p className="hint">재분석 결과는 비교용으로 저장됩니다. 기존 업무와 답장은 유지됩니다.</p>
      {mail.analyses.map(r=><details key={r.id}>
        <summary>{labels[r.status]||r.status} · {fmt(r.created_at)}</summary>
        {r.error&&<p role="alert">{r.error}</p>}
        {r.result?.requests?.map(i=><div className="analysis-item" key={i.item_index}>
          <Priority value={i.priority_result.priority}/>{i.extraction.content}
        </div>)}
      </details>)}
    </section>
  </article>;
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
  const linked = w.linked_task_ids ?? d?.covered_task_ids ?? [];
  const dirty=d&&(body!==d.body||subject!==d.subject||to!==d.to.join(', '));
  useEffect(()=>{
    if (!editKey) return;
    try {
      if (dirty) sessionStorage.setItem(editKey,JSON.stringify({to,subject,body}));
      else sessionStorage.removeItem(editKey);
    } catch { /* Storage may be disabled. */ }
  },[editKey,dirty,to,subject,body]);
  const locked=['queued_send','sending','sent','send_unknown'].includes(w.status);
  const approval = d && !locked && <><label className="checkbox approval"><input type="checkbox" disabled={dirty} checked={confirm} onChange={e=>setConfirm(e.target.checked)}/> 수신자·내용·연결 업무를 확인했고 이 버전의 발송을 승인합니다.</label><button className="primary" disabled={busy||dirty||!confirm} onClick={()=>act(()=>api(`/reply-drafts/${d.id}/approve-and-send`,{method:'POST',headers:key(),body:{expected_draft_version:d.version,expected_workflow_version:w.version,task_versions:d.task_versions,completion_actions:d.covered_task_ids.map(task_id=>({task_id,after_send:'unchanged'}))}}),'승인한 답장의 발송을 요청했습니다.')}><Send size={16}/> 승인하고 목업 발송</button></>;
  return <div className="form"><Badge tone="green">{labels[w.status]||w.status}</Badge>{!assistant&&<h2>{w.subject}</h2>}{w.error&&<div className="error">{w.error}</div>}
    {(w.status==='waiting_user'||revise) && <AnswerForm w={w} busy={busy} act={act}/>}
    {assistant && w.status!=='waiting_user' && !revise && w.questions.length>0 &&
      <div className="reply-summary"><strong>질문과 답변</strong>{w.questions.map(q=>
        <div key={q.question_id}><small>{q.prompt}</small><p>{w.answers[q.question_id]?.unknown?'아직 알 수 없음':w.answers[q.question_id]?.value||'미입력'}</p></div>)}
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
    {!revise&&d&&['draft_ready',...['queued_send','sending','sent','send_unknown']].includes(w.status)&&<><label>받는 사람<input disabled={locked} value={to} onChange={e=>{setTo(e.target.value);setConfirm(false);}}/></label><label>제목<input disabled={locked} value={subject} onChange={e=>{setSubject(e.target.value);setConfirm(false);}}/></label><label>답장 내용<textarea className="draft-body" rows={11} disabled={locked} value={body} onChange={e=>{setBody(e.target.value);setConfirm(false);}}/></label><ReplyTasks workflow={w} tasks={data.tasks} linked={linked} act={act} busy={busy} dirty={dirty}/>{!locked&&<><button className="secondary" disabled={busy||!dirty} onClick={()=>act(()=>api(`/reply-drafts/${d.id}`,{method:'PATCH',body:{expected_version:d.version,to:to.split(',').map(x=>x.trim()).filter(Boolean),subject,body}}),'초안 수정을 저장했습니다.')}><Check size={16}/> 수정 내용 저장</button>{dirty&&<p className="hint">수정 내용을 저장한 뒤 승인할 수 있습니다.</p>}{assistant && <button className="secondary" disabled={busy||dirty}
        onClick={()=>window.confirm("현재 초안을 새 초안으로 교체할까요?") && act(()=>api('/reply-workflows/'+w.id+'/generate',{method:'POST',body:{expected_version:w.version}}),'초안을 다시 생성합니다.')}>다시 생성</button>}
      {assistant ? <>
        <button className="primary" disabled={busy||dirty} onClick={()=>setReview(true)}>검토 및 발송</button>
        {review && <Modal title="발송 전 최종 확인" onClose={()=>{setReview(false);setConfirm(false);}}>
          <h3>{subject}</h3><p>받는 사람 · {to}</p>
          {!!d.cc?.length && <p>참조 · {d.cc.join(', ')}</p>}
          <pre className="mail-body">{body}</pre>
          {linked.length>0 && <div className="reply-links"><strong>발송 후 완료 여부를 확인할 업무</strong>
            {linked.map(id=><p key={id}>{data.tasks.find(t=>t.id===id)?.content}</p>)}</div>}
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
      <SearchField label="메일 검색" placeholder={inbox?'제목, 보낸 사람 검색':'제목, 받는 사람, 본문 검색'}
        value={search} onChange={setSearch}/>
    </div>
    <div className="list-panel">
      {rows.map(item=>{
        const status = inbox ? item.analysis_status : item.status;
        return <button className="mail-row" data-new={inbox && !!data.unreadMail[item.id]} key={item.id} onClick={()=>select(inbox ?
          {kind:'mail',id:item.id} : {...item,kind:'delivery'})}>
          <span className="mail-icon">{inbox?<Mail size={21}/>:<Send size={21}/>}</span>
          <div><strong>{(inbox?item.subject:item.snapshot.subject)||'(제목 없음)'}</strong>
            <p>{inbox ? item.sender.name+' · '+item.sender.email : '받는 사람 · '+item.snapshot.to.join(', ')}</p></div>
          <Badge tone={status==='failed'?'red':inbox?'':status==='sent'?'green':'amber'}>{item.completion_pending?"업무 확인 대기":labels[status]||status}</Badge>
          <time>{fmt(inbox?item.received_at:item.created_at)}</time><ChevronRight size={18}/>
        </button>;
      })}
    </div>
    {!rows.length && <Empty title={search?'검색 결과가 없습니다':inbox?'받은 메일이 없습니다':'보낸 메일이 없습니다'}
      description={search?'다른 검색어를 입력해 보세요.':inbox?'테스트 메일을 추가해 보세요.':'승인한 답장의 발송 내역이 여기에 표시됩니다.'}/>}
  </>;
}
