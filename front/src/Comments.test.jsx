// @vitest-environment jsdom
import React from 'react';
import {afterEach,expect,test,vi} from 'vitest';
import {cleanup,render,screen,within} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import Comments,{displayName} from './Comments';

afterEach(()=>{cleanup();vi.unstubAllGlobals();localStorage.removeItem('onavi-name');});

test('comments use the local display name, edit text only and confirm before deletion',async()=>{
  const user=userEvent.setup();
  const requests=[];
  const item={id:'c1',author:'작성자',content:'첫 댓글',created_at:'2026-01-01T01:00:00Z'};
  vi.stubGlobal('fetch',vi.fn(async(path,options)=>{
    const body=options.body && JSON.parse(options.body);
    if(options.method)requests.push([options.method,path,body]);
    return {ok:true,json:async()=>options.method?{...item,...body,edited_at:item.created_at}:{items:[item]}};
  }));
  const act=async action=>{await action();return true;};
  function Panel(){
    const [author,setAuthor]=React.useState(displayName);
    return <Comments task={{id:'a',comment_count:1}} {...{author,setAuthor,act}}/>;
  }
  render(<Panel/>);
  await screen.findByText('첫 댓글');
  expect(screen.getAllByRole('textbox')).toHaveLength(1);
  await user.click(screen.getByLabelText('댓글 표시 이름 변경'));
  await user.clear(screen.getByLabelText('표시 이름'));
  await user.type(screen.getByLabelText('표시 이름'),'민수');
  await user.click(screen.getByText('저장'));
  expect(displayName()).toBe('민수');
  await user.type(screen.getByLabelText('댓글'),'확인했습니다');
  await user.click(screen.getByText('등록'));
  await user.click(screen.getByLabelText('댓글 수정'));
  await user.type(screen.getByLabelText('댓글 수정 내용'),' 변경');
  await user.click(screen.getByText('댓글 저장'));
  expect(await screen.findByText('첫 댓글 변경')).toBeTruthy();
  expect(screen.getByText('작성자')).toBeTruthy();
  await user.click(screen.getByLabelText('댓글 삭제'));
  await user.click(screen.getByText('취소'));
  expect(requests).toHaveLength(2);
  await user.click(screen.getByLabelText('댓글 삭제'));
  await user.click(within(screen.getByRole('dialog')).getByText('삭제'));
  expect(requests).toEqual([
    ['POST','/api/tasks/a/comments',{author:'민수',content:'확인했습니다'}],
    ['PATCH','/api/tasks/a/comments/c1',{content:'첫 댓글 변경'}],
    ['DELETE','/api/tasks/a/comments/c1',undefined],
  ]);
});
