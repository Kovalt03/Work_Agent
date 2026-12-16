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
