(() => {
  'use strict';

  const native = window.Capacitor?.isNativePlatform?.() === true;
  if (!native) return;

  const plugins = window.Capacitor?.Plugins || {};
  const tracker = plugins.GlobalDriverBackgroundLocation;
  const push = plugins.PushNotifications;
  const consentVersion = 'global-driver-location-2026-12-v1';
  const deviceKey = 'gd-native-device-id-v1';
  let timer = null;
  let busy = false;
  let lastUserId = null;
  let logoutWrapped = false;

  const legacy = () => window.GlobalDriverLegacy;
  const uuid = () => {
    if (window.crypto?.randomUUID) return window.crypto.randomUUID();
    const bytes = new Uint8Array(16);
    window.crypto.getRandomValues(bytes);
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = [...bytes].map((value) => value.toString(16).padStart(2, '0')).join('');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  };
  const deviceId = () => {
    let id = localStorage.getItem(deviceKey);
    if (!id) { id = uuid(); localStorage.setItem(deviceKey, id); }
    return id;
  };
  const setNotice = (message, kind = 'info') => {
    let el = document.getElementById('gdNativeTrackingNotice');
    if (!el) {
      el = document.createElement('div');
      el.id = 'gdNativeTrackingNotice';
      el.setAttribute('role', 'status');
      el.style.cssText = 'position:fixed;z-index:2147483000;top:env(safe-area-inset-top,0px);left:12px;right:12px;padding:12px 14px;border-radius:10px;font:600 14px/1.4 system-ui,sans-serif;box-shadow:0 4px 20px #0004;display:none';
      document.body.append(el);
    }
    el.textContent = message;
    el.style.background = kind === 'error' ? '#ffe3e3' : '#e9f5ff';
    el.style.color = kind === 'error' ? '#721c24' : '#13324b';
    el.style.display = 'block';
    clearTimeout(el._hideTimer);
    if (kind !== 'error') el._hideTimer = setTimeout(() => { el.style.display = 'none'; }, 8000);
  };
  const showDisclosure = (userId) => new Promise((resolve) => {
    let panel = document.getElementById('gdNativeLocationDisclosure');
    if (!panel) {
      panel = document.createElement('div');
      panel.id = 'gdNativeLocationDisclosure';
      panel.setAttribute('role', 'dialog');
      panel.setAttribute('aria-modal', 'true');
      panel.style.cssText = 'position:fixed;inset:0;z-index:2147483001;background:#000b;display:grid;place-items:center;padding:20px;font:16px/1.5 system-ui,sans-serif';
      panel.innerHTML = '<section style="max-width:520px;background:#fff;color:#17212b;border-radius:16px;padding:24px;box-shadow:0 20px 80px #0008"><h2 style="margin:0 0 12px">Rastreamento durante a operação</h2><p>Com manifesto operacional ativo, o Global Driver registra e envia sua localização enquanto a operação estiver aberta, inclusive com a tela bloqueada ou usando outro aplicativo. Se a internet cair, as posições ficam armazenadas com segurança no aparelho e são enviadas quando a conexão voltar.</p><p>O rastreamento depende das permissões e das limitações do Android/iOS. A Torre recebe os horários de captura e recebimento. O serviço será encerrado quando o servidor confirmar a conclusão de todos os manifestos ativos.</p><p style="font-size:13px;color:#4c5966">Escolha “Continuar e permitir” para solicitar as permissões necessárias. Você pode negar ou revogar permissões nas configurações do aparelho; a Torre poderá então sinalizar perda de GPS.</p><div style="display:flex;gap:10px;justify-content:flex-end;flex-wrap:wrap"><button type="button" data-gd-native-decline style="padding:11px 14px;border:1px solid #99a3ad;background:#fff;border-radius:8px">Agora não</button><button type="button" data-gd-native-accept style="padding:11px 14px;border:0;background:#ec6b19;color:#fff;font-weight:700;border-radius:8px">Continuar e permitir</button></div></section>';
      document.body.append(panel);
    }
    panel.style.display = 'grid';
    panel.querySelector('[data-gd-native-accept]').onclick = () => {
      localStorage.setItem(`gd-location-consent:${userId}`, consentVersion);
      panel.style.display = 'none';
      resolve(true);
    };
    panel.querySelector('[data-gd-native-decline]').onclick = () => {
      panel.style.display = 'none';
      resolve(false);
    };
  });
  const hasConsent = (userId) => localStorage.getItem(`gd-location-consent:${userId}`) === consentVersion;
  const currentSession = async () => {
    const api = legacy();
    if (!api?.sb?.auth) return null;
    const { data, error } = await api.sb.auth.getSession();
    if (error) throw error;
    return data.session || null;
  };
  const getActiveManifests = async () => {
    const api = legacy();
    const { data, error } = await api.sb.functions.invoke('global-manifestos', { body: { action: 'list', limit: 250, offset: 0 } });
    if (error) throw error;
    return (data?.manifests || []).filter((item) => ['released', 'in_progress'].includes(item.status));
  };
  // Notification authorization is independent of GPS consent or active trips.
  // Keep the device binding on logout; the backend only sends active assigned manifest events.
  const pushIntentKey = 'gd-native-pending-push-v1';
  let pushListenersReady = false;
  let registeredPushUser = null;
  let lastPushAttempt = 0;
  let requestedPushUser = null;
  let pendingPushBusy = false;
  const validPushId = (value) => typeof value === 'string' && /^[0-9a-f-]{36}$/i.test(value);
  const rememberPush = (notification) => {
    const data = notification?.data || {};
    if (!['manifest_message','manifest_released'].includes(data.type) || !validPushId(data.manifest_id)) return false;
    localStorage.setItem(pushIntentKey, JSON.stringify({type:data.type,manifest_id:data.manifest_id,at:Date.now()}));
    return true;
  };
  const openPendingPush = async () => {
    if (pendingPushBusy) return;
    let target;
    try{target=JSON.parse(localStorage.getItem(pushIntentKey)||'null');}catch(_){localStorage.removeItem(pushIntentKey);return;}
    if(!target || Date.now()-target.at>86400000 || !validPushId(target.manifest_id)){localStorage.removeItem(pushIntentKey);return;}
    if(legacy()?.perfil?.perfil!=='motorista' || !window.GlobalDriverManifestos?.openPushDestination) return;
    const session=await currentSession().catch(()=>null);
    if(!session || legacy()?.perfil?.user_id!==session.user.id) return;
    pendingPushBusy=true;
    try{
      // Account and assignment are checked by the authenticated backend before the conversation opens.
      await window.GlobalDriverManifestos.openPushDestination(target);
      localStorage.removeItem(pushIntentKey);
    }catch(_){localStorage.removeItem(pushIntentKey);setNotice('Abra Entregas para consultar as mensagens e manifestos disponíveis.','info');}
    finally{pendingPushBusy=false;}
  };
  const installPushListeners = async () => {
    if (!push?.addListener || pushListenersReady) return;
    pushListenersReady = true;
    try {
      await push.addListener('registration', async (token) => {
        const api=legacy(),session=await currentSession().catch(()=>null);
        if (!api?.sb || !session || !token?.value || session.user.id!==requestedPushUser || api.perfil?.user_id!==session.user.id) return;
        const {error}=await api.sb.functions.invoke('global-manifestos',{body:{
          action:'register-push-token',device_id:deviceId(),platform:window.Capacitor.getPlatform(),token:token.value
        }});
        if(error){registeredPushUser=null;console.warn('[Global Driver] Push token não registrado.');}
        else registeredPushUser=session.user.id;
      });
      await push.addListener('registrationError',()=>{registeredPushUser=null;console.warn('[Global Driver] Push indisponível.');});
      await push.addListener('pushNotificationReceived',()=>{window.dispatchEvent(new Event('gd:native-push'));});
      await push.addListener('pushNotificationActionPerformed',(event)=>{
        rememberPush(event?.notification);
        window.dispatchEvent(new Event('gd:native-push'));
        window.dispatchEvent(new Event('pageshow'));
        openPendingPush().catch(()=>{});
      });
      if(window.Capacitor.getPlatform()==='android' && push.createChannel){
        await push.createChannel({id:'global_driver_operational',name:'Global Driver — Operação',description:'Mensagens da Central e novos manifestos',importance:4,visibility:0,vibration:true});
      }
    }catch(_){console.warn('[Global Driver] Falha ao preparar notificações.');}
  };
  const ensurePushRegistration = async (userId) => {
    if (!push?.checkPermissions || !push?.register) return;
    if (requestedPushUser===userId && Date.now()-lastPushAttempt<(registeredPushUser===userId?12*3600000:120000)) return;
    const newUser=requestedPushUser!==userId;
    requestedPushUser=userId;lastPushAttempt=Date.now();
    if(newUser)registeredPushUser=null;
    try {
      await installPushListeners();
      let permission=await push.checkPermissions();
      if(permission.receive!=='granted' && newUser)permission=await push.requestPermissions();
      if(permission.receive!=='granted')return;
      await push.register();
    }catch(_){console.warn('[Global Driver] Notificações push nativas indisponíveis.');}
  };
  const reconcile = async () => {
    if (busy) return;
    busy = true;
    try {
      const api = legacy();
      const session = await currentSession();
      const profile = api?.perfil;
      if (!session || !profile || profile.user_id!==session.user.id) {
        lastUserId = null;
        return;
      }
      const userId = session.user.id;
      if (['motorista','admin'].includes(profile.perfil)) await ensurePushRegistration(userId);
      if (profile.perfil !== 'motorista') return;
      await openPendingPush();
      if (!tracker) return;
      lastUserId = userId;
      const status = await tracker.getStatus().catch(() => ({ active: false }));
      if (status.sessionId && status.userId && status.userId !== userId) {
        setNotice('Este aparelho ainda mantém uma sessão de rastreamento de outro motorista. A operação anterior precisa ser encerrada e sincronizada antes de trocar de conta.', 'error');
        return;
      }
      const { data: access, error: accessError } = await api.sb.functions.invoke('global-manifestos', { body: {
        action: 'native-tracking-access', session_id: status.sessionId || null, device_id: deviceId(),
      } });
      if (accessError) throw accessError;
      if (access?.allowed !== true) {
        if (access?.session_ended === true && status.sessionId) {
          if (Number(status.pendingSamples || 0) > 0) {
            setNotice('A sessão anterior foi encerrada no servidor. As posições offline serão preservadas para sincronização antes de iniciar outra operação.', 'info');
            return;
          }
          await tracker.stop({ reason: 'server_session_already_ended', serverConfirmed: true, flushPending: true });
        }
        return;
      }
      const active = await getActiveManifests();
      const manifestIds = [...new Set(active.map((item) => item.id).filter(Boolean))];
      if (!manifestIds.length) {
        if (status.sessionId) {
          const { data: closed, error: closeError } = await api.sb.functions.invoke('global-manifestos', { body: {
            action: 'close-location-session', session_id: status.sessionId, device_id: deviceId(),
          } });
          if (closeError) throw closeError;
          if (closed?.closed === true) {
            await tracker.stop({ reason: 'no_active_manifests', serverConfirmed: true, flushPending: true });
          } else if (Array.isArray(closed?.active_manifest_ids) && closed.active_manifest_ids.length) {
            setNotice('Há outro manifesto operacional ativo. O rastreamento foi mantido enquanto o aplicativo sincroniza a operação.', 'info');
          }
        }
        return;
      }
      if (!hasConsent(userId)) {
        const accepted = await showDisclosure(userId);
        if (!accepted) {
          setNotice('Rastreamento não iniciado: as permissões de localização não foram autorizadas. A Torre poderá sinalizar ausência de GPS.', 'error');
          return;
        }
      }
      const sameIdentity = status.userId === userId && status.sessionId;
      const sameSession = status.active && sameIdentity;
      if (sameSession) {
        const current = [...(status.manifestIds || [])].sort().join(',');
        const next = [...manifestIds].sort().join(',');
        if (current !== next) {
          const { error: updateError } = await api.sb.functions.invoke('global-manifestos', { body: {
            action: 'update-location-session', session_id: status.sessionId, device_id: deviceId(), manifest_ids: manifestIds,
          } });
          if (updateError) throw updateError;
          await tracker.updateManifests({ manifestIds });
        }
        return;
      }
      const permission = await tracker.requestPermissions();
      if (!permission?.foreground || !permission?.background) {
        setNotice('Permissão de localização em segundo plano indisponível. Ative “Sempre permitir”/“Permitir o tempo todo” nas configurações para iniciar o rastreamento operacional.', 'error');
        return;
      }
      if (sameIdentity) {
        const { data: resumed, error: resumeError } = await api.sb.functions.invoke('global-manifestos', { body: {
          action: 'resume-location-session', session_id: status.sessionId, device_id: deviceId(), manifest_ids: manifestIds,
        } });
        if (resumeError) throw resumeError;
        if (resumed?.ended === true) {
          if (Number(status.pendingSamples || 0) > 0) {
            setNotice('A operação anterior já foi encerrada no servidor. As posições offline estão sendo sincronizadas antes de iniciar a nova operação.', 'info');
            return;
          }
          await tracker.stop({ reason: 'server_session_already_ended', serverConfirmed: true, flushPending: true });
        } else if (resumed?.resumed === true && resumed?.tracking_token) {
          await tracker.start({
            sessionId: resumed.session_id,
            trackingToken: resumed.tracking_token,
            deviceId: deviceId(),
            userId,
            manifestIds,
            ingestUrl: `${api.supabaseUrl}/functions/v1/global-driver-location-ingest`,
            apiKey: api.supabaseAnonKey,
          });
          setNotice('Rastreamento operacional retomado para os manifestos ativos.');
          return;
        }
      }
      const { data: opened, error } = await api.sb.functions.invoke('global-manifestos', { body: {
        action: 'open-location-session', device_id: deviceId(), manifest_ids: manifestIds, disclosure_version: consentVersion,
      } });
      if (error || !opened?.session_id || !opened?.tracking_token) throw error || new Error('O servidor não retornou uma sessão GPS válida.');
      await tracker.start({
        sessionId: opened.session_id,
        trackingToken: opened.tracking_token,
        deviceId: deviceId(),
        userId,
        manifestIds,
        ingestUrl: `${api.supabaseUrl}/functions/v1/global-driver-location-ingest`,
        apiKey: api.supabaseAnonKey,
      });
      setNotice('Rastreamento operacional ativo para o(s) manifesto(s) em andamento.');
    } catch (error) {
      console.warn('[Global Driver] Reconciliação do rastreamento nativo falhou:', error?.message || error);
      setNotice('Não foi possível iniciar ou sincronizar o rastreamento nativo. A Torre manterá a última posição válida recebida.', 'error');
    } finally {
      busy = false;
    }
  };
  const wrapLogout = () => {
    if (logoutWrapped || typeof window.sair !== 'function') return;
    logoutWrapped = true;
    const original = window.sair;
    window.sair = async function (...args) {
      try {
        const status = await tracker?.getStatus?.();
        if (status?.active && status.sessionId) {
          await tracker.recordLogout({ sessionId: status.sessionId, deviceId: deviceId(), occurredAt: new Date().toISOString() });
          setNotice('Logout registrado na fila nativa de auditoria; será sincronizado assim que houver conexão. O rastreamento permanece vinculado à operação ativa.');
        }
      } catch (error) {
        console.error('[Global Driver] Não foi possível enfileirar auditoria de logout:', error?.message || error);
        setNotice('A auditoria de logout ainda não foi confirmada; mantenha a conexão e informe a central.', 'error');
      }
      return original.apply(this, args);
    };
  };
  const start = () => {
    wrapLogout();
    installPushListeners().catch(()=>{});
    if (!timer) timer = setInterval(reconcile, 30000);
    reconcile();
    window.addEventListener('pageshow', reconcile);
    window.addEventListener('online', reconcile);
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') reconcile(); });
    window.addEventListener('gd:native-push', () => { if (document.visibilityState === 'visible') reconcile(); });
    legacy()?.sb?.auth?.onAuthStateChange?.((event, session) => {
      if (event === 'SIGNED_OUT') {
        // Logout explícito já foi enfileirado antes de sair(); não apagar fila ligada a operação aberta.
        if (!session) {lastUserId = null;requestedPushUser=null;registeredPushUser=null;}
        return;
      }
      if (session) setTimeout(()=>reconcile(),0);
    });
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
  else start();
})();
