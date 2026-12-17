import {api} from './api';

const paths={mails:'/mails',workflows:'/reply-workflows',deliveries:'/deliveries',
  notifications:'/notifications',classification:'/classifications'};

// Read versions before the resources. A concurrent write will be seen again next poll.
export async function fetchChanges(previous) {
  const versions=await api('/versions');
  const changed=key=>previous?.versions[key]!==versions[key];
  const next={...previous,versions};
  const work=Object.entries(paths).filter(([key])=>changed(key)).map(async ([key,path])=>{
    const result=await api(path);
    if(key==='workflows')next.replyReferences=result.archived_cards||[];
    if(key==='notifications'){
      next.notifications=result.items;
      next.unread=result.unread_count;
      next.unreadMail=result.unread_mail??Object.fromEntries(result.items
        .filter(n=>!n.read_at&&n.type==='mail.received').map(n=>[n.mail_id,n.id]));
    }else next[key]=key==='classification'?result:result.items;
  });
  if(changed('board'))work.push((async()=>{
    const since=previous?.cursor;
    const feed=await api('/board-feed'+(since==null?'':'?since='+since));
    const cards=new Map(feed.delta?previous.tasks.map(t=>[t.id,t]):[]);
    for(const id of feed.removed||[])cards.delete(id);
    for(const card of feed.items)cards.set(card.id,card);
    next.tasks=[...cards.values()];
    next.boards=feed.boards;
    next.archiveCount=feed.archive_count;
    next.cursor=feed.revision;
  })());
  await Promise.all(work);
  return work.length?next:previous;
}

export function classificationIndex(catalog){
  const byId=new Map(catalog.labels.map(l=>[l.id,l]));
  const assigned=new Map(), suggestions=new Map();
  for(const {task_id,label_id} of catalog.assignments){
    if(!assigned.has(task_id))assigned.set(task_id,[]);
    if(byId.has(label_id))assigned.get(task_id).push(byId.get(label_id));
  }
  for(const labels of assigned.values()){
    labels.sort((a,b)=>Number(b.kind==='project')-Number(a.kind==='project'));
  }
  for(const {task_id} of catalog.suggestions)suggestions.set(task_id,(suggestions.get(task_id)||0)+1);
  return task=>({...task,labels:assigned.get(task.id)||[],suggestionCount:suggestions.get(task.id)||0});
}
