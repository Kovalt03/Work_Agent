import {afterEach,expect,test,vi} from 'vitest';
import {fetchChanges,classificationIndex} from './boardData';

afterEach(()=>vi.unstubAllGlobals());

test('idle polls check versions only, then apply task deltas without fetching unrelated resources',async()=>{
  const versions={board:5,workflows:1,classification:1,notifications:1,mails:1,deliveries:1};
  const previous={versions,cursor:5,tasks:[{id:'keep'},{id:'edit'},{id:'remove'}]};
  const fetch=vi.fn();
  const respond=value=>fetch.mockResolvedValueOnce({ok:true,json:async()=>value});
  vi.stubGlobal('fetch',fetch);
  respond(versions);
  expect(await fetchChanges(previous)).toBe(previous);
  expect(fetch).toHaveBeenCalledTimes(1);
  respond({...versions,board:7});
  respond({delta:true,revision:7,items:[{id:'edit',comment_count:1}],removed:['remove'],archive_count:1,boards:[]});
  const result=await fetchChanges(previous);
  expect(result.tasks).toEqual([{id:'keep'},{id:'edit',comment_count:1}]);
  expect(result.cursor).toBe(7);
  expect(fetch.mock.calls.map(([url])=>url)).toEqual(['/api/versions','/api/versions','/api/board-feed?since=5']);
});

test('cards show projects before types and keep the order within each kind',()=>{
  const labels=['tag','project','tag','project'].map((kind,id)=>({id,kind}));
  const assignments=labels.map(({id})=>({task_id:'task',label_id:id}));
  const enrich=classificationIndex({labels,assignments,suggestions:[]});
  expect(enrich({id:'task'}).labels.map(l=>l.id)).toEqual([1,3,0,2]);
});
