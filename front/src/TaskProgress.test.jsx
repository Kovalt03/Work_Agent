// @vitest-environment jsdom
import React from 'react';
import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, render, screen, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { TaskCard, TaskActivity, TaskStatusSummary, matchesTask } from './TaskProgress';

const task = {id:'t1',content:'장애 복구',status:'todo',version:1,priority:'P0',created_at:'2026-12-11T00:00:00Z',extraction:{work_category:'운영',estimated_duration:30},priority_result:{quick_win:false,human_readable_reason:'장애 대응'}};
afterEach(()=>{cleanup();vi.unstubAllGlobals();});

test('card starts, completes and reopens without opening details',async()=>{
  const user=userEvent.setup();
  const onStatus=vi.fn(),onOpen=vi.fn();
  const {rerender}=render(<TaskCard task={task} onStatus={onStatus} onOpen={onOpen}/>);
  await user.click(screen.getByRole('button',{name:'시작'}));
  expect(onStatus).toHaveBeenLastCalledWith('in_progress');expect(onOpen).not.toHaveBeenCalled();
  rerender(<TaskCard task={{...task,status:'in_progress'}} onStatus={onStatus} onOpen={onOpen}/>);
  await user.click(screen.getByRole('button',{name:'완료 처리'}));expect(onStatus).toHaveBeenLastCalledWith('done');
  rerender(<TaskCard task={{...task,status:'done',completed_at:'2026-12-11T01:00:00Z'}} onStatus={onStatus} onOpen={onOpen}/>);
  await user.click(screen.getByRole('button',{name:'다시 진행'}));expect(onStatus).toHaveBeenLastCalledWith('in_progress');
  await user.click(screen.getByRole('button',{name:'장애 복구 상세 보기'}));expect(onOpen).toHaveBeenCalledTimes(1);
});

test('locked send and real task status remain distinct from reply status',()=>{
  const {rerender}=render(<TaskCard task={task} workflow={{status:'draft_ready'}} onStatus={vi.fn()} onOpen={vi.fn()}/>);
  expect(screen.getByText('초안 승인 대기')).toBeTruthy();
  expect(screen.getByRole('combobox').value).toBe('todo');
  rerender(<TaskCard task={task} workflow={{status:'sending'}} onStatus={vi.fn()} onOpen={vi.fn()}/>);
  expect(screen.getByRole('combobox').disabled).toBe(true);
  expect(screen.getByRole('button',{name:'시작'}).disabled).toBe(true);
});

test('completion summary excludes cancelled tasks and status filters are exact',async()=>{
  const user=userEvent.setup(),onFilter=vi.fn();
  render(<TaskStatusSummary tasks={[task,{...task,id:'t2',status:'done'},{...task,id:'t3',status:'cancelled'}]} onFilter={onFilter}/>);
  expect(screen.getByRole('progressbar').getAttribute('aria-valuenow')).toBe('50');
  await user.click(screen.getByRole('button',{name:'완료 1'}));expect(onFilter).toHaveBeenCalledWith('done');
  expect(matchesTask({...task,description:'Project Alpha'},'all',' alpha ')).toBe(true);
  expect(matchesTask(task,'in_progress','')).toBe(false);
  expect(matchesTask({...task,status:'waiting'},'waiting','복구')).toBe(true);
  expect(matchesTask({...task,status:'done'},'open','')).toBe(false);
});

test('progress note is appended and preserves displayed status history',async()=>{
  const user=userEvent.setup();
  const fetch=vi.fn(async(url,options)=>({ok:true,json:async()=> options?.method==='POST'
    ? {id:'n1',kind:'note',content:JSON.parse(options.body).content,created_at:'2026-12-11T02:00:00Z'}
    : {timing:{work_seconds:5400,elapsed_seconds:7200},items:[{id:'c1',kind:'change',before:{status:'todo'},after:{status:'in_progress'},created_at:'2026-12-11T01:00:00Z'}]}}));
  vi.stubGlobal('fetch',fetch);
  const act=async(fn)=>{await fn();return true;};
  render(<TaskActivity task={task} act={act}/>);
  await screen.findByText('할 일 → 진행 중');
  expect(screen.getByText('1시간 30분')).toBeTruthy();
  await user.type(screen.getByLabelText('진행 메모'),'검토 완료{Enter}{Enter}승인 회신을 기다리는 중');
  await user.click(screen.getByRole('button',{name:'메모 추가'}));
  expect((await screen.findByText(/승인 회신을 기다리는 중/)).textContent).toBe('검토 완료\n\n승인 회신을 기다리는 중');
  expect(screen.getByText('할 일 → 진행 중')).toBeTruthy();
  await waitFor(()=>expect(screen.getByLabelText('진행 메모').value).toBe(''));
  expect(fetch.mock.calls.filter(([,options])=>options?.method==='POST')).toHaveLength(1);
});

test('backlog with no eligible work does not report zero durations or deadline rates',async()=>{
  const {ArchiveStats}=await import('./WorkTime');
  render(<ArchiveStats count={2} stats={{tracked:0,deadlines:0,on_time:0,priorities:{P2:2},missing:{started_at:2,due_at:1}}}/>);
  expect(screen.getByText('전체 완료 2건')).toBeTruthy();
  expect(screen.getByText('P2 2건')).toBeTruthy();
  expect(screen.getByText(/통계 대상 0건 · 제외 2건/)).toBeTruthy();
  expect(screen.getByText(/시작 기록 없음 2건 · 마감 없음 1건/)).toBeTruthy();
  expect(screen.queryByText('기한 준수율')).toBeNull();
  expect(screen.queryByText('평균 작업 시간')).toBeNull();
});
