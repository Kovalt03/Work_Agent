// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import App from './App';

let boards, boardTasks, deliveries;
let workflow;
let requests;
let notifications;
const task = {id:'t1',mail_id:'m1',content:'일정 문의 답장',priority:'P2',status:'todo',version:1,
  due_at:null,extraction:{work_category:'정보',estimated_duration:2,evidence:[]},priority_result:{quick_win:true,human_readable_reason:'간단한 답장 업무'}};
const mail = {id:'m1',subject:'일정 문의',body:'일정을 알려주세요',sender:{name:'김담당',email:'sender@example.com'},analysis_status:'succeeded'};

beforeEach(() => {
  sessionStorage.clear();
  window.history.replaceState({}, '', '/');
  workflow = {id:'w1',mail_id:'m1',version:2,status:'draft_ready',subject:'일정 문의',items:[{task_id:'t1',reply_mode:'reply_only'}],questions:[],answers:{},
    current_draft:{id:'d1',version:1,to:['sender@example.com'],cc:[],subject:'Re: 일정 문의',body:'화요일 오후 2시 가능합니다.',covered_task_ids:['t1'],task_versions:{t1:1}}};
  boards=[{id:1,name:'첫 보드',created_at:'2026-01-01'}];
  boardTasks=[task];
  deliveries=[];
  requests=[];
  notifications=[];
  vi.stubGlobal('EventSource',class {addEventListener(){} close(){}});
  vi.stubGlobal('fetch',vi.fn(async (url,options={})=>{
    const path=url.replace('/api','');
    const body=options.body?JSON.parse(options.body):null;
    requests.push({path,method:options.method||'GET',body});
    let data;
    if(path==='/versions')data=Object.fromEntries(['board','mails','workflows','deliveries','notifications','classification'].map(key=>[key,requests.length]));
    else if(path.startsWith('/board-feed'))data={items:boardTasks.filter(t=>!t.archived_board_id),boards,archive_count:boardTasks.filter(t=>t.archived_board_id).length};
    else if(path.startsWith('/backlog?')){
      const params=new URLSearchParams(path.split('?')[1]);
      const items=boardTasks.filter(t=>t.archived_board_id && (!params.has('board_id')||t.archived_board_id===Number(params.get('board_id'))) && (t.content+' '+t.description).includes(params.get('q')))
        .sort((a,b)=>(Date.parse(b.completed_at)-Date.parse(a.completed_at))*(params.get('order')==='old'?-1:1));
      data={items,counts:{1:items.length},stats:params.has('stats')?{tracked:2,total_seconds:10800,avg_work:5400,avg_elapsed:7200,deadlines:2,on_time:1}:null};
    }
    else if(path==='/demo/samples')data=[];
    else if(path.startsWith('/demo/seed?'))data={queued:30};
    else if(path==='/tasks/t1/viewed'){
      data={viewed_at:'2026-12-01'};
      boardTasks=boardTasks.map(t=>t.id==='t1'?{...t,...data}:t);
    }
    else if(path==='/tasks/t1'){data={...task,status:body.status,archived_board_id:null};boardTasks=[data];}
    else if(path==='/boards/1'){data={...boards[0],...body};boards=[data];}
    else if(path==='/boards'){
      boardTasks=boardTasks.map(t=>t.status==='done'?{...t,archived_board_id:1}:t);
      data={id:2,name:body.name};boards=[data,...boards.map(b=>({...b,closed_at:'2026-01-31'}))];
    }
    else if(path==='/classifications')data={labels:[],assignments:[],suggestions:[]};
    else if(path==='/mails')data={items:[mail]};
    else if(path==='/mails/m1/reply')data=structuredClone(workflow);
    else if(path==='/reply-workflows/w1/answers'){workflow.answers=Object.fromEntries(body.answers.map(a=>[a.question_id,a]));workflow.version++;workflow.status='draft_ready';data=structuredClone(workflow);}
    else if(path==='/mails/m1')data={...mail,analyses:[]};
    else if(path==='/tasks/t1/history')data={items:[]};
    else if(path==='/reply-workflows/w1/tasks'){
      workflow.linked_task_ids=body.task_ids;workflow.version++;data=structuredClone(workflow);
    }
    else if(path==='/deliveries/delivery-1/resolve'){
      deliveries[0].completion_pending=false;data={completed:Object.keys(body.complete)};
    }
    else if(path==='/reply-workflows')data={items:[structuredClone(workflow)]};
    else if(path==='/deliveries')data={items:deliveries};
    else if(path==='/notifications')data={items:notifications,unread_count:notifications.filter(n=>!n.read_at).length};
    else if(path==='/notifications/1' && options.method==='PATCH'){
      notifications=notifications.map(n=>n.id===1?{...n,read_at:new Date().toISOString()}:n);
      data={read:true};
    }
    else if(path==='/notifications/read-all'){notifications=notifications.map(n=>({...n,read_at:'2026-12-11T00:00:00Z'}));data={updated:notifications.length};}
    else if(path==='/notifications/read'){notifications=notifications.filter(n=>!n.read_at);data={deleted:1};}
    else if(path==='/reply-drafts/d1'&&options.method==='PATCH'){
      workflow.current_draft={...workflow.current_draft,...body,version:2};
      workflow.version=3;
      data=structuredClone(workflow);
    } else if(path==='/reply-drafts/d1/approve-and-send'){
      workflow.status='queued_send';workflow.version++;
      data={delivery_id:'delivery-1',status:'queued_send'};
    } else throw new Error('Unexpected API path '+path);
    return {ok:true,json:async()=>data};
  }));
});
afterEach(()=>{cleanup();vi.unstubAllGlobals();});

async function openDraft(user){
  await screen.findByText('일정 문의 답장');
  await user.click(screen.getByRole('button',{name:/업무 어시스턴트/}));
  expect(within(screen.getByRole('region',{name:'원본 메일'})).getByText(mail.body)).toBeTruthy();
  await user.click(screen.getByText('검토 및 발송'));
  return screen.getByRole('dialog');
}

test('approval requires explicit confirmation and submits the current snapshot versions',async()=>{
  const user=userEvent.setup();render(<App/>);
  const dialog=await openDraft(user);
  const send=within(dialog).getByRole('button',{name:'승인하고 목업 발송'});
  expect(send.disabled).toBe(true);
  expect(requests.some(r=>r.path.endsWith('approve-and-send'))).toBe(false);
  await user.click(within(dialog).getByRole('checkbox'));
  expect(send.disabled).toBe(false);
  await user.click(send);
  await waitFor(()=>expect(requests.some(r=>r.path.endsWith('approve-and-send'))).toBe(true));
  const submitted=requests.find(r=>r.path.endsWith('approve-and-send')).body;
  expect(submitted.expected_draft_version).toBe(1);
  expect(submitted.expected_workflow_version).toBe(2);
  expect(submitted.completion_actions).toEqual([{task_id:'t1',after_send:'unchanged'}]);
});

test('editing invalidates confirmation until saved, and approval uses the saved version',async()=>{
  const user=userEvent.setup();render(<App/>);
  let dialog=await openDraft(user);
  await user.click(within(dialog).getByRole('checkbox'));
  await user.click(within(dialog).getByLabelText('닫기'));
  const body=screen.getByLabelText('답장 내용');
  await user.clear(body);await user.type(body,'오후 3시로 변경합니다.');
  expect(screen.getByText('검토 및 발송').disabled).toBe(true);
  await user.click(screen.getByText('수정 내용 저장'));
  await waitFor(()=>expect(workflow.version).toBe(3));
  await user.click(screen.getByText('검토 및 발송'));
  dialog=screen.getByRole('dialog');
  expect(within(dialog).getByRole('checkbox').checked).toBe(false);
  await waitFor(()=>expect(within(dialog).getByRole('checkbox').disabled).toBe(false));
  await user.click(within(dialog).getByRole('checkbox'));
  await user.click(within(dialog).getByRole('button',{name:'승인하고 목업 발송'}));
  await waitFor(()=>expect(requests.some(r=>r.path.endsWith('approve-and-send'))).toBe(true));
  expect(requests.find(r=>r.path.endsWith('approve-and-send')).body.expected_draft_version).toBe(2);
  expect(workflow.current_draft.body).toBe('오후 3시로 변경합니다.');
});


test('bulk actions read and delete notifications without opening individual items', async()=>{
  notifications=[{id:1,type:'mail.received',mail_id:'m1',payload:{},created_at:'2026-12-11T00:00:00Z',read_at:null}];
  const user=userEvent.setup(); render(<App/>);
  await screen.findByText('일정 문의 답장');
  await user.click(screen.getByRole('button',{name:'알림 열기'}));
  await user.click(screen.getByRole('button',{name:'모두 읽음'}));
  await screen.findByText('알림 · 읽지 않음 0');
  await user.click(screen.getByRole('button',{name:'읽은 알림 삭제'}));
  await screen.findByText('새로운 알림이 없어요');
  expect(requests.some(r=>r.path==='/notifications/read-all'&&r.method==='POST')).toBe(true);
  expect(requests.some(r=>r.path==='/notifications/read'&&r.method==='DELETE')).toBe(true);
});


test('board opens inline task management without a modal',async()=>{
  const user=userEvent.setup();render(<App/>);
  await user.click(await screen.findByRole('button',{name:/P2 일정 문의 답장 할 일/}));
  const panel=screen.getByRole('complementary',{name:'업무 상세 패널'});
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(requests.some(r=>r.path==='/mails/m1')).toBe(false);
  await user.click(within(panel).getByText('분석 근거'));
  expect(within(panel).getByText('간단한 답장 업무')).toBeTruthy();
  await user.click(within(panel).getByRole('button',{name:/원문 보기/}));
  expect(await within(screen.getByRole('dialog')).findByText(mail.body)).toBeTruthy();
  await user.keyboard('{Escape}');
  await user.click(within(panel).getByRole('button',{name:/답장 도우미 열기/}));
  expect(requests.some(r=>r.path==='/mails/m1/reply')).toBe(false);
  const editor=within(screen.getByRole('region',{name:'답장 작성'}));
  expect(editor.getByLabelText('답장 내용').value).toBe('화요일 오후 2시 가능합니다.');
  await user.click(editor.getByRole('button',{name:'검토 및 발송'}));
  expect(screen.getByRole('button',{name:'승인하고 목업 발송'}).disabled).toBe(true);
});

test('old detail URLs fall back to the board without removed navigation or controls',async()=>{
  window.history.replaceState({}, '', '/#/tasks/missing');
  render(<App/>);
  await screen.findByText('일정 문의 답장');
  expect(screen.queryByRole('button',{name:/업무 상세/})).toBeNull();
  expect(screen.queryByRole('button',{name:'업무 연결'})).toBeNull();
  expect(window.location.hash).toBe('');
});

test('new board keeps open tasks and backlog searches completed tasks by previous board',async()=>{
  boardTasks.push({...task,id:'closed',content:'지난달 결산',status:'done'});
  const user=userEvent.setup();
  render(<App/>);
  await user.click(await screen.findByText('새 보드 생성'));
  await user.type(screen.getByLabelText('새 보드 이름'),'이번 달');
  await user.type(screen.getByLabelText('시작일'),'2026-02-01');
  expect(screen.getByText('생성하고 전환').disabled).toBe(true);
  await user.type(screen.getByLabelText('종료일'),'2026-02-28');
  await user.click(screen.getByText('생성하고 전환'));
  await screen.findByText('이번 달');
  expect(screen.queryByText('지난달 결산')).toBeNull();
  expect(screen.getByText(task.content)).toBeTruthy();
  await user.click(screen.getByRole('button',{name:/백로그/}));
  await user.click(within(screen.getByLabelText('이전 보드')).getByRole('button',{name:/첫 보드/}));
  const search=screen.getByLabelText('백로그 검색');
  await user.type(search,'없는 업무');
  expect(screen.queryByText('지난달 결산')).toBeNull();
  await user.clear(search);
  await user.type(search,'결산');
  expect(await screen.findByText('지난달 결산')).toBeTruthy();
  expect(requests.find(r=>r.path==='/boards').body).toEqual({name:'이번 달',description:'',current_id:1,start_date:'2026-02-01',end_date:'2026-02-28'});
});

test('mailbox switches folders and opens the delivery snapshot',async()=>{
  deliveries=[{id:'sent1',status:'sent',snapshot:{subject:'발송 제목',body:'발송 원문',to:['recipient@example.com']}}];
  const user=userEvent.setup();
  render(<App/>);
  await screen.findByText(task.content);
  await user.click(screen.getByRole('button',{name:/메일함/}));
  expect(screen.getByText(mail.subject)).toBeTruthy();
  await user.click(screen.getByRole('button',{name:/보낸 메일/}));
  expect(screen.queryByText(mail.subject)).toBeNull();
  await user.type(screen.getByLabelText('메일 검색'),'recipient');
  await user.click(screen.getByText('발송 제목'));
  expect(within(screen.getByRole('dialog')).getByText('발송 원문')).toBeTruthy();
});

test('archived task waits for confirmation and opens on active board despite previous filter',async()=>{
  boards=[{id:2,name:'현재 주간',description:'배포 준비'}, {...boards[0],closed_at:'2026-01-31'}];
  boardTasks=[{...task,status:'done',archived_board_id:1}];
  const user=userEvent.setup();
  render(<App/>);
  await user.click(await screen.findByRole('button',{name:/^필터 [▴▾]/}));
  await user.click(screen.getByRole('button',{name:'완료'}));
  await user.click(screen.getByRole('button',{name:/백로그/}));
  await user.click(await screen.findByText(task.content));
  await user.selectOptions(screen.getByLabelText('처리 상태'),'todo');
  const dialog=within(screen.getByRole('dialog'));
  expect(dialog.getByText('현재 주간')).toBeTruthy();
  expect(dialog.getByText('첫 보드')).toBeTruthy();
  await user.click(dialog.getByText('취소'));
  expect(requests.some(r=>r.path==='/tasks/t1')).toBe(false);
  expect(screen.getByLabelText('처리 상태').value).toBe('done');
  await user.selectOptions(screen.getByLabelText('처리 상태'),'todo');
  await user.click(screen.getByText('현재 보드로 이동'));
  expect(requests.find(r=>r.path==='/tasks/t1').body.target_board_id).toBe(2);
  expect(await screen.findByRole('button',{name:/P2 일정 문의 답장 할 일/})).toBeTruthy();
});

test('active board name and description are editable',async()=>{
  const user=userEvent.setup();
  render(<App/>);
  await user.click(await screen.findByLabelText('보드 수정'));
  await user.clear(screen.getByLabelText('보드 이름'));
  await user.type(screen.getByLabelText('보드 이름'),'운영팀');
  await user.type(screen.getByLabelText('보드 설명'),'주간 정리');
  await user.click(screen.getByText('변경 저장'));
  expect(await screen.findByText('운영팀')).toBeTruthy();
  expect(screen.getByText('주간 정리')).toBeTruthy();
});

test('sidebar summary filters active board tasks from another page', async()=>{
  const user=userEvent.setup();
  render(<App/>);
  await screen.findByText(task.content);
  const summary=within(screen.getByRole('region',{name:'업무 진행 현황'}));
  expect(summary.getByRole('progressbar').getAttribute('aria-valuenow')).toBe('0');
  await user.click(screen.getByRole('button',{name:/메일함/}));
  await user.click(summary.getByRole('button',{name:/빠르게 처리 가능 1/}));
  expect(await screen.findByText(task.content)).toBeTruthy();
  expect(screen.getByRole('button',{name:'빠른 처리'}).getAttribute('aria-pressed')).toBe('true');
});

test('unread filter retains the detail while first view clears NEW',async()=>{
  boardTasks=[{...task,viewed_at:null},{...task,id:'other',content:'확인한 업무',viewed_at:'2026-01-01'}];
  const user=userEvent.setup();
  render(<App/>);
  await user.click(await screen.findByRole('button',{name:'미확인 1'}));
  expect(screen.queryByText('확인한 업무')).toBeNull();
  await user.click(screen.getByText('NEW'));
  await screen.findByRole('button',{name:'미확인 0'});
  expect(screen.queryByText('NEW')).toBeNull();
  await user.click(screen.getByLabelText('상세 닫기'));
  await user.click(screen.getByText('필터 초기화'));
  expect(screen.getByText(task.content)).toBeTruthy();
  expect(screen.queryByRole('combobox',{name:'묶어보기'})).toBeNull();
});

test('combines status and priority selections and resets them',async()=>{
  boardTasks=[task,{...task,id:'two',content:'진행 업무',status:'in_progress',priority:'P1'}];
  const user=userEvent.setup();
  render(<App/>);
  await user.click(await screen.findByRole('button',{name:/^필터 [▴▾]/}));
  const drawer=within(screen.getByRole('region',{name:'업무 필터'}));
  for(const name of ['진행 중','할 일','P1']) await user.click(drawer.getByRole('button',{name}));
  expect(screen.queryByText(task.content)).toBeNull();
  expect(screen.getByText('진행 업무')).toBeTruthy();
  await user.click(screen.getByText('필터 초기화'));
  expect(screen.getByText(task.content)).toBeTruthy();
});

test('mailbox opens assistant and required answers generate once without sending',async()=>{
  workflow.status='waiting_user';
  workflow.questions=['시간','장소'].map(prompt=>({question_id:prompt,prompt,required:true,answer_type:'text'}));
  const user=userEvent.setup();
  render(<App/>);
  await user.click(await screen.findByRole('button',{name:/메일함/}));
  await user.click(await screen.findByText(mail.subject));
  await user.click(screen.getByText('답장 도우미로 열기'));
  await user.type(await screen.findByLabelText(/시간.*필수/),'오후 2시');
  expect(screen.getByText('지금 초안 생성').disabled).toBe(true);
  await user.click(screen.getByRole('button',{name:/업무 보드/}));
  await user.click(screen.getByRole('button',{name:/업무 어시스턴트/}));
  expect(screen.getByLabelText(/시간.*필수/).value).toBe('오후 2시');
  await user.type(screen.getByLabelText(/장소.*필수/),'회의실');
  await screen.findByLabelText('답장 내용',{}, {timeout:3500});
  expect(screen.getByText('회의실')).toBeTruthy();
  expect(requests.filter(r=>r.path.endsWith('/answers'))).toHaveLength(1);
  expect(requests.some(r=>r.path.endsWith('approve-and-send'))).toBe(false);
},10000);

test('assistant links an unrelated card and lists it before approval',async()=>{
  boardTasks.push({...task,id:'t2',mail_id:'another',content:'별도 업무'});
  const user=userEvent.setup();render(<App/>);
  await user.click(await screen.findByRole('button',{name:/업무 어시스턴트/}));
  await user.click(await screen.findByText('+ 업무 카드 연결'));
  await user.type(screen.getByLabelText('연결할 업무 검색'),'별도');
  await user.click(screen.getByRole('button',{name:/별도 업무/}));
  await screen.findByText('연결된 업무 · 2');
  expect(requests.find(r=>r.path.endsWith('w1/tasks')).body.task_ids).toEqual(['t1','t2']);
  await user.click(screen.getByText('검토 및 발송'));
  expect(within(screen.getByRole('dialog')).getByText('별도 업무')).toBeTruthy();
});

test('sent task can be deferred then completed from sent mail',async()=>{
  workflow.status='sent';
  deliveries=[{id:'delivery-1',status:'sent',completion_pending:true,linked_task_ids:['t1'],
    workflow_id:'w1',snapshot:{subject:'답장',to:['a@example.com'],body:'본문'}}];
  const user=userEvent.setup();render(<App/>);
  await user.click(await screen.findByText('나중에'));
  expect(requests.some(r=>r.path.endsWith('/resolve'))).toBe(false);
  await user.click(screen.getByRole('button',{name:/메일함/}));
  await user.click(screen.getByText('보낸 메일 · 1'));
  await user.click(screen.getByText('업무 확인 대기'));
  await user.click(screen.getByText('업무 완료 여부 확인'));
  await user.click(within(screen.getByRole('dialog')).getByRole('checkbox'));
  await user.click(screen.getByText('선택한 업무 완료 (1)'));
  await waitFor(()=>expect(screen.queryByRole('dialog')).toBeNull());
  expect(requests.find(r=>r.path.endsWith('/resolve')).body).toEqual({complete:{t1:1}});
});

test('backlog sorts completed work and keeps the search when closing detail',async()=>{
  boards=[{id:2,name:'현재'}, {...boards[0],closed_at:'2026-01-31'}];
  const archived={...task,status:'done',archived_board_id:1,description:'자료 정리'};
  boardTasks=[{...archived,completed_at:'2026-01-02',content:'가이드'},
    {...archived,id:'t2',completed_at:'2026-01-04',content:'보고서'}];
  const user=userEvent.setup();
  render(<App/>);
  await user.click(await screen.findByRole('button',{name:/백로그/}));
  const list=within(screen.getByRole('region',{name:'완료 업무'}));
  const first=()=>list.getAllByRole('button',{name:/가이드|보고서/})[0].textContent;
  await list.findByText('보고서');
  expect(first()).toContain('보고서');
  await user.selectOptions(list.getByLabelText('완료 업무 정렬'),'old');
  await list.findByText('가이드');
  expect(first()).toContain('가이드');
  await user.click(list.getByRole('button',{name:'통계'}));
  expect(await list.findByText('50%')).toBeTruthy();
  expect(list.getByText('2시간')).toBeTruthy();
  await user.type(list.getByLabelText('백로그 검색'),'자료');
  await user.click(await list.findByText('가이드'));
  await user.click(screen.getByLabelText('상세 닫기'));
  expect(screen.queryByLabelText('백로그 업무 상세')).toBeNull();
  expect(list.getByLabelText('백로그 검색').value).toBe('자료');
  await list.findByText('가이드');
  expect(first()).toContain('가이드');
  await user.click(list.getByRole('button',{name:'통계'}));
  expect(list.queryByLabelText('완료 업무 통계')).toBeNull();
});

test('board creation previews all current tasks and cancels without creating a board',async()=>{
  boardTasks=[task,{...task,id:'w',status:'waiting'},{...task,id:'d',status:'done'},
    {...task,id:'archived',status:'done',archived_board_id:10}];
  const user=userEvent.setup();
  render(<App/>);
  const trigger=await screen.findByRole('button',{name:'새 보드 생성'});
  await user.type(screen.getByLabelText('검색'),'없는업무');
  await user.click(trigger);
  const dialog=within(screen.getByRole('dialog',{name:'새 보드 생성'}));
  expect(document.activeElement).toBe(dialog.getByLabelText('새 보드 이름'));
  expect(dialog.getByText('할 일 1건 · 진행 중 0건 · 회신 대기 1건')).toBeTruthy();
  expect(dialog.getByText('백로그에 보관').closest('.transition-row').textContent).toContain('1건');
  await user.type(dialog.getByLabelText('새 보드 이름'),'다음 보드');
  await user.click(dialog.getByText('다음 주'));
  const start=dialog.getByLabelText('시작일').valueAsNumber;
  expect(dialog.getByLabelText('종료일').valueAsNumber-start).toBe(6*86400000);
  await user.click(dialog.getByText('일정 없음'));
  expect(dialog.getByLabelText('시작일').value).toBe('');
  await user.type(dialog.getByLabelText('시작일'),'2026-12-20');
  await user.type(dialog.getByLabelText('종료일'),'2026-12-19');
  expect(dialog.getByRole('alert').textContent).toContain('종료일');
  expect(dialog.getByText('생성하고 전환').disabled).toBe(true);
  await user.keyboard('{Escape}');
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(document.activeElement).toBe(trigger);
  expect(requests.some(r=>r.path==='/boards')).toBe(false);
});

test('urgent filter opens the due task and leaves new mail unread',async()=>{
  const due_at=new Date(Date.now()+3600000).toISOString();
  const created_at=new Date().toISOString();
  boardTasks=[{...task,viewed_at:null,due_at}];
  notifications=[
    {id:1,type:'task.due_soon',mail_id:'m1',payload:{task_id:'t1',due_at},created_at},
    {id:2,type:'mail.received',mail_id:'m1',payload:{},created_at}
  ];
  const user=userEvent.setup();render(<App/>);
  await screen.findByLabelText('미확인 업무 1건');
  expect(screen.getByLabelText('읽지 않은 알림 2건')).toBeTruthy();
  await user.click(screen.getByRole('button',{name:'알림 열기'}));
  const modal=within(screen.getByRole('dialog'));
  await user.click(modal.getByRole('button',{name:'빠른 확인'}));
  expect(modal.queryByText('새 메일')).toBeNull();
  await user.click(modal.getByRole('button',{name:/마감 임박.*일정 문의 답장/}));
  await screen.findByRole('complementary',{name:'업무 상세 패널'});
  await waitFor(()=>expect(screen.queryByLabelText('미확인 업무 1건')).toBeNull());
  expect(screen.getByLabelText('새 메일 1건')).toBeTruthy();
  expect(screen.getByLabelText('읽지 않은 알림 1건')).toBeTruthy();
});

test('batch seeding validates the amount and only submits after explicit selection',async()=>{
  const user=userEvent.setup();render(<App/>);
  await user.click(await screen.findByRole('button',{name:/메일함/}));
  await user.click(screen.getByRole('button',{name:'테스트 메일 추가'}));
  await user.click(screen.getByText('여러 건 추가'));
  const amount=screen.getByRole('spinbutton');
  await user.clear(amount);
  await user.type(amount,'501');
  expect(screen.getByRole('button',{name:'메일 추가'}).disabled).toBe(true);
  await user.click(screen.getByText('30건'));
  expect(requests.some(r=>r.path.startsWith('/demo/seed'))).toBe(false);
  await user.click(screen.getByText('메일 30건 추가'));
  await waitFor(()=>expect(screen.queryByRole('dialog')).toBeNull());
  expect(requests.filter(r=>r.path==='/demo/seed?count=30'&&r.method==='POST')).toHaveLength(1);
});

test('date picker replaces a period, keeps overdue cards, and clears from the collapsed drawer',async()=>{
  const created_at='2025-04-01T13:45:00Z';
  boardTasks=[{...task,created_at,due_at:'2025-05-01T12:00:00Z'},
    {...task,id:'later',content:'나중에 할 일',due_at:new Date(2030,1,2,15).toISOString()},
    {...task,id:'none',content:'날짜 미정 업무'}];
  const user=userEvent.setup();
  render(<App/>);
  await user.click(await screen.findByRole('button',{name:/^필터 [▴▾]/}));
  const drawer=within(screen.getByRole('region',{name:'업무 필터'}));
  await user.click(drawer.getByText('7일 이내'));
  expect(screen.getByText(task.content)).toBeTruthy();
  expect(screen.getByText(/^생성 /).dateTime).toBe(created_at);
  expect(screen.queryByText('날짜 미정 업무')).toBeNull();
  fireEvent.change(drawer.getByLabelText('마감 기준일'),{target:{value:'2030-02-02'}});
  expect(drawer.getByText('7일 이내').getAttribute('aria-pressed')).toBe('false');
  expect(screen.getByText('나중에 할 일')).toBeTruthy();
  fireEvent.change(drawer.getByLabelText('마감 기준 시각'),{target:{value:'14:59'}});
  expect(screen.queryByText('나중에 할 일')).toBeNull();
  await user.click(screen.getByRole('button',{name:/^필터 · 1/}));
  await user.click(screen.getByRole('button',{name:'2030-02-02 14:59까지 필터 해제'}));
  expect(screen.getByText('날짜 미정 업무')).toBeTruthy();
});

test('calendar shares board search, opens details and preselects the local day for new tasks',async()=>{
  const today=new Date();
  const due=new Date(today.getFullYear(),today.getMonth(),12,14,30);
  boardTasks=[{...task,due_at:due.toISOString()},{...task,id:'second',mail_id:null,content:'다른 업무'}];
  const user=userEvent.setup();render(<App/>);
  await user.type(await screen.findByLabelText('검색'),'일정');
  await user.selectOptions(screen.getByLabelText('업무 정렬'),'completed');
  await user.click(screen.getByRole('button',{name:'캘린더'}));
  expect(screen.queryByLabelText('업무 정렬')).toBeNull();
  expect(screen.getByText('마감 미정 0건')).toBeTruthy();
  await user.click(screen.getByText(task.content));
  expect(screen.getByLabelText('업무 상세 패널')).toBeTruthy();
  await user.click(screen.getByLabelText('상세 닫기'));
  await user.click(screen.getByRole('button',{name:/월 12일.*마감 1건/}));
  await user.click(screen.getByText('이 날짜에 업무 추가'));
  expect(screen.getByLabelText('마감 일시').value).toBe(today.getFullYear()+'-'+String(today.getMonth()+1).padStart(2,'0')+'-12T18:00');
  await user.click(screen.getByText('취소'));
  await user.click(screen.getByRole('button',{name:'칸반'}));
  expect(screen.getByLabelText('업무 정렬').value).toBe('completed');
  expect(screen.getByLabelText('검색').value).toBe('일정');
  expect(screen.queryByText('다른 업무')).toBeNull();
});

test('calendar combines selected boards without changing kanban scope',async()=>{
  boards=[{id:3,name:'현재 주간'},{id:2,name:'지난 주간',closed_at:'2026-02-15'},{...boards[0],closed_at:'2026-01-31'}];
  const due_at=new Date().toISOString();
  boardTasks=[{...task,due_at},{...task,id:'old',archived_board_id:2,content:'지난 업무',status:'done',due_at},
    {...task,id:'older',archived_board_id:1,content:'첫 업무',status:'done'}];
  const user=userEvent.setup();render(<App/>);
  await user.click(await screen.findByRole('button',{name:'캘린더'}));
  await user.click(await screen.findByText(/보드 선택 ·/));
  const search=screen.getByLabelText('보드 이름 검색');
  await user.type(search,'없는 이름');
  await user.click(screen.getByText('검색어 지우기'));
  await user.type(search,'지난');
  expect(screen.getByText('검색 결과 1개')).toBeTruthy();
  await user.click(screen.getByText('검색 결과 선택'));
  await user.click(screen.getByText('2개 보드 적용'));
  await user.click(await screen.findByRole('button',{name:/일.*마감 2건/}));
  const dialog=within(screen.getByRole('dialog'));
  expect(dialog.getByText(/지난 주간 · 완료/)).toBeTruthy();
  expect(dialog.getByText(task.content)).toBeTruthy();
  await user.click(dialog.getByText('지난 업무'));
  expect(screen.getByLabelText('업무 상세 패널')).toBeTruthy();
  await user.click(screen.getByLabelText('상세 닫기'));
  await user.click(screen.getByText(/보드 선택 ·/));
  await user.click(screen.getByText('전체 선택'));
  await user.click(screen.getByRole('checkbox',{name:/현재 주간/}));
  await user.click(screen.getByText('2개 보드 적용'));
  expect(await screen.findByText('마감 미정 1건')).toBeTruthy();
  expect(screen.queryByText(task.content)).toBeNull();
  await user.click(screen.getByRole('button',{name:'칸반'}));
  expect(screen.getByText(task.content)).toBeTruthy();
  expect(screen.queryByText('지난 업무')).toBeNull();
});

test('detail displays creation, work start and completion separately from the deadline',async()=>{
  const stamps=[8,9,11].map(hour=>new Date(new Date().setHours(hour,0,0,0)).toISOString());
  boardTasks=[{...task,status:'done',created_at:stamps[0],started_at:stamps[1],completed_at:stamps[2]}];
  const user=userEvent.setup();
  render(<App/>);
  await user.click(await screen.findByText(task.content));
  const detail=within(screen.getByLabelText('업무 상세 패널'));
  for(const [i,label] of ['생성','작업 시작','작업 완료'].entries()){
    const row=detail.getByText(label,{selector:'dt'}).nextElementSibling;
    expect(row.querySelector('time').dateTime).toBe(stamps[i]);
  }
  expect(detail.getByText('마감 미정')).toBeTruthy();
});

test('filter reset is always visible and clears search, date and OR mode without changing view or sort',async()=>{
  const user=userEvent.setup();
  render(<App/>);
  const reset=await screen.findByRole('button',{name:'필터 초기화'});
  expect(reset.disabled).toBe(true);
  const mode=screen.getByRole('switch',{name:'태그 모두 포함 (AND)'});
  await user.click(mode);
  expect(reset.disabled).toBe(false);
  await user.selectOptions(screen.getByLabelText('업무 정렬'),'completed');
  await user.type(screen.getByLabelText('검색'),'일정');
  await user.click(screen.getByRole('button',{name:/^필터 ▾/}));
  fireEvent.change(screen.getByLabelText('마감 기준일'),{target:{value:'2030-01-01'}});
  await user.click(screen.getByRole('button',{name:'캘린더'}));
  await user.click(screen.getByLabelText('다음 달'));
  const month=screen.getByLabelText('월간 업무 캘린더').querySelector('h3').textContent;
  await user.click(reset);
  expect(screen.getByLabelText('검색').value).toBe('');
  expect(screen.getByLabelText('마감 기준일').value).toBe('');
  expect(mode.getAttribute('aria-checked')).toBe('true');
  expect(reset.disabled).toBe(true);
  expect(screen.getByLabelText('월간 업무 캘린더').querySelector('h3').textContent).toBe(month);
  await user.click(screen.getByRole('button',{name:'칸반'}));
  expect(screen.getByLabelText('업무 정렬').value).toBe('completed');
});

test('calendar day ordering controls the four visible tasks and the full agenda independently of kanban',async()=>{
  const date=new Date();
  boardTasks=[1,2,3,4,5,6].map(n=>({...task,id:'t'+n,content:'정렬 업무 '+n,
    due_at:new Date(date.getFullYear(),date.getMonth(),12,n+8).toISOString(),
    priority:n===6?'P0':'P2',status:n===1?'done':'todo'}));
  const user=userEvent.setup();
  render(<App/>);
  await user.selectOptions(await screen.findByLabelText('업무 정렬'),'completed');
  await user.click(screen.getByRole('button',{name:'캘린더'}));
  const order=screen.getByLabelText('캘린더 일별 정렬');
  const visible=()=>screen.getAllByText(/^정렬 업무 /).map(el=>el.textContent.slice(-1)).join('');
  await screen.findByText('+2건 더보기');
  expect(visible()).toBe('1234');
  await user.selectOptions(order,'latest');
  expect(visible()).toBe('6543');
  await user.selectOptions(order,'priority');
  expect(visible()).toBe('6123');
  await user.selectOptions(order,'open');
  expect(visible()).toBe('2345');
  await user.click(screen.getByText('+2건 더보기'));
  expect(within(screen.getByRole('dialog')).getAllByText(/^정렬 업무 /).map(el=>el.firstChild.textContent.slice(-1)).join('')).toBe('234561');
  await user.keyboard('{Escape}');
  await user.click(screen.getByRole('button',{name:'칸반'}));
  expect(screen.getByLabelText('업무 정렬').value).toBe('completed');
  await user.click(screen.getByRole('button',{name:'캘린더'}));
  expect(screen.getByLabelText('캘린더 일별 정렬').value).toBe('open');
});
