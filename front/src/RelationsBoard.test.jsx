// @vitest-environment jsdom
import React from 'react';
import {render,screen,cleanup,within} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {test,expect,vi,afterEach} from 'vitest';
import RelationsBoard from './RelationsBoard';
import {api} from './api';
vi.mock('./api',()=>({api:vi.fn()}));
afterEach(()=>{cleanup();vi.clearAllMocks();});
const tasks=[{id:'a',content:'견적 작성',priority:'P0',status:'todo',version:1},{id:'b',content:'계약 검토',priority:'P1',status:'waiting',version:2}];
function mount(){
 const onOpen=vi.fn();
 render(<RelationsBoard tasks={tasks} allTasks={tasks} links={[]} sortOrder="priority" setSortOrder={()=>{}} onOpen={onOpen} renderDetail={()=>null} act={async(fn)=>{try{await fn();return true;}catch{return false;}}} Modal={({title,children})=><section role="dialog" aria-label={title}>{children}</section>}/>);
 return onOpen;
}
async function selectBoth(user){await user.click(screen.getByLabelText('견적 작성 선택'));await user.click(screen.getByLabelText('계약 검토 선택'));}
test('selection is independent of opening details and saves directed links',async()=>{
 const user=userEvent.setup(),onOpen=mount();await selectBoth(user);
 expect(onOpen).not.toHaveBeenCalled();
 await user.click(screen.getByRole('button',{name:'업무 연결'}));
 await user.click(screen.getByLabelText('선행·후속'));
 await user.click(screen.getByRole('button',{name:'순서 바꾸기'}));
 await user.click(screen.getByRole('button',{name:'연결 저장'}));
 expect(api).toHaveBeenCalledWith('/task-links',expect.objectContaining({body:{source_id:'b',target_id:'a',kind:'sequence',versions:{a:1,b:2}}}));
});
test('merge previews before committing and editing invalidates preview',async()=>{
 api.mockResolvedValue({mail_count:2,note_count:3,task_count:2,review_workflows:1});
 const user=userEvent.setup();mount();await selectBoth(user);
 await user.click(screen.getByRole('button',{name:'중복 업무 병합'}));
 await user.click(screen.getByRole('button',{name:'병합 결과 확인'}));
 expect(api.mock.calls.map(c=>c[0])).toEqual(['/task-merges/preview']);
 await user.selectOptions(screen.getByLabelText('병합 후 상태'),'in_progress');
 expect(screen.queryByRole('button',{name:'확인하고 병합'})).toBeNull();
 await user.click(screen.getByRole('button',{name:'병합 결과 확인'}));
 await user.click(screen.getByRole('button',{name:'확인하고 병합'}));
 expect(api).toHaveBeenLastCalledWith('/task-merges',expect.objectContaining({body:expect.objectContaining({status:'in_progress',primary_id:'a'})}));
});
test('link rejection stays visible inside dialog',async()=>{
 api.mockRejectedValue(new Error('순환 관계가 생깁니다.'));
 const user=userEvent.setup();mount();await selectBoth(user);
 await user.click(screen.getByRole('button',{name:'업무 연결'}));
 await user.click(screen.getByRole('button',{name:'연결 저장'}));
 expect(await within(screen.getByRole('dialog')).findByRole('alert')).toBeTruthy();
});
