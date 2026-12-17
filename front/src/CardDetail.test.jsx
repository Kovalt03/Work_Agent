// @vitest-environment jsdom
import React from 'react';
import {afterEach,expect,test,vi} from 'vitest';
import {cleanup,fireEvent,render,screen} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {CardDetail} from './CardDetail';

afterEach(()=>{cleanup();vi.unstubAllGlobals();});
const task={id:'a',version:3,status:'todo',priority:'P2',priority_result:{},content:'제목',description:'내용'};
const data={classification:{labels:[],suggestions:[]}};
function setup(props={}){
  vi.stubGlobal('fetch',vi.fn(async()=>({ok:true,json:async()=>({})})));
  render(<CardDetail task={task} data={data} act={async fn=>{await fn();return true;}} {...props}/>);
  return userEvent.setup();
}
const body=i=>JSON.parse(fetch.mock.calls[i][1].body);

test('title supports cancel, enter and blur without changing other fields',async()=>{
  const user=setup();
  await user.click(screen.getByLabelText('업무 제목 수정'));
  await user.type(screen.getByLabelText('업무 제목'),' 변경{Escape}');
  expect(fetch).not.toHaveBeenCalled();
  await user.click(screen.getByLabelText('업무 제목 수정'));
  await user.type(screen.getByLabelText('업무 제목'),' 변경{Enter}');
  expect(body(0)).toEqual({expected_version:3,content:'제목 변경'});
  await user.click(screen.getByLabelText('업무 제목 수정'));
  await user.type(screen.getByLabelText('업무 제목'),' 2');
  await user.click(screen.getByText('업무 상세'));
  expect(body(1)).toEqual({expected_version:3,content:'제목 2'});
  expect(fetch).toHaveBeenCalledTimes(2);
});

test('description preserves newlines, waits for ctrl-enter and retains failed edits',async()=>{
  const user=setup({act:vi.fn().mockResolvedValueOnce(false).mockImplementation(async fn=>{await fn();return true;})});
  await user.click(screen.getByLabelText('업무 내용 수정'));
  await user.type(screen.getByLabelText('업무 내용'),'{Enter}추가');
  expect(fetch).not.toHaveBeenCalled();
  await user.keyboard('{Control>}{Enter}{/Control}');
  expect(screen.getByRole('alert')).toBeTruthy();
  expect(screen.getByLabelText('업무 내용').value).toBe('내용\n추가');
  await user.click(screen.getByText('저장'));
  expect(body(0)).toEqual({expected_version:3,description:'내용\n추가'});
  expect(screen.getByText('저장됨')).toBeTruthy();
});

test('status, position and deadline save independently',async()=>{
  const user=setup();
  await user.selectOptions(screen.getByLabelText('처리 상태'),'in_progress');
  expect(body(0)).toEqual({expected_version:3,status:'in_progress'});
  await user.selectOptions(screen.getByLabelText('우선순위'),'P0');
  expect(fetch.mock.calls[1][0]).toBe('/api/tasks/a/position');
  expect(body(1)).toEqual({expected_version:3,expected_position:null,priority:'P0',side:'before'});
  await user.click(screen.getByLabelText('마감 일시 수정'));
  fireEvent.change(screen.getByLabelText('마감 일시'),{target:{value:'2027-09-01T12:30'}});
  await user.click(screen.getByText('적용'));
  expect(body(2)).toEqual({expected_version:3,due_at:new Date('2027-09-01T12:30').toISOString()});
});

test('locked detail keeps values visible and blocks edits',()=>{
  setup({locked:true});
  for(const name of ['업무 제목 수정','처리 상태','우선순위','업무 내용 수정','마감 일시 수정','프로젝트 변경','업무 유형 변경'])
    expect(screen.getByLabelText(name).disabled).toBe(true);
});

test('deadline can be cleared without rewriting timestamps',async()=>{
  const user=setup({task:{...task,due_at:'2027-09-01T12:30:30Z'}});
  await user.click(screen.getByLabelText('마감 일시 수정'));
  await user.click(screen.getByText('마감 지우기'));
  expect(fetch).not.toHaveBeenCalled();
  await user.click(screen.getByText('적용'));
  expect(body(0)).toEqual({expected_version:3,due_at:null});
});

test('title blur allows opening the description while the save is pending',async()=>{
  function Panel(){
    const [busy,setBusy]=React.useState(false);
    return <CardDetail task={task} data={data} busy={busy} act={async fn=>{setBusy(true);await fn();return true;}}/>;
  }
  vi.stubGlobal('fetch',vi.fn(async()=>({ok:true,json:async()=>({})})));
  render(<Panel/>);
  const user=userEvent.setup();
  await user.click(screen.getByLabelText('업무 제목 수정'));
  await user.type(screen.getByLabelText('업무 제목'),' 수정');
  await user.click(screen.getByLabelText('업무 내용 수정'));
  expect(body(0).content).toBe('제목 수정');
  expect(screen.getByLabelText('업무 내용').readOnly).toBe(false);
});

test('suggestions apply immediately and preserve the review decision',async()=>{
  const user=setup({data:{classification:{labels:[],suggestions:[
    {id:'s',task_id:'a',name:'검토',kind:'tag',reason:'근거'}]}}});
  await user.click(screen.getByText('추천 분류 · 1'));
  await user.click(screen.getByText('확인하고 적용'));
  expect(body(0)).toEqual({expected_version:3,label_changes:{reviews:{s:'approve'},add:[{kind:'tag',name:'검토'}]}});
});
