import {expect,test} from 'vitest';
import {prepareTasks,filterBoard,toggleFilter} from './BoardFilters';

const now=new Date(2026,11,28,12);
const task={status:'todo',labels:[],comments:[],priority:'P2'};
const at=(day,hour=0)=>new Date(2026,11,day,hour).toISOString();
function prepare(rows,data={}){
  const tasks=rows.map((row,i)=>({...task,id:String(i),...row}));
  return prepareTasks(tasks,{tasks,mails:[],workflows:[],...data},now);
}
const ids=(rows,...filters)=>filterBoard(rows,filters).items.map(t=>t.id);

test('deadline buckets use local midnight, cross years, and omit terminal tasks',()=>{
  const rows=prepare([{due_at:at(28,11)},{due_at:at(28,12)},{due_at:at(29)},{due_at:at(35,23)},
    {due_at:at(36)},{due_at:at(26),status:'done'},{status:'cancelled'},{}]);
  expect(ids(rows,'overdue')).toEqual(['0']);
  expect(ids(rows,'today')).toEqual(['1']);
  expect(ids(rows,'soon')).toEqual(['2','3']);
  expect(ids(rows,'undated')).toEqual(['7']);
  expect(toggleFilter(['today','urgent'],'soon')).toEqual(['urgent','soon']);
});

test('reply actions follow explicit links including merged tasks and ignore removed links',()=>{
  const rows=prepare([{}, {}, {merged_into:'0'}],{workflows:[
    {status:'waiting_user',items:[{task_id:'1'}],linked_task_ids:[]},
    {status:'sent',items:[{task_id:'1'}]},
    {status:'draft_ready',mail_id:'m',linked_task_ids:['2']},
  ],mails:[{id:'m',subject:'검토',sender:{email:'A@B.test'}}]});
  expect(ids(rows,'reply')).toEqual(['0']);
  expect(rows[0].searchText).toContain('a@b.test');
  expect(rows[0].searchText).toContain('검토');
});

test('counts preview the other deadline choice while respecting combined filters',()=>{
  const rows=prepare([{priority:'P1',due_at:at(28,15),comments:[{}]},
    {priority:'P0',due_at:at(27),comments:[{}],mail_id:'a'},
    {due_at:at(28,16)},{priority:'P0',status:'done'}]);
  expect(filterBoard(rows,['urgent','overdue','comments']).counts).toMatchObject({today:1,overdue:1});
  expect(ids(rows,'urgent','comments','manual','noProject')).toEqual(['0']);
  expect(ids(rows,'mail','noTag')).toEqual(['1']);
  expect(ids(rows,'urgent','mail','manual')).toEqual(['0','1']);
});
