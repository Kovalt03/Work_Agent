// @vitest-environment jsdom
import React from 'react';
import {test,expect,afterEach,vi} from 'vitest';
import {render,cleanup,screen,within} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import TaskCalendar,{monthDays} from './TaskCalendar';
import {dateValue} from './Boards';

afterEach(cleanup);

test('calendar covers whole Monday weeks including leap days and adjacent years',()=>{
  const feb=monthDays(new Date(2024,1,29));
  expect(dateValue(feb[0])).toBe('2024-01-29');
  expect(dateValue(feb.at(-1))).toBe('2024-03-03');
  expect(dateValue(feb[31])).toBe('2024-02-29');
  const dec=monthDays(new Date(2024,11,31));
  expect(dec).toHaveLength(42);
  expect(dateValue(dec.at(-1))).toBe('2025-01-05');
});

test('local midnight, extra tasks, undated cards, and adding on a date',async()=>{
  const user=userEvent.setup(),onOpen=vi.fn(),onAdd=vi.fn(),setMonth=vi.fn();
  const month=new Date(2025,11,31);
  const tasks=[1,2,3,5,6,4].map(id=>({id,content:'업무 '+id,priority:'P2',status:'todo',due_at:id===4?null:month.toISOString()}));
  render(<TaskCalendar {...{tasks,month,setMonth,onOpen,onAdd}}/>);
  await user.click(screen.getByRole('button',{name:'다음 달'}));
  expect(dateValue(setMonth.mock.calls[0][0])).toBe('2026-01-01');
  expect(screen.getByText('업무 5')).toBeTruthy();
  expect(screen.queryByText('업무 6')).toBeNull();
  await user.click(screen.getByText('+1건 더보기'));
  await user.click(within(screen.getByRole('dialog')).getByText('업무 6'));
  expect(onOpen).toHaveBeenCalledWith(6);
  await user.click(screen.getByText('마감 미정 1건'));
  await user.click(screen.getByText('업무 4'));
  expect(onOpen).toHaveBeenCalledWith(4);
  await user.click(screen.getByRole('button',{name:/12월 31일.*마감 5건/}));
  await user.click(screen.getByText('이 날짜에 업무 추가'));
  expect(onAdd).toHaveBeenCalledWith(month);
});

test('calendar switches date field and orders events by that field, including missing starts',async()=>{
  const month=new Date(2026,5,1);
  const at=(day,hour)=>new Date(2026,5,day,hour).toISOString();
  const tasks=[
    {id:'1',content:'가',status:'todo',created_at:at(1,13),due_at:at(2,9)},
    {id:'2',content:'나',status:'in_progress',created_at:at(1,10),started_at:at(3,11),due_at:at(4,15)}
  ];
  function Calendar(){
    const [field,setField]=React.useState('due_at');
    return <TaskCalendar {...{month,tasks,field,setField}}/>;
  }
  const user=userEvent.setup();
  render(<Calendar/>);
  expect(screen.getByLabelText(/2일.*마감 1건/)).toBeTruthy();
  await user.click(screen.getByRole('button',{name:'생성'}));
  await user.click(screen.getByLabelText(/1일.*생성 2건/));
  const dialog=within(screen.getByRole('dialog'));
  expect(dialog.getAllByRole('time').map(el=>el.textContent)).toEqual(['10:00','13:00']);
  expect(dialog.queryByText('이 날짜에 업무 추가')).toBeNull();
  await user.keyboard('{Escape}');
  await user.click(screen.getByRole('button',{name:'시작'}));
  expect(screen.getByLabelText(/3일.*시작 1건/)).toBeTruthy();
  await user.click(screen.getByText('시작 기록 없음 1건'));
  expect(within(screen.getByRole('dialog')).getByText('가')).toBeTruthy();
});
