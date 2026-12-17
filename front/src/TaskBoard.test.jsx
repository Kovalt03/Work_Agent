// @vitest-environment jsdom
import React from 'react';
import {render, screen, fireEvent, within, cleanup} from '@testing-library/react';
import {test, expect, vi, afterEach} from 'vitest';
import {Kanban} from './TaskBoard';
import {matchesTask} from './TaskProgress';

afterEach(cleanup);
const tasks = ['todo','in_progress','waiting','done','cancelled'].map(status =>
  ({id:status, content:'업무 '+status, status, priority:'P1'}));

test('board keeps completed tasks, groups waiting tasks and omits exclusions', () => {
  render(<Kanban tasks={tasks.filter(t => matchesTask(t,'board',''))} canMove={()=>true}/>);
  const lane = name => within(screen.getByRole('region',{name}));
  expect(lane('할 일').getAllByRole('article')).toHaveLength(1);
  expect(lane('진행 중').getAllByRole('article')).toHaveLength(2);
  expect(lane('완료').getByText('업무 done')).toBeTruthy();
  expect(screen.queryByText('업무 cancelled')).toBeNull();
});

test('drag and status menu request moves and locked cards stay disabled', () => {
  const move = vi.fn();
  render(<Kanban tasks={tasks} canMove={t=>t.status!=='waiting'} onMove={move}/>);
  const dataTransfer = {setData:vi.fn()};
  fireEvent.dragStart(screen.getByText('업무 todo').closest('article'),{dataTransfer});
  fireEvent.drop(screen.getByRole('region',{name:'진행 중'}),{dataTransfer});
  expect(move).toHaveBeenCalledWith(tasks[0],'in_progress');
  fireEvent.change(screen.getByLabelText('업무 done 상태 변경'),{target:{value:'todo'}});
  expect(move).toHaveBeenCalledWith(tasks[3],'todo');
  expect(screen.getByLabelText('업무 waiting 상태 변경').disabled).toBe(true);
});

test('same lane changes priority only, including empty levels, while crossing lanes changes status only', () => {
  const move = vi.fn(), priority = vi.fn();
  const other = {...tasks[0], id:'second', content:'다른 업무', priority:'P3'};
  render(<Kanban tasks={[...tasks,other]} canMove={()=>true} onMove={move} onPriority={priority}/>);
  const source = screen.getByText('업무 todo').closest('article');
  function drop(target) {
    const dataTransfer = {setData:vi.fn()};
    fireEvent.dragStart(source,{dataTransfer});
    fireEvent.dragOver(target,{dataTransfer});
    fireEvent.drop(target,{dataTransfer});
  }
  const todo = within(screen.getByRole('region',{name:'할 일'}));
  drop(todo.getByText('P0'));
  expect(priority).toHaveBeenCalledWith(tasks[0],'P0');
  drop(screen.getByText('다른 업무'));
  expect(priority).toHaveBeenCalledWith(tasks[0],'P3','second','before');
  drop(source);
  expect(move).not.toHaveBeenCalled();
  drop(within(screen.getByRole('region',{name:'완료'})).getByText('P0'));
  expect(move).toHaveBeenCalledWith(tasks[0],'done');
  expect(priority).toHaveBeenCalledTimes(2);
});

test('same level drop places the source below the target midpoint',()=>{
  const priority=vi.fn();
  const next={...tasks[0],id:'next',content:'두번째'};
  render(<Kanban tasks={[tasks[0],next]} canMove={()=>true} onPriority={priority}/>);
  const source=screen.getByText('업무 todo').closest('article');
  const target=screen.getByText('두번째').closest('article');
  target.getBoundingClientRect=()=>({top:30,height:100});
  fireEvent.dragStart(source,{dataTransfer:{setData:vi.fn()}});
  fireEvent(target,new MouseEvent('drop',{bubbles:true,clientY:100}));
  expect(priority).toHaveBeenCalledWith(tasks[0],'P1','next','after');
});

test('wheel chooses priority and position and only applies on save',async()=>{
  const {default:TaskOrder,orderedTasks}=await import('./TaskOrder');
  const save=vi.fn();
  const rows=orderedTasks([tasks[0],{...tasks[0],id:'other',priority:'P2'}]);
  render(<TaskOrder task={rows[0]} tasks={rows} save={save}/>);
  fireEvent.wheel(screen.getByLabelText('우선순위 구간'),{deltaY:100});
  fireEvent.wheel(screen.getByText('P2 · 1 / 2'),{deltaY:100});
  expect(screen.getByText('P2 · 2 / 2')).toBeTruthy();
  expect(save).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('순서 저장'));
  expect(save).toHaveBeenCalledWith(rows[0],'P2','other','after');
});

test('inline arrows use peers in the same group and priority changes target the top',()=>{
  const priority=vi.fn(), arrange=vi.fn();
  const other={...tasks[0],id:'other',content:'다음 업무',place:2};
  const lower={...other,id:'third',content:'다른 구간',priority:'P2',place:1};
  render(<Kanban tasks={[{...tasks[0],place:1},other,lower]} onArrange={arrange} onPriority={priority} canMove={()=>true}/>);
  fireEvent.click(screen.getByLabelText('다음 업무 한 칸 위로'));
  expect(priority).toHaveBeenCalledWith(other,'P1','todo','before');
  expect(screen.getByLabelText('다음 업무 한 칸 아래로').disabled).toBe(true);
  expect(screen.getByLabelText('다른 구간 한 칸 위로').disabled).toBe(true);
  fireEvent.change(screen.getByLabelText('다음 업무 우선순위 변경'),{target:{value:'P3'}});
  expect(priority).toHaveBeenCalledWith(other,'P3',undefined,'before');
  expect(arrange).not.toHaveBeenCalled();
});

test('card links open the matching mail and comments independently of status changes',()=>{
  const onMail=vi.fn(),onComments=vi.fn(),onMove=vi.fn();
  const task={...tasks[0],mail_id:'m1',comments:[{id:'c1'}]};
  render(<Kanban tasks={[task]} canMove={()=>true} onMail={onMail} onComments={onComments} onMove={onMove}/>);
  expect(screen.getByText('마감 미정')).toBeTruthy();
  fireEvent.click(screen.getByRole('button',{name:/원본 메일 보기/}));
  expect(onMail).toHaveBeenCalledWith('m1');
  fireEvent.click(screen.getByRole('button',{name:/댓글 1개 보기/}));
  expect(onComments).toHaveBeenCalledWith(task.id);
  expect(onMove).not.toHaveBeenCalled();
});

test('date and priority sections fold independently and filters reveal matches',()=>{
  const items=[tasks[0],{...tasks[3],completed_at:'2001-03-20T01:00:00Z'}];
  const renderBoard=searching=><Kanban tasks={items} searching={searching} canMove={()=>true}/>;
  const view=render(renderBoard(false));
  expect(screen.queryByText('업무 done')).toBeNull();
  fireEvent.click(screen.getByRole('button',{name:/이전 완료/}));
  expect(screen.getByText('업무 done')).toBeTruthy();
  fireEvent.click(screen.getByRole('button',{name:/높음/}));
  expect(screen.queryByText('업무 todo')).toBeNull();
  view.rerender(renderBoard(true));
  expect(screen.getByText('업무 todo')).toBeTruthy();
  view.rerender(renderBoard(false));
  expect(screen.queryByText('업무 todo')).toBeNull();
});
