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
  expect(lane('To Do').getAllByRole('button')).toHaveLength(1);
  expect(lane('In Progress').getAllByRole('button')).toHaveLength(2);
  expect(lane('Done').getByText('업무 done')).toBeTruthy();
  expect(screen.queryByText('업무 cancelled')).toBeNull();
});

test('drag and status menu request moves and locked cards stay disabled', () => {
  const move = vi.fn();
  render(<Kanban tasks={tasks} canMove={t=>t.status!=='waiting'} onMove={move}/>);
  const dataTransfer = {setData:vi.fn()};
  fireEvent.dragStart(screen.getByText('업무 todo').closest('article'),{dataTransfer});
  fireEvent.drop(screen.getByRole('region',{name:'In Progress'}),{dataTransfer});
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
  const todo = within(screen.getByRole('region',{name:'To Do'}));
  drop(todo.getByText('P0'));
  expect(priority).toHaveBeenCalledWith(tasks[0],'P0');
  drop(screen.getByText('다른 업무'));
  expect(priority).toHaveBeenCalledWith(tasks[0],'P3');
  drop(source);
  expect(move).not.toHaveBeenCalled();
  drop(within(screen.getByRole('region',{name:'Done'})).getByText('P0'));
  expect(move).toHaveBeenCalledWith(tasks[0],'done');
  expect(priority).toHaveBeenCalledTimes(2);
});
