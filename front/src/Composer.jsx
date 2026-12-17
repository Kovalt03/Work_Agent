import React,{useEffect,useRef,useState} from 'react';
import {ArrowDownLeft,Layers3,Mail} from 'lucide-react';
import {api,key} from './api';

export default function Composer({busy,act,onDone}) {
  const [samples,setSamples]=useState([]);
  const [sample,setSample]=useState(null);
  const [loadError,setLoadError]=useState('');
  const [batch,setBatch]=useState(false);
  const [count,setCount]=useState('10');
  const [custom,setCustom]=useState(false);
  const request=useRef(null);
  const amount=Number(count);
  const valid=Number.isInteger(amount)&&amount>=1&&amount<=500;
  useEffect(()=>{
    api('/demo/samples').then(s=>{setSamples(s);setSample(s[0]);}).catch(e=>setLoadError(e.message));
  },[]);
  function changeCount(value){
    setCount(value);
    request.current=null;
  }
  function seed(e){
    e.preventDefault();
    if(!valid||busy)return;
    request.current??=key();
    act(async()=>{
      await api('/demo/seed?count='+amount,{method:'POST',headers:request.current});
      onDone();
    },'테스트 메일 '+amount+'건을 접수했습니다. 분석이 끝나는 대로 보드에 추가됩니다.');
  }
  const submit=()=>act(async()=>{
    await api('/demo/ingest',{method:'POST',body:{...sample,external_mail_id:crypto.randomUUID(),received_at:new Date().toISOString()}});
    onDone();
  },'메일이 도착했습니다. 분석을 시작합니다.');
  return <div className="sample-composer">
    <div className="tabs">
      {['한 건씩 추가','여러 건 추가'].map((label,i)=><button key={label} disabled={busy}
        className={batch===!!i?'selected':''} aria-pressed={batch===!!i} onClick={()=>setBatch(!!i)}>{label}</button>)}
    </div>
    {batch?<form className="form" onSubmit={seed}>
      <p className="subtle">일정 조율, 계약 검토, 장애 대응 등 20가지 상황을 순서대로 추가합니다.</p>
      <div className="seed-counts">{[10,30,50,100,500].map(n=>
        <button key={n} type="button" disabled={busy} aria-pressed={n===amount} onClick={()=>changeCount(String(n))}>{n}건</button>)}</div>
      <label>메일 수 (1~500건)<input type="number" min="1" max="500" step="1" required disabled={busy}
        value={count} onChange={e=>changeCount(e.target.value)}/></label>
      <div className="board-transition">
        <h3>현재 메일함과 업무 보드에 추가됩니다</h3>
        <p>메일 한 건에서 업무가 1~2개 생성됩니다. 프로젝트와 업무 유형은 자동으로 연결됩니다.</p>
        <p>새 메일과 업무 알림이 발생합니다. 건수가 많으면 분석에 시간이 걸릴 수 있습니다.</p>
      </div>
      <div className="cycle-actions">
        <button type="button" className="secondary" disabled={busy} onClick={onDone}>취소</button>
        <button className="primary" disabled={busy||!valid}><Layers3 size={16}/>{valid?'메일 '+amount+'건 추가':'메일 추가'}</button>
      </div>
    </form>:<>
      {loadError&&<div role="alert" className="error">{loadError}</div>}
      <p className="subtle">시나리오를 골라 메일 수신부터 답장까지 체험해 보세요.</p>
      <div className="sample-grid">{samples.map(s=><button className={sample?.external_mail_id===s.external_mail_id?'selected':''}
        key={s.external_mail_id} onClick={()=>{setSample({...s});setCustom(false);}}><Mail size={16}/>{s.subject}</button>)}</div>
      {sample&&<div className="form">
        <label>발신자<input value={sample.sender.email} onChange={e=>setSample({...sample,sender:{...sample.sender,email:e.target.value}})}/></label>
        <label>제목<input value={sample.subject} onChange={e=>{setCustom(true);setSample({...sample,subject:e.target.value});}}/></label>
        <label>본문<textarea rows={5} value={sample.body} onChange={e=>{setCustom(true);setSample({...sample,body:e.target.value});}}/></label>
        <p className="hint">{custom?'목업은 줄마다 업무를 만들고 키워드로 분류합니다. 실제 AI 분석은 Agent 연결 후 가능합니다.':'한 메일에 여러 업무가 있으면 각각 카드로 생성됩니다.'}</p>
        <div className="cycle-actions"><button className="primary" disabled={busy} onClick={submit}><ArrowDownLeft size={16}/> 메일 수신 테스트</button></div>
      </div>}
    </>}
  </div>;
}
