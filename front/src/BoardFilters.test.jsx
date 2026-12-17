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
  expect(ids(rows,'today')).toEqual(['0','1']);
  expect(ids(rows,'7d')).toEqual(['0','1','2']);
  expect(ids(rows,'undated')).toEqual(['7']);
  expect(toggleFilter(['today','urgent'],'7d')).toEqual(['urgent','7d']);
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
  expect(filterBoard(rows,['urgent','overdue','comments']).counts).toMatchObject({today:2,overdue:1});
  expect(ids(rows,'urgent','comments','manual','noProject')).toEqual(['0']);
  expect(ids(rows,'mail','noTag')).toEqual(['1']);
  expect(ids(rows,'urgent','mail','manual')).toEqual(['0','1']);
});

test('rolling windows include overdue work and their exact upper bound',()=>{
  for(const [id,hours] of [['6h',6],['1d',24],['3d',72],['7d',168]]){
    const end=now.getTime()+hours*3600000;
    const rows=prepare([{due_at:at(1)},{due_at:now.toISOString()},
      {due_at:new Date(end).toISOString(),status:'waiting'},
      {due_at:new Date(end+1).toISOString()},{},{due_at:at(15),status:'done'},
      {due_at:at(15),status:'cancelled'}]);
    expect(ids(rows,id)).toEqual(['0','1','2']);
    expect(toggleFilter(['overdue','urgent'],id)).toEqual(['urgent',id]);
  }
});

test('custom local cutoff includes the whole day or specified minute and respects other filters',()=>{
  const rows=prepare([{due_at:at(25)},{due_at:new Date(2027,0,1,11,59,59,999).toISOString()},
    {due_at:new Date(2027,0,1,12).toISOString(),priority:'P1'},
    {due_at:new Date(2027,0,1,23,59,59,999).toISOString()},
    {due_at:new Date(2027,0,2).toISOString()},{},{due_at:at(26),status:'done'}]);
  const date='until:2027-01-01', minute=date+'T11:59';
  expect(ids(rows,date)).toEqual(['0','1','2','3']);
  expect(ids(rows,minute)).toEqual(['0','1']);
  expect(ids(rows,date,'P1')).toEqual(['2']);
  expect(ids(rows,'until:2026-12-24')).toEqual([]);
  expect(filterBoard(rows,[minute]).counts.overdue).toBe(1);
  expect(toggleFilter(['urgent',date],'undated')).toEqual(['urgent','undated']);
});
