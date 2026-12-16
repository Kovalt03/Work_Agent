// @vitest-environment jsdom
import React,{useState} from 'react';
import {render,screen,cleanup} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {test,expect,afterEach} from 'vitest';
import TagPicker,{matchesTags, TagFilter} from './TagPicker';
afterEach(cleanup);
const labels=[{id:'p',name:'플젝1'},{id:'m',name:'회의'},{id:'x',name:'기타'}];
test('search preserves multiple selections and supports all/any filtering',async()=>{
 function Harness(){const [selected,setSelected]=useState([]);return <TagPicker labels={labels} selected={selected} onChange={setSelected}/>;}
 const user=userEvent.setup();render(<Harness/>);
 await user.click(screen.getByText('태그 선택 · 0개 선택'));
 await user.click(screen.getByLabelText('플젝1'));
 await user.type(screen.getByLabelText('태그 선택 검색'),'회의');
 await user.click(screen.getByLabelText('회의'));
 expect(screen.getByText('선택: 플젝1, 회의')).toBeTruthy();
 expect(matchesTags([labels[0]],['p','m'],'all')).toBe(false);
 expect(matchesTags([labels[0]],['p','m'],'any')).toBe(true);
 expect(matchesTags(labels,['p','m'],'all')).toBe(true);
 await user.clear(screen.getByLabelText('태그 선택 검색'));
 expect(screen.getByLabelText('플젝1').checked).toBe(true);
});

test('board tag buttons toggle independently and switch between AND and OR', async () => {
  function Board() {
    const [selected, setSelected] = useState([]);
    const [mode, setMode] = useState('all');
    return <TagFilter labels={labels} selected={selected} onChange={setSelected}
      mode={mode} onModeChange={setMode}/>;
  }
  const user = userEvent.setup();
  render(<Board/>);
  const project = screen.getByRole('button', {name:'플젝1'});
  const mode = screen.getByRole('switch');
  await user.click(project);
  await user.type(screen.getByRole('searchbox'), '회의');
  await user.click(screen.getByRole('button', {name:'회의'}));
  expect(screen.getAllByRole('button', {pressed:true})).toHaveLength(2);
  expect(mode.getAttribute('aria-checked')).toBe('true');
  await user.click(mode);
  expect(screen.getByText('하나라도 포함')).toBeTruthy();
  await user.click(mode);
  expect(screen.getByText('모두 포함')).toBeTruthy();
  await user.click(project);
  expect(screen.getByRole('button', {pressed:true}).textContent).toContain('회의');
  await user.click(screen.getByText('태그 선택 해제'));
  expect(screen.queryByRole('button', {pressed:true})).toBeNull();
});
