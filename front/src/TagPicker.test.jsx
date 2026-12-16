// @vitest-environment jsdom
import React,{useState} from 'react';
import {render,screen,cleanup} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {test,expect,afterEach} from 'vitest';
import TagPicker,{matchesTags} from './TagPicker';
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
