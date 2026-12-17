import React from 'react';
import './work-time.css';

export function duration(seconds){
  if(seconds==null)return '기록 없음';
  if(seconds<60)return seconds>0 && seconds<1?'1초 미만':Math.floor(seconds)+'초';
  const minutes=Math.floor(seconds/60);
  return [minutes>=60 && Math.floor(minutes/60)+'시간',minutes%60 && minutes%60+'분'].filter(Boolean).join(' ');
}

export function ArchiveStats({stats,count}){
  const {tracked,total_seconds,avg_work,avg_elapsed,deadlines,on_time}=stats;
  const reasons={started_at:'시작 기록 없음',completed_at:'완료 기록 없음',due_at:'마감 없음',history:'진행 이력 없음'};
  const missing=Object.entries(stats.missing||{}).filter(([,n])=>n>0);
  return <section aria-label="완료 업무 통계" className="work-stats">
    <div className="stats-counts">
      <strong>전체 완료 {count}건</strong>
      {Object.entries(stats.priorities||{}).map(([level,n])=>
        <span className={'priority '+level} key={level}>{level} {n}건</span>)}
    </div>
    {tracked>0 && <dl>
      <div><dt>누적 작업 시간</dt><dd>{duration(total_seconds)}</dd></div>
      <div><dt>평균 작업 시간</dt><dd>{duration(avg_work)}</dd></div>
      <div><dt>생성부터 완료까지 평균</dt><dd>{duration(avg_elapsed)}</dd></div>
      <div><dt>기한 준수율</dt><dd>{deadlines?Math.round(on_time/deadlines*100)+'%':'마감 없음'}</dd></div>
    </dl>}
    {count>0 && <p>시간·기한 통계 대상 {tracked}건 · 제외 {count-tracked}건
      {tracked>0 && <> · 기한 내 완료 {on_time}건 · 기한 초과 {deadlines-on_time}건</>}
    </p>}
    {missing.length>0 && <p>제외 사유{missing.length>1?' (중복 가능)':''} · {missing.map(([field,n])=>reasons[field]+' '+n+'건').join(' · ')}</p>}
    {count>tracked && <p>시간과 기한 준수율은 시작·완료·마감 시각과 진행 이력이 있는 업무만 계산합니다.</p>}
  </section>;
}
