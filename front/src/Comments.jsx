import React,{useEffect,useState} from 'react';
import {MessageCircle,Pencil,Trash2,UserRound} from 'lucide-react';
import {api} from './api';
import Modal from './Modal';

export function displayName(){
  try{return localStorage.getItem('onavi-name')?.trim().slice(0,40)||'나';}
  catch{return '나';}
}

export default function Comments({task,act,busy,headingRef,author,setAuthor,revision}) {
  const [content,setContent]=useState('');
  const [comments,setComments]=useState([]);
  const [loadError,setLoadError]=useState('');
  const [name,setName]=useState(null);
  const [editing,edit]=useState(null);
  const [deleting,confirmDelete]=useState(null);
  const path='/tasks/'+task.id+'/comments';
  useEffect(()=>{
    setLoadError('');
    if(!task.comment_count){setComments([]);return;}
    let active=true;
    api(path).then(result=>{if(active)setComments(result.items);})
      .catch(e=>{if(active)setLoadError(e.message);});
    return ()=>{active=false;};
  },[path,task.comment_count,revision]);

  function saveName(e){
    e.preventDefault();
    if(!name.trim())return;
    setAuthor(name.trim());
    try{localStorage.setItem('onavi-name',name.trim());}catch{}
    setName(null);
  }
  async function submit(e){
    e.preventDefault();
    if(!content.trim()||busy)return;
    if(await act(()=>api(path,{method:'POST',body:{author,content:content.trim()}}),'댓글을 등록했습니다.'))setContent('');
  }
  async function update(e){
    e.preventDefault();
    if(!editing.content.trim()||busy)return;
    const ok=await act(async()=>{
      const saved=await api(path+'/'+editing.id,{method:'PATCH',body:{content:editing.content.trim()}});
      setComments(list=>list.map(item=>item.id===saved.id?saved:item));
    },'댓글을 수정했습니다.');
    if(ok)edit(null);
  }
  async function remove(){
    if(await act(()=>api(path+'/'+deleting.id,{method:'DELETE'}),'댓글을 삭제했습니다.'))confirmDelete(null);
  }
  return <section className="conversation">
    <div className="comment-head">
      <h3 tabIndex={-1} ref={headingRef}><MessageCircle size={17}/> 댓글 {task.comment_count||0}</h3>
      <button className="quiet" onClick={()=>setName(author)} aria-label="댓글 표시 이름 변경" title="댓글 표시 이름 변경">
        <UserRound size={14}/><span>{author}</span><Pencil size={12}/>
      </button>
    </div>
    {loadError && <p role="alert">{loadError}</p>}
    {comments.map(c=><article key={c.id}>
      <span>{c.author[0]}</span><div>
        <strong>{c.author}</strong>
        <time dateTime={c.created_at}>{new Date(c.created_at).toLocaleString('ko-KR',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'})}{c.edited_at?' · 수정됨':''}</time>
        {editing?.id===c.id ? <form className="comment-edit" onSubmit={update}>
          <textarea autoFocus aria-label="댓글 수정 내용" rows={3} maxLength={3000} disabled={busy}
            value={editing.content} onChange={e=>edit({...editing,content:e.target.value})}/>
          <div className="cycle-actions">
            <button type="button" className="secondary" disabled={busy} onClick={()=>edit(null)}>취소</button>
            <button className="primary" disabled={busy||!editing.content.trim()||editing.content.trim()===c.content}>댓글 저장</button>
          </div>
        </form> : <>
          <p>{c.content}</p>
          <div className="comment-tools">
            <button className="quiet" aria-label="댓글 수정" disabled={busy||!!editing} onClick={()=>edit(c)}><Pencil size={12}/>수정</button>
            <button className="quiet" aria-label="댓글 삭제" disabled={busy||!!editing} onClick={()=>confirmDelete(c)}><Trash2 size={12}/>삭제</button>
          </div>
        </>}
      </div>
    </article>)}
    <form onSubmit={submit}>
      <textarea aria-label="댓글" placeholder="댓글을 입력하세요" rows={3} value={content} maxLength={3000} disabled={busy} onChange={e=>setContent(e.target.value)}/>
      <button className="primary" disabled={busy||!content.trim()}>등록</button>
    </form>
    {name!==null && <Modal title="댓글 표시 이름" onClose={()=>setName(null)}>
      <form className="form comment-edit" onSubmit={saveName}>
        <label>표시 이름<input data-initial-focus maxLength={40} value={name} onChange={e=>setName(e.target.value)}/></label>
        <small>이 브라우저에서 앞으로 작성할 댓글에 사용합니다.</small>
        <div className="cycle-actions">
          <button type="button" className="secondary" onClick={()=>setName(null)}>취소</button>
          <button className="primary" disabled={!name.trim()}>저장</button>
        </div>
      </form>
    </Modal>}
    {deleting && <Modal title="댓글 삭제" onClose={()=>{if(!busy)confirmDelete(null);}}>
      <p>이 댓글을 삭제할까요? 삭제한 댓글은 복구할 수 없습니다.</p>
      <blockquote className="comment-preview">{deleting.content}</blockquote>
      <div className="cycle-actions">
        <button className="secondary" disabled={busy} onClick={()=>confirmDelete(null)}>취소</button>
        <button className="primary" disabled={busy} onClick={remove}>삭제</button>
      </div>
    </Modal>}
  </section>;
}
