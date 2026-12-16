// @vitest-environment jsdom
import React from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import userEvent from '@testing-library/user-event';
import TaskWorkspace, {sortTasks} from './TaskWorkspace';
afterEach(cleanup);
const tasks=[{id:'a',mail_id:'m1',priority:'P2',due_at:null,content:'검토',status:'todo'}, {id:'b',mail_id:'m2',priority:'P0',due_at:'2026-12-13T00:00:00Z',content:'장애',status:'waiting'}, {id:'c',mail_id:'m3',priority:'P1',due_at:'2026-12-12T00:00:00Z',content:'회신',status:'todo'}];
const mails=[{id:'m1',received_at:'2026-12-11T10:00:00+09:00'},{id:'m2',received_at:'2026-12-11T00:00:00Z'}];
test('sorts by priority, due date and actual mail received timestamp with missing values last',()=>{
  const ids=order=>sortTasks(tasks,mails,order).map(t=>t.id);
  expect(ids('priority')).toEqual(['b','c','a']);
  expect(ids('due')).toEqual(['c','b','a']);
  expect(ids('received-desc')).toEqual(['a','b','c']);
  expect(ids('received-asc')).toEqual(['b','a','c']);
  expect(tasks.map(t=>t.id)).toEqual(['a','b','c']);
  expect(sortTasks([{id:'a',completed_at:null},{id:'b',completed_at:'2026-12-12'},{id:'c',completed_at:'2026-12-13'}],[],'completed').map(t=>t.id)).toEqual(['c','b','a']);
});
test('sidebar selects a different task and keeps detail available when filtered out',async()=>{
  const onSelect=vi.fn();
  render(<TaskWorkspace tasks={[tasks[1]]} allTasks={tasks} activeId="a" onSelect={onSelect} query="" setQuery={()=>{}} order="priority" setOrder={()=>{}}><p>검토 업무 상세</p></TaskWorkspace>);
  expect(screen.getByText('검토 업무 상세')).toBeTruthy();
  await userEvent.click(screen.getByRole('button',{name:/장애/}));
  expect(onSelect).toHaveBeenCalledWith('b');
});
