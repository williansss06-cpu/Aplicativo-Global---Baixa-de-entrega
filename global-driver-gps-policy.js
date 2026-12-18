/* Global Driver 2 pilot: adaptive foreground GPS uploads. No storage or network access here. */
(function(root,factory){
  const api=factory();
  if(typeof module==='object'&&module.exports)module.exports=api;
  else if(root)root.GlobalDriverGpsPolicy=api;
})(typeof window!=='undefined'?window:null,function(){
  'use strict';
  const MOVING_MS=30000, STOPPED_MS=45000, STILL_FOR=60000, FRESH_MS=10000, RETRY_MS=30000, MIN_GAP=5000;
  function normalize(position,now){
    const c=position?.coords, timestamp=position?.timestamp;
    if(!c||!Number.isFinite(timestamp)||timestamp>now||now-timestamp>FRESH_MS||
      !Number.isFinite(c.latitude)||Math.abs(c.latitude)>90||!Number.isFinite(c.longitude)||Math.abs(c.longitude)>180||
      (c.latitude===0&&c.longitude===0))return null;
    return {lat:c.latitude,lng:c.longitude,timestamp,
      accuracy:Number.isFinite(c.accuracy)&&c.accuracy>=0?c.accuracy:null,
      speed:Number.isFinite(c.speed)&&c.speed>=0?c.speed:null};
  }
  function distance(a,b){
    const rad=Math.PI/180, x=(b.lat-a.lat)*rad,y=(b.lng-a.lng)*rad;
    const h=Math.sin(x/2)**2+Math.cos(a.lat*rad)*Math.cos(b.lat*rad)*Math.sin(y/2)**2;
    return 12742000*Math.asin(Math.sqrt(Math.max(0,Math.min(1,h))));
  }
  function createPolicy(){
    let latest=null,anchor=null,count=0,stationary=false,resumeAt=null,lastSent=null,inflight=null,retryAt=0;
    function offer(position,now){
      const p=normalize(position,now);
      if(!p||latest&&p.timestamp<=latest.timestamp)return false;
      const gap=latest&&p.timestamp-latest.timestamp>STILL_FOR;
      const wasStationary=stationary;
      latest=p;
      const reliable=p.speed!==null&&p.speed<=0.8&&p.accuracy!==null&&p.accuracy<=35;
      if(!reliable){anchor=null;count=0;stationary=false;}
      else if(gap||!anchor||distance(anchor,p)>Math.max(15,Math.min(35,anchor.accuracy+p.accuracy))){
        anchor=p;count=1;stationary=false;
      }else{
        count++;stationary=count>=3&&p.timestamp-anchor.timestamp>=STILL_FOR;
      }
      if(wasStationary&&!stationary)resumeAt=p.timestamp;
      return true;
    }
    function dueAt(){
      const interval=resumeAt!==null?MIN_GAP:stationary?STOPPED_MS:MOVING_MS;
      return Math.max(retryAt,lastSent?lastSent.timestamp+interval:0);
    }
    function begin(now){
      if(inflight||!latest||now-latest.timestamp>FRESH_MS||latest.timestamp>now||
        now<dueAt()||latest.timestamp<dueAt()||lastSent&&latest.timestamp<=lastSent.timestamp)return null;
      inflight=latest;return inflight;
    }
    function complete(sample,ok,now){
      if(inflight!==sample)return;
      inflight=null;
      if(ok){lastSent=sample;retryAt=0;if(resumeAt!==null&&sample.timestamp>=resumeAt)resumeAt=null;}
      else retryAt=now+RETRY_MS;
    }
    return {offer,begin,complete,requestDue:now=>!inflight&&now>=dueAt(),isStationary:()=>stationary};
  }
  return {createPolicy,normalize,MOVING_MS,STOPPED_MS,STILL_FOR,FRESH_MS,RETRY_MS,MIN_GAP};
});
