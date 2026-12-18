/* Pilot: local-only proof drafts. Never submits a delivery or writes to Supabase. */
(function(root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else if (root) root.GlobalProofDrafts = api.createController(root);
})(typeof window !== 'undefined' ? window : null, function() {
  'use strict';
  const TTL = 72 * 60 * 60 * 1000;
  const PILOT_PROFILE_HASH = '3ff5389fdb86cf2f85798c18c77c39afb95808a8a06c4edfb1b8076df0f12786';
  const DB_NAME = 'global-driver-proof-pilot-v1';
  const STORE = 'drafts';
  const keyOf = (userId, deliveryId) => JSON.stringify([String(userId), String(deliveryId)]);
  function roleEligible(profile) {
    return !!profile?.user_id && profile.perfil === 'motorista' && profile.ativo === true;
  }
  async function eligible(profile, env) {
    if (!roleEligible(profile) || new URLSearchParams(env.location?.search || '').get('piloto') !== 'global-driver-2' || !env.crypto?.subtle || !env.indexedDB) return false;
    const name = String(profile.nome || '').trim().replace(/\s+/g, ' ').toLowerCase();
    const bytes = await env.crypto.subtle.digest('SHA-256', new TextEncoder().encode(name));
    return Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2,'0')).join('') === PILOT_PROFILE_HASH;
  }
  function repository(indexedDB) {
    let handle;
    function db() {
      if (!handle) handle = new Promise((resolve,reject) => {
        const request = indexedDB.open(DB_NAME,1);
        request.onupgradeneeded = () => request.result.createObjectStore(STORE,{keyPath:'key'});
        request.onsuccess = () => {const connection=request.result;connection.onversionchange=()=>{connection.close();handle=null;};resolve(connection);};
        request.onerror = () => {handle=null;reject(request.error || Error('Armazenamento indisponível'));};
        request.onblocked = () => {handle=null;reject(Error('Armazenamento bloqueado'));};
      });
      return handle;
    }
    async function tx(mode, operation) {
      const connection=await db();
      return new Promise((resolve,reject)=>{
        const transaction=connection.transaction(STORE,mode), store=transaction.objectStore(STORE);
        let result;
        transaction.oncomplete=()=>resolve(result);
        transaction.onabort=transaction.onerror=()=>reject(transaction.error||Error('Não foi possível salvar o rascunho'));
        try {operation(store,value=>{result=value;});} catch(error){try{transaction.abort();}catch{} reject(error);}
      });
    }
    async function scanRemove(predicate) {
      return tx('readwrite',store=>{
        const cursor=store.openCursor();
        cursor.onsuccess=()=>{const row=cursor.result;if(row){if(predicate(row.value))row.delete();row.continue();}};
      });
    }
    return {
      get:key=>tx('readonly',(store,done)=>{const req=store.get(key);req.onsuccess=()=>done(req.result||null);}),
      put:row=>tx('readwrite',store=>store.put(row)),
      remove:key=>tx('readwrite',store=>store.delete(key)),
      purgeExpired:now=>scanRemove(row=>!Number.isFinite(row.savedAt)||row.savedAt>now||now-row.savedAt>TTL),
      removeUser:userId=>scanRemove(row=>row.userId===String(userId))
    };
  }
  function createController(env, storage=null) {
    let current=null, timer=null, tail=Promise.resolve(), sequence=0;
    const repo=()=>storage||(storage=repository(env.indexedDB));
    const active=s=>{try{return current===s&&s.current();}catch{return false;}};
    const say=(s,message)=>{try{if(active(s))s.status(message);}catch{}};
    const queue=operation=>{const run=tail.then(operation);tail=run.catch(()=>{});return run;};
    const bounded=promise=>new Promise((resolve,reject)=>{
      const timeout=setTimeout(()=>reject(Error('Armazenamento local demorou para responder')),1800);
      promise.then(v=>{clearTimeout(timeout);resolve(v);},e=>{clearTimeout(timeout);reject(e);});
    });
    function flush() {
      clearTimeout(timer);timer=null;
      const s=current;
      if(!s?.ready||!active(s)||!s.dirty)return;
      let data;try{data=s.capture();}catch{say(s,'Proteção local indisponível. O fluxo normal continua funcionando.');return;}
      const savedAt=Date.now(), revision=++s.revision;
      // A blank, untouched form must not replace an existing proof draft.
      if(!data.name&&!data.sector&&!data.notes&&!data.localPhoto&&!data.proofPhoto&&!s.hasDraft)return;
      s.hasDraft=true;
      s.dirty=false;
      queue(()=>repo().put({key:s.key,userId:s.userId,deliveryId:s.deliveryId,savedAt,data}))
        .then(()=>{if(s.revision===revision&&!s.dirty)say(s,'Rascunho salvo neste celular. Ainda não enviado.');})
        .catch(()=>{s.dirty=true;say(s,'Não foi possível guardar o rascunho no celular. Finalize pela conexão normal.');});
    }
    function changed(immediate=false, userEdit=true) {
      const s=current;if(!s||!active(s))return;
      if(userEdit)s.edited=true;
      if(!s.ready)return;
      s.dirty=true;
      clearTimeout(timer);timer=null;
      if(immediate)flush();else timer=setTimeout(flush,250);
    }
    async function open(options) {
      clearTimeout(timer);timer=null;current=null;
      if (!roleEligible(options.profile)||new URLSearchParams(env.location?.search||'').get('piloto')!=='global-driver-2')return false;
      const s={...options,seq:++sequence,key:keyOf(options.profile.user_id,options.deliveryId),userId:String(options.profile.user_id),deliveryId:String(options.deliveryId),ready:false,edited:false,dirty:false,revision:0};
      current=s;
      try {
        if(!await eligible(options.profile,env)||!active(s)){if(current===s)current=null;return false;}
        say(s,'Preparando proteção de rascunho neste celular…');
        const row=await bounded(queue(async()=>{await repo().purgeExpired(Date.now());return repo().get(s.key);}));
        if(!active(s))return false;
        s.ready=true;s.hasDraft=!!row;
        if(row&&row.userId===s.userId&&row.deliveryId===s.deliveryId&&row.savedAt<=Date.now()&&Date.now()-row.savedAt<=TTL&&!s.edited){
          try {
            const restored=s.restore(row.data);
            say(s,restored===false?'Parte do rascunho recuperada. Confira as fotos antes de continuar.':'Rascunho recuperado. Confira os dados e finalize quando estiver conectado.');
          } catch {say(s,'Não foi possível recuperar todo o rascunho. Confira os dados.');}
        } else {
          say(s,'Proteção local ativa. A entrega só será concluída após o envio.');
          if(s.edited)changed(true);
        }
        return true;
      } catch {if(active(s))say(s,'Proteção local indisponível. O fluxo normal continua funcionando.');if(current===s)current=null;return false;}
    }
    async function completed(userId,deliveryId,profile=null) {
      const s=current;
      if(!storage){try{if(!profile||!await eligible(profile,env))return;}catch{return;}}
      if(s&&s.userId===String(userId)&&s.deliveryId===String(deliveryId)){clearTimeout(timer);timer=null;current=null;}
      try {await bounded(queue(()=>repo().remove(keyOf(userId,deliveryId))));} catch {/* Never block a server-confirmed delivery. */}
    }
    async function logout(profile) {
      if(!roleEligible(profile))return;
      const s=current;current=null;clearTimeout(timer);timer=null;
      // Clean a pilot device even if the current URL no longer contains the opt-in.
      if(!env.indexedDB&&!storage)return;
      try {if(s?.userId===String(profile.user_id)||await eligible({...profile,ativo:true},{crypto:env.crypto,indexedDB:env.indexedDB,location:{search:'?piloto=global-driver-2'}}))await bounded(queue(()=>repo().removeUser(profile.user_id)));} catch {}
    }
    return {open,changed,flush,completed,logout,isEligible:profile=>eligible(profile,env)};
  }
  return {createController,repository,keyOf,eligible,TTL};
});
