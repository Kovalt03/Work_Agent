import React from 'react';
import './work-time.css';

export function duration(seconds){
  if(seconds==null)return '기록 없음';
  if(seconds<60)return seconds>0 && seconds<1?'1초 미만':Math.floor(seconds)+'초';
  const minutes=Math.floor(seconds/60);
  return [minutes>=60 && Math.floor(minutes/60)+'시간',minutes%60 && minutes%60+'분'].filter(Boolean).join(' ');
}

export function ArchiveStats({stats}){
  const {tracked,total_seconds,avg_work,avg_elapsed,deadlines,on_time}=stats;
  return <section aria-label="완료 업무 통계" className="work-stats">
    <dl>
      <div><dt>누적 작업 시간</dt><dd>{duration(total_seconds)}</dd></div>
      <div><dt>평균 작업 시간</dt><dd>{duration(avg_work)}</dd></div>
      <div><dt>생성부터 완료까지 평균</dt><dd>{duration(avg_elapsed)}</dd></div>
      <div><dt>기한 준수율</dt><dd>{deadlines?Math.round(on_time/deadlines*100)+'%':'마감 없음'}</dd></div>
    </dl>
    <p>진행 기록이 있는 {tracked}건의 작업 시간을 집계했습니다. 마감이 있는 {deadlines}건 중 {on_time}건을 기한 내에 완료했습니다.</p>
  </section>;
}
