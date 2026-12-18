/* Global Driver 2 pilot — advisory arrival detection, strictly local. */
(function(root,factory){
 const api=factory();
 if(typeof module==='object'&&module.exports)module.exports=api;
 else if(root)root.GlobalDriverArrival=api;
})(typeof window!=='undefined'?window:null,function(){
 'use strict';
 const RADIUS_M=100, MAX_ACCURACY_M=30, MAX_SPEED_MPS=0.8, MAX_MOVEMENT_M=20,
   DWELL_MS=20000, MAX_SAMPLE_GAP_MS=60000, FRESH_MS=10000, DISPLAY_MS=30000;
 const point=(lat,lng)=>Number.isFinite(lat)&&Math.abs(lat)<=90&&Number.isFinite(lng)&&Math.abs(lng)<=180&&!(lat===0&&lng===0);
 function distance(a,b){
  const r=Math.PI/180,x=(b[0]-a[0])*r,y=(b[1]-a[1])*r;
  const h=Math.sin(x/2)**2+Math.cos(a[0]*r)*Math.cos(b[0]*r)*Math.sin(y/2)**2;
  return 12742000*Math.asin(Math.sqrt(Math.max(0,Math.min(1,h))));
 }
 function createDetector(destination,precision){
  const usable=Array.isArray(destination)&&point(destination[0],destination[1])&&precision==='ROOFTOP';
  const target=usable?[...destination]:null;
  let anchor=null,latest=null,lastTimestamp=-Infinity,count=0;
  function resetCandidate(){anchor=null;latest=null;count=0}
  function isDetected(now){
   return !!(usable&&anchor&&latest&&count>=2&&latest.timestamp-anchor.timestamp>=DWELL_MS&&now>=latest.timestamp&&now-latest.timestamp<=DISPLAY_MS);
  }
  function observe(position,now){
   if(!usable)return false;
   const c=position?.coords,t=position?.timestamp;
   if(!Number.isFinite(t)||!Number.isFinite(now)||t>now||now-t>FRESH_MS){resetCandidate();return false}
   // Cached/repeated timestamps cannot satisfy the dwell duration.
   if(t<=lastTimestamp)return isDetected(now);
   lastTimestamp=t;
   if(!c||!point(c.latitude,c.longitude)||!Number.isFinite(c.accuracy)||c.accuracy<=0||c.accuracy>MAX_ACCURACY_M||
     !Number.isFinite(c.speed)||c.speed<0||c.speed>MAX_SPEED_MPS){resetCandidate();return false}
   const p=[c.latitude,c.longitude];
   if(distance(p,target)+c.accuracy>RADIUS_M){resetCandidate();return false}
   const sample={p,timestamp:t};
   if(!anchor||!latest||t-latest.timestamp>MAX_SAMPLE_GAP_MS||distance(anchor.p,p)>MAX_MOVEMENT_M){
    anchor=sample;count=1;
   }else count++;
   latest=sample;
   return isDetected(now);
  }
  return {observe,isDetected,expiresAt:()=>latest?latest.timestamp+DISPLAY_MS:null,reset:resetCandidate};
 }
 return {createDetector,RADIUS_M,MAX_ACCURACY_M,MAX_SPEED_MPS,DWELL_MS,DISPLAY_MS};
});
