// @vitest-environment jsdom
import React from 'react';
import {afterEach,test,vi,expect} from 'vitest';
import {cleanup,render,screen} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import Classifications from './Classifications';

afterEach(()=>{cleanup();vi.unstubAllGlobals();});
const project={id:'p',kind:'project',name:'올리브영'};
const tag={id:'t',kind:'tag',name:'Review'};
function setup(labels=[]){
  vi.stubGlobal('fetch',vi.fn(async()=>({ok:true,json:async()=>({})})));
  render(<Classifications task={{id:'1',labels}} catalog={{labels:[tag,project],suggestions:[]}}
    act={async fn=>{await fn();return true;}}/>);
  return userEvent.setup();
}

test('search both kinds, exclude assigned labels, attach via keyboard and detach via chip',async()=>{
  const user=setup([project]);
  await user.click(screen.getByRole('combobox'));
  expect(screen.getAllByRole('option')).toHaveLength(1);
  await user.keyboard('#rev{Enter}');
  expect(fetch).toHaveBeenCalledWith('/api/tasks/1/classifications',expect.objectContaining({
    method:'POST',body:JSON.stringify({kind:'tag',name:'Review'})}));
  await user.click(screen.getByRole('button',{name:'프로젝트 올리브영 해제'}));
  expect(fetch).toHaveBeenCalledWith('/api/tasks/1/classifications/p',expect.objectContaining({method:'DELETE'}));
});

test('new names require explicit kind selection and Escape closes results',async()=>{
  const user=setup();
  await user.type(screen.getByRole('combobox'),'기획{Enter}{Escape}');
  expect(screen.queryByRole('listbox')).toBeNull();
  expect(fetch).not.toHaveBeenCalled();
  await user.click(screen.getByRole('combobox'));
  await user.click(screen.getByRole('option',{name:/프로젝트 기획/}));
  expect(fetch).toHaveBeenCalledWith('/api/tasks/1/classifications',expect.objectContaining({
    body:JSON.stringify({kind:'project',name:'기획'})}));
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

test('board registration rejects same-kind duplicates but allows a distinct kind',async()=>{
  const {AddLabel}=await import('./TagPicker');
  const user=userEvent.setup();
  const act=vi.fn(async fn=>{await fn();return true;});
  vi.stubGlobal('fetch',vi.fn(async()=>({ok:true,json:async()=>({})})));
  render(<AddLabel kind="project" labels={[project,tag]} act={act}/>);
  await user.click(screen.getByText('프로젝트 추가'));
  const input=screen.getByLabelText('새 프로젝트 이름');
  await user.type(input,'#올리브영 ');
  expect(screen.getByText('프로젝트 등록').disabled).toBe(true);
  await user.clear(input);
  await user.type(input,'Review{Enter}');
  expect(fetch).toHaveBeenCalledWith('/api/classifications',expect.objectContaining({
    body:JSON.stringify({kind:'project',name:'Review'})}));
});
