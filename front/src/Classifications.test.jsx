// @vitest-environment jsdom
import React from 'react';
import {afterEach,test,vi,expect} from 'vitest';
import {cleanup,render,screen} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {CardDetail} from './CardDetail';

afterEach(()=>{cleanup();vi.unstubAllGlobals();});
const project={id:'p',kind:'project',name:'올리브영'};
const tag={id:'t',kind:'tag',name:'Review'};
function setup(labels=[]){
  vi.stubGlobal('fetch',vi.fn(async()=>({ok:true,json:async()=>({})})));
  render(<CardDetail task={{id:'1',labels,version:1,content:'검토',status:'todo',priority:'P2',priority_result:{}}}
    data={{classification:{labels:[tag,project],suggestions:[]}}}
    act={async fn=>{await fn();return true;}}/>);
  return userEvent.setup();
}

test('inline classifications persist one connection at a time',async()=>{
  const user=setup([project]);
  expect(screen.queryByRole('button',{name:'수정'})).toBeNull();
  await user.click(screen.getByLabelText('업무 유형 변경'));
  await user.type(screen.getByLabelText('업무 유형 검색'),'#rev{Enter}');
  expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({
    expected_version:1,label_changes:{add:[{kind:'tag',name:'Review'}]}});
  await user.click(screen.getByLabelText('프로젝트 변경'));
  await user.click(screen.getByLabelText('프로젝트 올리브영 해제'));
  expect(JSON.parse(fetch.mock.calls[1][1].body)).toEqual({
    expected_version:1,label_changes:{remove:['p']}});
});

test('new names use the active kind and escape discards the query',async()=>{
  const user=setup();
  await user.click(screen.getByLabelText('프로젝트 변경'));
  await user.type(screen.getByLabelText('프로젝트 검색'),'기획{Escape}');
  expect(screen.queryByLabelText('프로젝트 검색')).toBeNull();
  expect(fetch).not.toHaveBeenCalled();
  await user.click(screen.getByLabelText('프로젝트 변경'));
  await user.type(screen.getByLabelText('프로젝트 검색'),'기획');
  expect(screen.queryByRole('option',{name:/업무 유형/})).toBeNull();
  await user.click(screen.getByRole('option',{name:/프로젝트 기획/}));
  expect(JSON.parse(fetch.mock.calls[0][1].body).label_changes.add).toEqual([{kind:'project',name:'기획'}]);
});

test('new card stages existing and new labels without writing before submit',async()=>{
  const {CardForm}=await import('./CardDetail');
  const save=vi.fn();
  const user=userEvent.setup();
  render(<CardForm task={{status:'todo'}} labels={[project]} save={save}/>);
  await user.type(screen.getByLabelText('업무 제목'),'회의 준비');
  const input=screen.getByLabelText('프로젝트 또는 업무 유형 검색');
  await user.type(input,'올리{Enter}');
  await user.type(input,'회의');
  await user.click(screen.getByRole('option',{name:/업무 유형 회의/}));
  expect(save).not.toHaveBeenCalled();
  await user.click(screen.getByText('업무 등록'));
  expect(save).toHaveBeenCalledWith(expect.objectContaining({classifications:[
    {kind:'project',name:'올리브영'},{kind:'tag',name:'회의'}]}));
});

test('project search offers one-click creation only for new project names',async()=>{
  const {TagFilter}=await import('./TagPicker');
  const user=userEvent.setup();
  const act=vi.fn(async fn=>{await fn();return true;});
  const onChange=vi.fn();
  vi.stubGlobal('fetch',vi.fn(async()=>({ok:true,json:async()=>({id:'new',name:'Review'})})));
  render(<TagFilter kind="project" labels={[project]} selected={[]} act={act} onChange={onChange}/>);
  expect(screen.queryByText('프로젝트 추가')).toBeNull();
  await user.click(screen.getByLabelText('프로젝트 검색 및 관리'));
  const input=screen.getByRole('searchbox');
  await user.type(input,'#올리브영 ');
  expect(screen.queryByText(/프로젝트 추가/)).toBeNull();
  await user.clear(input);
  await user.type(input,'#Review ');
  expect(fetch).not.toHaveBeenCalled();
  await user.click(screen.getByRole('button',{name:/‘Review’ 프로젝트 추가/}));
  expect(fetch).toHaveBeenCalledWith('/api/classifications',expect.objectContaining({
    body:JSON.stringify({kind:'project',name:'Review'})}));
  expect(onChange).not.toHaveBeenCalled();
  localStorage.removeItem('onavi.filters.project');
});

test('typing a hidden type offers restore and does not register a duplicate',async()=>{
  const {TagFilter}=await import('./TagPicker');
  const user=userEvent.setup();
  const act=vi.fn();
  render(<TagFilter labels={[tag]} selected={[]} act={act}/>);
  await user.click(screen.getByLabelText('업무 유형 검색 및 관리'));
  await user.click(screen.getByLabelText('Review 보관'));
  const input=screen.getByRole('searchbox');
  await user.type(input,'review');
  expect(screen.queryByText(/업무 유형 추가/)).toBeNull();
  await user.click(screen.getByText('보관한 ‘Review’ 복원'));
  expect(screen.getByLabelText('Review 보관')).toBeTruthy();
  expect(act).not.toHaveBeenCalled();
  await user.clear(input);
  await user.type(input,'신규 회의');
  expect(screen.getByText('‘신규 회의’ 업무 유형 추가')).toBeTruthy();
  localStorage.removeItem('onavi.filters.tag');
});
