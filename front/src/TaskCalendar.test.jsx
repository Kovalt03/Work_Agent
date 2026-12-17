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
  const tasks=[1,2,3,4].map(id=>({id,content:'업무 '+id,priority:'P2',status:'todo',due_at:id===4?null:month.toISOString()}));
  render(<TaskCalendar {...{tasks,month,setMonth,onOpen,onAdd}}/>);
  await user.click(screen.getByRole('button',{name:'다음 달'}));
  expect(dateValue(setMonth.mock.calls[0][0])).toBe('2026-01-01');
  await user.click(screen.getByText('+1건 더보기'));
  await user.click(within(screen.getByRole('dialog')).getByText('업무 3'));
  expect(onOpen).toHaveBeenCalledWith(3);
  await user.click(screen.getByText('마감 미정 1건'));
  await user.click(screen.getByText('업무 4'));
  expect(onOpen).toHaveBeenCalledWith(4);
  await user.click(screen.getByRole('button',{name:/12월 31일.*마감 3건/}));
  await user.click(screen.getByText('이 날짜에 업무 추가'));
  expect(onAdd).toHaveBeenCalledWith(month);
});
