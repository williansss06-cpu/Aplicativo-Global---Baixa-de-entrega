/* Global Driver 2 pilot — best-effort local JPEG optimization; never replaces the original draft. */
(function(root,factory){
 const api=factory();
 if(typeof module==='object'&&module.exports)module.exports=api;
 else if(root)root.GlobalDriverPhotoOptimizer={...api,optimizePhotos:input=>api.optimizePhotos(input,root)};
})(typeof window!=='undefined'?window:null,function(){
 'use strict';
 const KiB=1024, MAX_SOURCE_PIXELS=16000000, MAX_SOURCE_BYTES=24*1024*1024, MAX_CANVAS_SIDE=4096, BUDGET_MS=5000;
 const rules={
  local:{minBytes:500*KiB,maxLong:1920,quality:0.83},
  proof:{minBytes:900*KiB,maxLong:3600,minShort:1600,quality:0.95}
 };
 function jpegDimensions(bytes){
  if(!(bytes instanceof Uint8Array)||bytes.length<4||bytes[0]!==255||bytes[1]!==216)return null;
  let pos=2;
  while(pos<bytes.length){
   if(bytes[pos++]!==255)return null;
   while(bytes[pos]===255)pos++;
   const marker=bytes[pos++];
   if(marker===217||marker===218||marker===0||pos+2>bytes.length)return null;
   if(marker===1||marker>=208&&marker<=215)continue;
   const len=bytes[pos]*256+bytes[pos+1];
   if(len<2||pos+len>bytes.length)return null;
   if([192,193,194].includes(marker)){
    if(len<8||bytes[pos+2]!==8)return null;
    const height=bytes[pos+3]*256+bytes[pos+4],width=bytes[pos+5]*256+bytes[pos+6];
    return width>0&&height>0?{width,height}:null;
   }
   pos+=len;
  }
  return null;
 }
 function targetDimensions(width,height,kind){
  const rule=rules[kind];
  if(!rule||!Number.isInteger(width)||!Number.isInteger(height)||width<1||height<1||width*height>MAX_SOURCE_PIXELS)return null;
  const longest=Math.max(width,height),shortest=Math.min(width,height);
  let scale=Math.min(1,rule.maxLong/longest);
  // Never shrink a narrow receipt or a low-resolution proof below its original short edge
  // (or below 1600 pixels for a higher-resolution document).
  if(rule.minShort)scale=Math.max(scale,Math.min(1,rule.minShort/shortest));
  const w=Math.max(1,Math.round(width*scale)),h=Math.max(1,Math.round(height*scale));
  if(Math.max(w,h)>MAX_CANVAS_SIDE)return null;
  return {width:w,height:h,quality:rule.quality};
 }
 const worthwhile=(original,encoded)=>encoded>0&&encoded<=original*.85&&original-encoded>=100*KiB;
 const isJpeg=file=>String(file?.type||'').toLowerCase()==='image/jpeg';
 async function optimizeOne(file,kind,env,cancelled){
  const rule=rules[kind];
  if(cancelled()||!rule||!isJpeg(file)||file.size<rule.minBytes||file.size>MAX_SOURCE_BYTES||
    typeof env.createImageBitmap!=='function'||typeof env.File!=='function'||!env.document?.createElement)return file;
  let bitmap=null,canvas=null;
  try{
   const header=jpegDimensions(new Uint8Array(await file.slice(0,256*KiB).arrayBuffer()));
   if(cancelled()||!header||header.width*header.height>MAX_SOURCE_PIXELS)return file;
   // Apply the EXIF orientation to pixels before encoding. Do not guess if the decoder fails.
   bitmap=await env.createImageBitmap(file,{imageOrientation:'from-image'});
   if(cancelled()||!bitmap)return file;
   if(!((bitmap.width===header.width&&bitmap.height===header.height)||(bitmap.width===header.height&&bitmap.height===header.width)))return file;
   const target=targetDimensions(bitmap.width,bitmap.height,kind);
   if(!target)return file;
   canvas=env.document.createElement('canvas');canvas.width=target.width;canvas.height=target.height;
   const ctx=canvas.getContext('2d',{alpha:false});
   if(!ctx||typeof canvas.toBlob!=='function')return file;
   ctx.imageSmoothingEnabled=true;ctx.imageSmoothingQuality='high';
   ctx.drawImage(bitmap,0,0,target.width,target.height);
   bitmap.close?.();bitmap=null;
   const encoded=await new Promise(resolve=>canvas.toBlob(resolve,'image/jpeg',target.quality));
   if(cancelled()||!encoded||encoded.type!=='image/jpeg'||!worthwhile(file.size,encoded.size))return file;
   const output=jpegDimensions(new Uint8Array(await encoded.slice(0,256*KiB).arrayBuffer()));
   if(cancelled()||!output||output.width!==target.width||output.height!==target.height)return file;
   return new env.File([encoded],String(file.name||'foto').replace(/\.[^.]+$/,'')+'.jpg',{
    type:'image/jpeg',lastModified:file.lastModified
   });
  }catch{return file}
  finally{try{bitmap?.close?.()}catch{}if(canvas){try{canvas.width=0;canvas.height=0}catch{}}}
 }
 async function optimizePhotos(input,env,budget=BUDGET_MS){
  const result={...input};let cancelled=false,timer;
  try{
   const work=async()=>{
    // Decode one photo at a time; limit peak memory on the driver's phone.
    for(const [field,kind] of [['localPhoto','local'],['proofPhoto','proof']]){
     if(cancelled)break;
     const output=await optimizeOne(input[field],kind,env,()=>cancelled);
     if(!cancelled)result[field]=output;
    }
   };
   await Promise.race([work(),new Promise(resolve=>{timer=setTimeout(resolve,budget)})]);
  }catch{/* retain originals for any unprocessed image */}
  finally{cancelled=true;clearTimeout(timer)}
  return {...result};
 }
 return {jpegDimensions,targetDimensions,worthwhile,optimizePhotos,rules,MAX_SOURCE_PIXELS};
});
