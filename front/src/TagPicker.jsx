import React,{useState} from 'react';
import {api} from './api';
export function matchesTags(labels,selected,mode='all') {
  if(!selected.length)return true;
  const ids=new Set(labels.map(l=>l.id));
  return mode==='any'?selected.some(id=>ids.has(id)):selected.every(id=>ids.has(id));
}
export default function TagPicker({labels,selected,onChange,title='태그 선택'}) {
  const [query,setQuery]=useState('');
  const filtered=labels.filter(l=>l.name.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));
  return <details className="tag-picker"><summary>{title} · {selected.length}개 선택</summary><input aria-label={`${title} 검색`} placeholder="태그 검색" value={query} onChange={e=>setQuery(e.target.value)}/><div className="tag-options">{filtered.map(l=><label key={l.id}><input type="checkbox" checked={selected.includes(l.id)} onChange={()=>onChange(selected.includes(l.id)?selected.filter(id=>id!==l.id):[...selected,l.id])}/>{l.name}</label>)}{!filtered.length&&<p className="hint">일치하는 태그가 없습니다.</p>}</div>{selected.length>0&&<><p className="hint">선택: {labels.filter(l=>selected.includes(l.id)).map(l=>l.name).join(', ')}</p><button className="quiet" onClick={()=>onChange([])}>선택 해제</button></>}</details>;
}
export function TagLibrary({catalog,act,busy}) {
  const [name,setName]=useState('');
  return <details className="tag-library"><summary>내 태그 관리 · {catalog.labels.filter(l=>l.kind==='tag').length}개</summary><p className="hint">원하는 태그를 등록하면 Agent가 이 목록에서 추천합니다. 현재 목업은 태그 이름과 업무·메일의 일치를 기준으로 제안합니다.</p><form onSubmit={async e=>{e.preventDefault();if(await act(()=>api('/classifications',{method:'POST',body:{kind:'tag',name}}),'태그를 등록하고 기존 업무의 추천을 갱신했습니다.'))setName('');}}><input aria-label="새 태그 이름" placeholder="예: 플젝1, 회의" maxLength={80} value={name} onChange={e=>setName(e.target.value)}/><button className="secondary" disabled={busy||!name.trim()}>태그 등록</button></form><div className="classification-chips">{catalog.labels.filter(l=>l.kind==='tag').map(l=><span key={l.id} className="classification-chip">#{l.name}</span>)}</div></details>;
}
