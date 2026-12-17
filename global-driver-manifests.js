/* Global Driver 3.0 — extensão aditiva do app legado. */
(() => {
  'use strict';
  const core = window.GlobalDriverCore;
  const legacy = window.GlobalDriverLegacy;
  if (!core || !legacy) return;

  const NOTICE = 'ATENÇÃO, MOTORISTA! Você está alterando a sequência originalmente planejada para este manifesto. Antes de confirmar, leia atentamente as observações operacionais, os horários agendados e os prazos estabelecidos para as entregas. A alteração poderá impactar o cumprimento dos compromissos assumidos com os clientes.';
  const ACK = 'Li e estou ciente das observações operacionais, dos agendamentos e dos prazos estabelecidos para as entregas deste manifesto.';
  const state = {
    manifests: [], pending: [], details: new Map(), active: null, form: null, invoices: [], rules: [],
    file: null, fileHash: '', fileUrl: '', route: null, routeId: null, sequence: [],
    driverManifests: [], driverOptions: [], driverOptionsLoaded: false, driverOptionsLoading: null, completedManifestLinks: [], driverBusy: false, driverRefreshPending: false, driverDataLoaded: false, driverLoadError: '', driverChannel: null, driverChannelUser: null, driverRefreshTimer: null, map: null, mapLayer: null, monitorMap: null, monitorLayer: null, monitorData: [], monitorGps: [], monitorLastValidGps: new Map(), monitorSelected: null, monitorTimer: null, monitorGpsTimer: null, monitorClockTimer: null, monitorChannel: null, monitorBusy: false, monitorRefreshQueued: false, monitorRefreshedAt: null, messageChannel: null, messageChannelUser: null,
    messageRows: new Map(), unreadByManifest: new Map(), alertedMessageIds: new Set(), messageRecoveryBusy: false, messageRecoveryLastAt: 0, messagePollTimer: null, messageToastTimer: null, messagePanelManifest: null, messagePanelSafe: false, messagePanelSendAllowed: false, messageSeenObserver: null, messageAudioContext: null,
    operationalSettings: null, settingsLoaded: false, settingsLoading: null, completionBusy: false, activeTrip: null, autoGroupedInvoiceCount: 0, resumeAfterForeground: false, resumeRequestVersion: 0, wasHidden: false
  };
  const esc = (value = '') => String(value).replace(/[&<>"']/g, (m) => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#039;' }[m]));
  const uuid = () => crypto.randomUUID();
  const localToIso = (value) => {
    if (!value) return null;
    const epoch = core.businessEpoch(String(value));
    return Number.isFinite(epoch) ? new Date(epoch).toISOString() : null;
  };
  const isoToLocal = (value) => {
    if (!value) return '';
    const date = new Date(value);
    if (!Number.isFinite(date.getTime())) return '';
    const parts = new Intl.DateTimeFormat('sv-SE', { timeZone:'America/Sao_Paulo', year:'numeric', month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit', hourCycle:'h23' }).formatToParts(date);
    const fields = Object.fromEntries(parts.filter((p) => p.type !== 'literal').map((p) => [p.type, p.value]));
    return `${fields.year}-${fields.month}-${fields.day}T${fields.hour}:${fields.minute}`;
  };
  const fmt = (value) => value ? new Date(value).toLocaleString('pt-BR', { dateStyle:'short', timeStyle:'short' }) : '—';
  const activeTripCurrentKey = () => `global-driver-active-trip-current:${legacy.perfil?.user_id||'anonymous'}`;
  const activeTripStorageKey = (manifestId) => `global-driver-active-trip:${legacy.perfil?.user_id||'anonymous'}:${manifestId}`;
  const readActiveTrip = (manifestId) => {
    const userId=legacy.perfil?.user_id;
    if(!userId)return null;
    let targetId=manifestId;
    if(!targetId){try{targetId=localStorage.getItem(activeTripCurrentKey());}catch(_){}targetId||=state.activeTrip?.manifest_id;}
    if(targetId){try{const saved=JSON.parse(localStorage.getItem(activeTripStorageKey(targetId))||'null');if(saved&&saved.user_id===userId&&String(saved.manifest_id)===String(targetId))return saved;}catch(_){}}
    return state.activeTrip?.user_id===userId&&(!targetId||String(state.activeTrip.manifest_id)===String(targetId))?state.activeTrip:null;
  };
  const requireUiPermission = (code) => {
    if (!legacy.hasPermission?.(code)) throw new Error(`Ação não autorizada. Permissão necessária: ${code}`);
  };
  const requireAnyUiPermission = (codes) => {
    if (!codes.some((code)=>legacy.hasPermission?.(code))) throw new Error('Ação não autorizada. Nenhuma permissão compatível foi concedida.');
  };
  const canDeleteDraft = () => legacy.perfil?.perfil === 'admin' && legacy.hasPermission?.('manifestos.delete_draft') === true;
  const checkUiOperation = (body) => {
    const profile=legacy.perfil?.perfil;
    if(body instanceof FormData){requireUiPermission('manifestos.import_pdf');requireAnyUiPermission(['manifestos.create','manifestos.edit']);return;}
    const action=String(body?.action||'');
    const direct={
      'start-manifest':'rotaIntegrada.start','complete-manifest':'rotaIntegrada.complete',
      'delivery-attempt-failed':'rotaIntegrada.delivery_attempt','calculate-route':'manifestos.edit',
      'save-route':'manifestos.edit','release':'manifestos.release','preview-reorder':'rotaIntegrada.reorder',
      'reorder':'rotaIntegrada.reorder','decide-change':'manifestos.approve','legacy-route-monitor':'monitoramento.view',
      'monitor-list':'gdMonitor.view','monitor-gps':'gdMonitor.view_gps','list-location-latest':'gdMonitor.view_gps',
      'list-unread-messages':profile==='motorista'?'rotaIntegrada.read_messages':'gdMonitor.read_messages',
      'set-native-tracking-test-driver':'config.manage_pilot','native-tracking-access':'rotaIntegrada.track',
      'open-location-session':'rotaIntegrada.track','update-location-session':'rotaIntegrada.track',
      'resume-location-session':'rotaIntegrada.track','close-location-session':'rotaIntegrada.track',
      'register-push-token':'rotaIntegrada.receive_notifications','unregister-push-token':'rotaIntegrada.receive_notifications'
    };
    if(action==='create-draft'){
      const id=String(body?.manifest?.id||'');
      requireUiPermission(state.manifests.some((item)=>String(item.id)===id)?'manifestos.edit':'manifestos.create');
    }else if(action==='list'||action==='get'){
      let code=profile==='motorista'?'rotaIntegrada.view':'manifestos.view';
      if(action==='get'&&document.getElementById('gdMonitor')&&!document.getElementById('gdMonitor').classList.contains('hidden'))code='gdMonitor.view';
      requireUiPermission(code);
    }else if(action==='list-location-history')requireAnyUiPermission(['gdMonitor.view_history','monitoramento.view_history']);
    else if(action==='list-driver-logout-audit')requireUiPermission('gdMonitor.view_history');
    else if(['list-messages','receive-message','read-message'].includes(action))requireUiPermission(profile==='motorista'?'rotaIntegrada.read_messages':'gdMonitor.read_messages');
    else if(action==='send-message')requireUiPermission(profile==='motorista'?'rotaIntegrada.send_message':'gdMonitor.send_message');
    else if(direct[action])requireUiPermission(direct[action]);
  };
  const saveActiveTrip = (trip) => {
    const userId=legacy.perfil?.user_id;if(!userId||!trip?.manifest_id)return null;
    state.activeTrip={...trip,user_id:userId,updated_at:new Date().toISOString()};
    try{localStorage.setItem(activeTripStorageKey(state.activeTrip.manifest_id),JSON.stringify(state.activeTrip));localStorage.setItem(activeTripCurrentKey(),String(state.activeTrip.manifest_id));}catch(_){showMessage('A viagem está ativa, mas este navegador não conseguiu persistir a retomada local.','gd-alert');}
    return state.activeTrip;
  };
  const clearActiveTrip = (manifestId) => {const saved=readActiveTrip(manifestId);const id=manifestId||saved?.manifest_id;if(id)try{localStorage.removeItem(activeTripStorageKey(id));}catch(_){}if(state.activeTrip?.manifest_id===id)state.activeTrip=null;try{if(!id||localStorage.getItem(activeTripCurrentKey())===String(id))localStorage.removeItem(activeTripCurrentKey());}catch(_){}};
  const invoke = async (body) => {
    checkUiOperation(body);
    const { data, error } = await legacy.sb.functions.invoke('global-manifestos', { body });
    if (error) {
      let detail = '';
      try { detail = (await error.context?.json?.())?.error || ''; } catch (_) {}
      throw new Error(detail || data?.error || error.message || 'Falha de comunicação com o serviço de manifestos.');
    }
    if (data?.error) throw new Error(data.error);
    return data;
  };
  const loadDriverOptions = async () => {
    requireUiPermission('manifestos.view');
    if (state.driverOptionsLoaded) return state.driverOptions;
    if (state.driverOptionsLoading) return state.driverOptionsLoading;
    state.driverOptionsLoading = (async () => {
      const drivers = [];
      const pageSize = 200;
      for (let offset = 0; offset <= 100000; offset += pageSize) {
        const page = await legacy.sb.rpc('global_driver_list_active_manifest_drivers', { p_limit:pageSize, p_offset:offset });
        if (page.error) throw new Error(page.error.message || 'Não foi possível listar os motoristas ativos.');
        const rows = Array.isArray(page.data) ? page.data : [];
        drivers.push(...rows.map((driver) => ({ ...driver, ativo:true })));
        if (rows.length < pageSize) break;
        if (offset === 100000) throw new Error('A lista de motoristas excedeu o limite seguro de paginação.');
      }
      state.driverOptions = drivers;
      state.driverOptionsLoaded = true;
      return drivers;
    })();
    try { return await state.driverOptionsLoading; }
    finally { state.driverOptionsLoading = null; }
  };
  const addStyles = () => {
    if (!document.querySelector('link[data-global-driver-manifest-css]')) {
      const link = document.createElement('link'); link.rel = 'stylesheet'; link.href = 'global-driver-manifests.css?v=driver-route-reorder-20261204'; link.dataset.globalDriverManifestCss = '1'; document.head.append(link);
    }
  };
  const addPage = () => {
    const main = document.querySelector('#app main');
    if (!main || document.getElementById('manifestos')) return;
    main.insertAdjacentHTML('beforeend', `
      <section id="manifestos" class="page hidden">
        <h1>Manifestos e rotas</h1>
        <div class="sub">Importar PDF → conferir informações → salvar e liberar para o motorista.</div>
        <div id="gdSummary" class="gd-stat"></div>
        <div id="gdPageMessage" class="gd-statusline" role="status"></div>
        <div class="gd-toolbar gd-primary-tools"><button id="gdNew" class="btn orange">Importar PDF (DANFE)</button><button id="gdRefresh" class="btn ghost">Atualizar</button><a class="btn ghost" href="#config" data-gd-open-config>Configurações operacionais</a></div>
        <details class="gd-secondary"><summary>Manifestos existentes e revisão administrativa</summary><div class="gd-secondary-grid"><div class="panel"><h2>Manifestos</h2><div id="gdManifestList" class="gd-list"><div class="gd-empty">Carregando…</div></div></div><div class="panel"><h2>Revisão administrativa</h2><div id="gdPendingList" class="gd-list"><div class="gd-empty">Nenhum alerta carregado.</div></div></div></div></details>
        <div id="gdEditor" class="panel"><div class="gd-empty">Importe um manifesto em PDF ou abra um existente.</div></div>
      </section>
      <div id="gdReorderModal" class="gd-modal" hidden role="dialog" aria-modal="true" aria-labelledby="gdReorderTitle"><div class="gd-modalbox"><div class="gd-toolbar"><h2 id="gdReorderTitle">Solicitar alteração de sequência</h2><button id="gdCloseReorder" class="gd-smallbtn">Fechar</button></div><div id="gdReorderContent"></div></div></div>
      <section id="gdMonitor" class="page hidden gd-control-tower"><h1>Torre de controle operacional</h1><div class="sub">Atualização automática sem recarregar. Posição e previsões só aparecem quando há dados válidos; navegadores móveis podem suspender atualizações em segundo plano.</div><div id="gdMonitorStats" class="gd-stat"></div><p class="gd-muted">OTD realizado compara a baixa registrada com o prazo/agendamento cadastrado; não mede pontualidade de chegada. A previsão considera somente ETAs de rota validada. GPS recente é definido pelo limite configurável.</p><div class="gd-monitor-filters"><input id="gdFilterSearch" type="search" placeholder="Motorista ou manifesto"><select id="gdFilterDriver"><option value="">Todos os motoristas</option></select><input id="gdFilterDateFrom" type="date" aria-label="Período inicial"><input id="gdFilterDateTo" type="date" aria-label="Período final"><select id="gdFilterStatus"><option value="">Todas as situações</option><option value="planned">Programado</option><option value="released">Liberado</option><option value="in_progress">Em viagem</option></select><select id="gdFilterRisk"><option value="">Todos os riscos</option><option value="red">Atraso</option><option value="yellow">Risco</option><option value="gray">Sem previsão/GPS</option><option value="green">Dentro do prazo</option></select><button id="gdMonitorRefresh" class="btn ghost">Atualizar agora</button></div><div class="gd-monitor-grid"><aside id="gdMonitorList" class="gd-monitor-list" aria-label="Motoristas e manifestos"></aside><div class="gd-monitor-main"><div id="gdMonitorMap" class="gd-map"></div><div id="gdMonitorDetail" class="gd-monitor-detail"><div class="gd-empty">Selecione um motorista ou manifesto para ver rota e eventos registrados.</div></div></div></div><p class="gd-muted">GPS atualiza quando há comunicação do dispositivo; não há trilha histórica, velocidade ou rumo persistidos nesta versão. O navegador pode interromper atividade com a tela bloqueada.</p></section>`);
  };
  const addNavigation = () => {
    addPage();
    const canManifests = legacy.hasScreenAccess?.('manifestos') === true;
    const canTower = legacy.hasScreenAccess?.('gdMonitor') === true;
    const canRouteMonitor = legacy.hasScreenAccess?.('monitoramento') === true;
    const aside = document.querySelector('#app aside');
    const monitor = document.querySelector('#app aside .navbtn[data-screen="monitoramento"]');
    if (aside && canManifests && !document.getElementById('gdNavManifests')) {
      const button = document.createElement('button'); button.id='gdNavManifests'; button.dataset.screen='manifestos'; button.className='navbtn'; button.textContent='▣ Manifestos'; button.addEventListener('click', () => openPage('manifestos', button));
      aside.insertBefore(button, monitor || null);
    }
    if (aside && canTower && !document.getElementById('gdNavMonitor')) {
      const button = document.createElement('button'); button.id='gdNavMonitor'; button.dataset.screen='gdMonitor'; button.className='navbtn'; button.textContent='◉ Torre de Controle'; button.addEventListener('click', () => openPage('gdMonitor', button));
      aside.insertBefore(button, monitor || null);
    }
    const mobile = document.querySelector('#app .mobile-nav');
    if (mobile && canManifests && !document.getElementById('gdMobileManifests')) {
      mobile.classList.add('gd-admin-nav');
      const button = document.createElement('button'); button.id='gdMobileManifests'; button.dataset.screen='manifestos'; button.className='adm'; button.innerHTML='<b>▣</b>Manifestos'; button.addEventListener('click', () => openPage('manifestos', button)); mobile.append(button);
    }
    if (mobile && canTower && !document.getElementById('gdMobileMonitor')) {
      const button = document.createElement('button'); button.id='gdMobileMonitor'; button.dataset.screen='gdMonitor'; button.className='adm'; button.innerHTML='<b>◉</b>Torre'; button.addEventListener('click', () => openPage('gdMonitor', button)); mobile.append(button);
    }
    if (mobile && canRouteMonitor && !document.getElementById('gdMobileRouteMonitor')) {
      const button = document.createElement('button'); button.id='gdMobileRouteMonitor'; button.dataset.screen='monitoramento'; button.className='adm'; button.innerHTML='<b>📍</b>Rotas'; button.addEventListener('click', () => legacy.show('monitoramento', button)); mobile.append(button);
    }
    const createButton=document.getElementById('gdNew');
    if(createButton)createButton.hidden=!(legacy.hasPermission?.('manifestos.create')&&legacy.hasPermission?.('manifestos.import_pdf'));
    const configLink=document.querySelector('[data-gd-open-config]');if(configLink)configLink.hidden=!legacy.hasPermission?.('config.view');
  };
  const openPage = (id, button) => {
    if (!legacy.show(id, button)) return;
    document.querySelector('#app main')?.classList.toggle('gd-fullwidth',id==='manifestos'||id==='gdMonitor');
    if (id === 'manifestos' && legacy.hasScreenAccess?.('manifestos')) loadAdminData().catch(showError);
    if (id === 'config' && legacy.perfil?.perfil === 'admin') loadOperationalSettings().catch(showError);
    if (id === 'gdMonitor' && legacy.hasScreenAccess?.('gdMonitor')) {
      if(legacy.hasPermission?.('gdMonitor.read_messages'))ensureMessageRealtime();
      if (legacy.perfil?.perfil === 'admin' && !state.settingsLoaded) loadOperationalSettings().catch(()=>{});
      loadMonitoring().catch(showError);
    }
  };
  const showMessage = (text, type = '') => {
    const target = document.getElementById('gdPageMessage');
    if (target) { target.className = `gd-statusline ${type}`; target.textContent = text || ''; }
  };
  const showError = (error) => { showMessage(error?.message || String(error), 'gd-alert danger'); };
  const hashBuffer = async (buffer) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', buffer))].map((x) => x.toString(16).padStart(2,'0')).join('');

  const DEFAULT_ORIGIN_ADDRESS = 'Mundial, Estrada Velha Guarulhos-São Miguel, 1971, Guarulhos - SP, Brasil';
  const settingValue = (key) => state.operationalSettings?.[key] == null ? '' : String(state.operationalSettings[key]);
  const numberOrNull = (value) => value === '' || value === null || value === undefined ? null : Number(value);
  const invalidateReleaseConfirmation = () => {
    if(!state.form)return;
    state.form.duty_confirmed=false;state.form.vehicle_confirmed=false;state.form.checklist_confirmed=false;state.form.review_confirmed=false;
    state.invoices.forEach((invoice)=>{invoice.confirmed=false;});
    const acknowledgement=document.getElementById('gdReleaseAck');if(acknowledgement)acknowledgement.checked=false;
  };
  const setEditorBusy = (busy) => document.getElementById('gdEditor')?.querySelectorAll('input,select,textarea,button').forEach((element)=>{element.disabled=busy;});
  const newForm = () => ({ id:uuid(), status:'draft', manifest_number:'', issue_date:'', driver_id:'', driver_name:'', vehicle_plate:'', vehicle_type:'', freight_number:'', origin_address:state.operationalSettings?.default_origin_address || DEFAULT_ORIGIN_ADDRESS, departure_at:'', max_shift_minutes:settingValue('max_shift_minutes'), max_continuous_drive_minutes:settingValue('max_continuous_drive_minutes'), break_minutes:settingValue('break_minutes'), safety_buffer_minutes:settingValue('safety_buffer_minutes'), duty_confirmed:false, vehicle_confirmed:false, checklist_confirmed:false, review_confirmed:false, total_volumes:'', real_weight_kg:'', taxed_weight_kg:'', total_invoice_value:'', original_observations:'', parsed_header:{} });
  const OPERATIONAL_COLUMNS = 'id,default_origin_address,max_shift_minutes,max_continuous_drive_minutes,break_minutes,average_service_minutes,safety_buffer_minutes,gps_stale_minutes,risk_warning_minutes,delay_tolerance_minutes,updated_at';
  const loadOperationalSettings = async () => {
    if(!legacy.hasPermission?.('config.view'))requireAnyUiPermission(['manifestos.create','manifestos.edit']);
    if (state.settingsLoaded) { renderOperationalConfig(); return state.operationalSettings; }
    if (state.settingsLoading) return state.settingsLoading;
    state.settingsLoading = (async () => {
      const { data, error } = await legacy.sb.from('global_driver_operational_settings').select(OPERATIONAL_COLUMNS).eq('id','global').maybeSingle();
      if (error || !data) {
        state.operationalSettings = { id:'global', default_origin_address:DEFAULT_ORIGIN_ADDRESS, max_shift_minutes:null, max_continuous_drive_minutes:null, break_minutes:null, average_service_minutes:null, safety_buffer_minutes:null, gps_stale_minutes:5, risk_warning_minutes:30, delay_tolerance_minutes:0 };
        state.settingsLoaded = false;
        renderOperationalConfig();
        const status=document.getElementById('gdSettingsMessage');
        if(status){status.textContent='Não foi possível carregar as configurações; confira acesso administrativo e disponibilidade da tabela.';status.className='gd-statusline gd-alert danger';}
        throw new Error('As configurações operacionais não foram carregadas. Tente novamente antes de importar um manifesto.');
      }
      state.operationalSettings = data;
      state.settingsLoaded = true;
      renderOperationalConfig();
      return data;
    })().finally(() => { state.settingsLoading = null; });
    return state.settingsLoading;
  };
  const renderOperationalConfig = () => {
    const page = document.getElementById('config');
    if (!page || legacy.perfil?.perfil !== 'admin' || !legacy.hasPermission?.('config.view')) return;
    let root = document.getElementById('gdOperationalConfig');
    if (!root) { root = document.createElement('div'); root.id='gdOperationalConfig'; page.append(root); }
    const s = state.operationalSettings || {};
    root.innerHTML = `<div class="panel gd-settings"><h2>Parâmetros operacionais de roteirização</h2><p class="gd-muted">Valores definidos pelo administrador. Campos numéricos sem cadastro permanecem vazios; não são presumidos.</p><div class="gd-formgrid"><label class="wide">Endereço padrão de origem<input data-gd-setting="default_origin_address" value="${esc(s.default_origin_address || DEFAULT_ORIGIN_ADDRESS)}"></label><label>Jornada máxima (min)<input type="number" min="1" data-gd-setting="max_shift_minutes" value="${esc(s.max_shift_minutes ?? '')}"></label><label>Direção contínua máxima (min)<input type="number" min="0" data-gd-setting="max_continuous_drive_minutes" value="${esc(s.max_continuous_drive_minutes ?? '')}"></label><label>Pausa/descanso (min)<input type="number" min="0" data-gd-setting="break_minutes" value="${esc(s.break_minutes ?? '')}"></label><label>Atendimento médio por entrega (min)<input type="number" min="0" data-gd-setting="average_service_minutes" value="${esc(s.average_service_minutes ?? '')}"></label><label>Margem de segurança (min)<input type="number" min="0" data-gd-setting="safety_buffer_minutes" value="${esc(s.safety_buffer_minutes ?? '')}"></label><h3 class="wide">Limites dos alertas da torre de controle</h3><label>GPS desatualizado após (min)<input type="number" min="1" max="1440" data-gd-setting="gps_stale_minutes" value="${esc(s.gps_stale_minutes ?? 5)}"></label><label>Alerta de risco antes do compromisso (min)<input type="number" min="0" max="1440" data-gd-setting="risk_warning_minutes" value="${esc(s.risk_warning_minutes ?? 30)}"></label><label>Tolerância de atraso após compromisso (min)<input type="number" min="0" max="1440" data-gd-setting="delay_tolerance_minutes" value="${esc(s.delay_tolerance_minutes ?? 0)}"></label></div><div class="gd-toolbar"><button type="button" id="gdSaveSettings" class="btn orange">Salvar configurações</button><span class="gd-muted">Novos manifestos usam estes padrões; endereço, jornada, direção contínua, pausas, atendimento e margem podem ser ajustados por viagem.</span></div><div id="gdSettingsMessage" class="gd-statusline" role="status"></div></div>`;
    const canEditSettings=legacy.hasPermission?.('config.edit')===true;root.querySelectorAll('[data-gd-setting]').forEach((field)=>field.disabled=!canEditSettings);root.querySelector('#gdSaveSettings').hidden=!canEditSettings;
    root.querySelector('#gdSaveSettings').addEventListener('click', async () => {
      if(!legacy.hasPermission?.('config.edit')){requireUiPermission('config.edit');return;}
      const status = root.querySelector('#gdSettingsMessage');
      const values = Object.fromEntries([...root.querySelectorAll('[data-gd-setting]')].map((el) => [el.dataset.gdSetting, el.value.trim()]));
      const required = ['max_shift_minutes','max_continuous_drive_minutes','break_minutes','average_service_minutes','safety_buffer_minutes','gps_stale_minutes','risk_warning_minutes','delay_tolerance_minutes'];
      for (const key of required) if (values[key] !== '' && (!Number.isInteger(Number(values[key])) || Number(values[key]) < (['max_shift_minutes','gps_stale_minutes'].includes(key) ? 1 : 0) || Number(values[key]) > 1440)) { status.textContent='Informe minutos inteiros entre 0 e 1440; a jornada deve ser maior que zero.'; status.className='gd-statusline gd-alert danger'; return; }
      if (!values.default_origin_address) { status.textContent='Informe o endereço padrão de origem.'; status.className='gd-statusline gd-alert danger'; return; }
      const row = { id:'global', default_origin_address:values.default_origin_address, max_shift_minutes:values.max_shift_minutes === '' ? null : Number(values.max_shift_minutes), max_continuous_drive_minutes:values.max_continuous_drive_minutes === '' ? null : Number(values.max_continuous_drive_minutes), break_minutes:values.break_minutes === '' ? null : Number(values.break_minutes), average_service_minutes:values.average_service_minutes === '' ? null : Number(values.average_service_minutes), safety_buffer_minutes:values.safety_buffer_minutes === '' ? null : Number(values.safety_buffer_minutes), gps_stale_minutes:Number(values.gps_stale_minutes||5), risk_warning_minutes:Number(values.risk_warning_minutes||30), delay_tolerance_minutes:Number(values.delay_tolerance_minutes||0), updated_at:new Date().toISOString() };
      status.textContent='Salvando…'; status.className='gd-statusline';
      try {
        const { error } = await legacy.sb.from('global_driver_operational_settings').upsert(row,{ onConflict:'id' });
        if (error) throw error;
        state.operationalSettings=row; state.settingsLoaded=true; status.textContent='Configurações salvas. Serão aplicadas aos próximos manifestos.'; status.className='gd-statusline gd-alert good';
      } catch (error) { status.textContent=error.message || 'Não foi possível salvar as configurações.'; status.className='gd-statusline gd-alert danger'; }
    });
  };
  const normalizeIdentity = (value) => String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  const matchExtractedDriver = (name, plate) => {
    const normalizedName=normalizeIdentity(name);
    if(!normalizedName)return null;
    const candidates=(state.driverOptions||[]).filter((driver)=>normalizeIdentity(driver.nome)===normalizedName);
    if(candidates.length!==1)return null;
    const profilePlate=normalizeIdentity(candidates[0].placa);
    const extractedPlate=normalizeIdentity(plate);
    if(profilePlate&&extractedPlate&&profilePlate!==extractedPlate)return null;
    return candidates[0];
  };
  let tesseractScriptPromise = null;
  const loadTesseract = () => {
    if (window.Tesseract?.createWorker) return Promise.resolve(window.Tesseract);
    if (!tesseractScriptPromise) {
      tesseractScriptPromise = new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.src = 'https://cdn.jsdelivr.net/npm/tesseract.js@7.0.0/dist/tesseract.min.js';
        script.async = true;
        script.onload = () => window.Tesseract?.createWorker ? resolve(window.Tesseract) : reject(new Error('A biblioteca de OCR não carregou corretamente.'));
        script.onerror = () => reject(new Error('Não foi possível carregar o OCR. Verifique a conexão e tente novamente.'));
        document.head.append(script);
      }).catch((error) => { tesseractScriptPromise = null; throw error; });
    }
    return tesseractScriptPromise;
  };
  const rotateOcrCanvas = (source, degrees) => {
    if (!degrees) return source;
    const rotated = document.createElement('canvas');
    rotated.width = source.height; rotated.height = source.width;
    const context = rotated.getContext('2d');
    if (!context) throw new Error('Não foi possível preparar a imagem para OCR.');
    context.translate(rotated.width / 2, rotated.height / 2);
    context.rotate(degrees * Math.PI / 180);
    context.drawImage(source, -source.width / 2, -source.height / 2);
    return rotated;
  };
  const ocrScannedPdf = async (pdf) => {
    const Tesseract = await loadTesseract();
    let lastProgress = -10;
    const worker = await Tesseract.createWorker('por+eng', 1, {
      workerPath: 'https://cdn.jsdelivr.net/npm/tesseract.js@7.0.0/dist/worker.min.js',
      logger: (message) => {
        if (message.status !== 'recognizing text') return;
        const progress = Math.floor((message.progress || 0) * 100);
        if (progress === 100 || progress - lastProgress >= 20) {
          lastProgress = progress;
          showMessage(`PDF escaneado: OCR local em andamento (${progress}%).`, 'gd-alert');
        }
      }
    });
    const pagesText = [];
    try {
      await worker.setParameters({ tessedit_pageseg_mode: '6' });
      for (let pageNo = 1; pageNo <= pdf.numPages; pageNo++) {
        showMessage(`PDF escaneado: OCR local na página ${pageNo} de ${pdf.numPages}.`, 'gd-alert');
        const page = await pdf.getPage(pageNo);
        const pageBox = page.view || [0, 0, 612, 792];
        const scale = Math.min(4, 3000 / Math.max(pageBox[2] - pageBox[0], pageBox[3] - pageBox[1]));
        const viewport = page.getViewport({ scale });
        const source = document.createElement('canvas');
        source.width = Math.ceil(viewport.width); source.height = Math.ceil(viewport.height);
        const context = source.getContext('2d');
        if (!context) throw new Error('Não foi possível rasterizar a página do PDF.');
        await page.render({ canvasContext: context, viewport }).promise;

        let best = { text: '', score: -1 };
        for (const rotation of [0, 270, 90, 180]) {
          let candidateCanvas = source;
          try {
            if (rotation) candidateCanvas = rotateOcrCanvas(source, rotation);
            const { data } = await worker.recognize(candidateCanvas, { rotateAuto: true }, { text: true });
            const text = String(data?.text || '');
            const candidate = core.extractOcrManifestHeader(text);
            const score = candidate.invoices.length * 10000 + (candidate.manifest_number ? 1500 : 0) + Number(data?.confidence || 0);
            if (score > best.score) best = { text, score };
            if (candidate.invoices.length && candidate.manifest_number) break;
          } finally {
            if (candidateCanvas !== source) { candidateCanvas.width = 0; candidateCanvas.height = 0; }
          }
        }
        pagesText.push(best.text);
        source.width = 0; source.height = 0;
      }
    } finally {
      await worker.terminate();
    }
    return pagesText.join('\n\n');
  };
  const resolveRestrictionAssociations = (rules, preserveManual = false) => {
    const resolved = core.matchOrderRestrictions({ rules }, state.invoices);
    return resolved.map((rule, index) => {
      const previous = rules[index] || {};
      const manuallyAudited = previous.association_status === 'confirmed' &&
        (previous.association_source === 'manual' || previous.confirmada_por);
      return preserveManual && manuallyAudited ? { ...rule, ...previous } : rule;
    });
  };
  const parsePdf = async (file) => {
    if (!file || file.size < 5 || file.size > 20 * 1024 * 1024) throw new Error('Selecione um PDF de até 20 MB.');
    const buffer = await file.arrayBuffer();
    if (new TextDecoder().decode(buffer.slice(0,5)) !== '%PDF-') throw new Error('O arquivo selecionado não tem assinatura válida de PDF.');
    const sha = await hashBuffer(buffer);
    const pdfjs = await import('https://cdnjs.cloudflare.com/ajax/libs/pdf.js/4.10.38/pdf.min.mjs');
    pdfjs.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/4.10.38/pdf.worker.min.mjs';
    const pdf = await pdfjs.getDocument({ data:new Uint8Array(buffer) }).promise;
    const lines = [];
    for (let pageNo=1; pageNo<=pdf.numPages; pageNo++) {
      const page = await pdf.getPage(pageNo);
      const content = await page.getTextContent();
      const grouped = core.groupPdfTextItems(content.items);
      for (const row of grouped) lines.push({ page:pageNo, y:row.y, text:row.text, items:row.items });
    }
    let extracted = core.extractManifestHeader(lines);
    let ocrAttempted = false, ocrError = null;
    if (!extracted.invoices.length) {
      ocrAttempted = true;
      try {
        const ocrText = await ocrScannedPdf(pdf);
        extracted = core.extractOcrManifestHeader(ocrText);
      } catch (error) { ocrError = error?.message || 'Falha desconhecida no OCR.'; }
    }
    state.file = file; state.fileHash = sha; state.fileUrl = URL.createObjectURL(file);
    state.form = newForm(); state.form.parsed_header = extracted;
    state.form.manifest_number = extracted.manifest_number || '';
    state.form.issue_date = extracted.issue_date || '';
    state.form.driver_name = extracted.driver_name || '';
    await loadDriverOptions();
    const matchedDriver=matchExtractedDriver(extracted.driver_name,extracted.vehicle_plate);
    if(matchedDriver){state.form.driver_id=matchedDriver.user_id;state.form.driver_name=matchedDriver.nome||matchedDriver.email||extracted.driver_name;}
    state.form.vehicle_plate = extracted.vehicle_plate || '';
    state.form.vehicle_type = extracted.vehicle_type || '';
    state.form.freight_number = extracted.freight_number || '';
    state.form.total_volumes = extracted.totals?.volumes ?? '';
    state.form.real_weight_kg = extracted.totals?.real_weight_kg ?? '';
    state.form.taxed_weight_kg = extracted.totals?.taxed_weight_kg ?? '';
    state.form.total_invoice_value = extracted.totals?.invoice_value ?? '';
    state.form.original_observations = extracted.original_observations || '';
    state.invoices = (extracted.invoices.length ? extracted.invoices : [{ invoice_number:'', recipient:'', address:'', city:'', state:'', volumes:'', real_weight_kg:'', taxed_weight_kg:'', invoice_value:'', order_number:'', order_number_source:'unknown', service_minutes:'', confirmed:false }]).map((x) => ({ ...x, id:uuid(), stop_id:uuid(), document_order_number:x.order_number_source==='document_explicit'?String(x.order_number||''):null, order_number_source:x.order_number_source || 'unknown', service_minutes:settingValue('average_service_minutes'), confirmed:false }));
    state.rules = resolveRestrictionAssociations(core.parseOperationalNotes(state.form.original_observations).rules);
    state.autoGroupedInvoiceCount=0;
    const grouping=core.suggestCompatibleStopGroups(state.invoices,state.rules);
    grouping.groups.forEach((indices)=>{const sharedStop=state.invoices[indices[0]]?.stop_id;if(!sharedStop)return;indices.slice(1).forEach((index)=>{state.invoices[index].stop_id=sharedStop;state.autoGroupedInvoiceCount++;});});
    state.active = state.form.id; state.activeDetail = null; state.route = null; state.routeId = null;
    await renderEditor();
    if (ocrError) showMessage(`PDF sem texto selecionável; o OCR não pôde ser concluído: ${ocrError} Nenhum manifesto foi salvo.`, 'gd-alert danger');
    else if (ocrAttempted && extracted.invoices.length) showMessage(`PDF escaneado lido por OCR local. ${extracted.invoices.length} entrega(s) candidata(s) carregada(s); confira todos os campos no documento antes de salvar.`, 'gd-alert');
    else if (ocrAttempted) showMessage('O PDF foi lido por OCR, mas nenhuma NF foi identificada com segurança. Nenhum manifesto foi salvo; confira o arquivo ou inclua as entregas manualmente.', 'gd-alert danger');
    else if (!extracted.original_observations) showMessage('PDF importado. Confira os dados; complete apenas o que não foi identificado com segurança.', 'gd-alert');
    else showMessage('PDF importado. Compromissos e prazos foram vinculados automaticamente quando a identificação documental é única; revise apenas os avisos de exceção.', 'gd-alert');
  };
  const invoiceOptions = (selected = '') => '<option value="">Escolha somente para resolver esta exceção</option>' + state.invoices.map((n, i) => `<option value="${i}" ${String(i)===String(selected)?'selected':''}>NF ${esc(n.invoice_number || `sem número (${i+1})`)} — ${esc(n.recipient || 'destinatário')}</option>`).join('');
  const ruleLabel = (kind) => ({ appointment:'Agendamento', deadline:'Prazo limite', safety_equipment:'Equipamentos de segurança', vehicle_context_review:'Contexto do veículo', unresolved:'Regra não identificada' }[kind] || kind || 'Restrição');
  const isGuidanceOnlyAppointment = (rule) => core.isSafeUnlinkedAppointment({ required:rule.required!==false,kind:rule.kind,scope:rule.scope,association_status:rule.association_status,reference:rule.order_number||rule.excluded_order_number||rule.invoice_number,original_text:rule.original_text||state.form?.original_observations,at_local:rule.at_local||(rule.date&&rule.time?`${rule.date}T${rule.time}`:'') });
  const associationLabel = (rule) => isGuidanceOnlyAppointment(rule) ? 'Orientação operacional (sem NF vinculada)' : rule.association_status==='not_applicable' ? 'Não aplicável' : rule.association_status==='matched_from_document' ? 'Identificado no PDF' : rule.association_status==='confirmed' ? 'Revisado pelo administrador' : 'Revisão necessária';
  const ruleGroups = () => {
    const groups=[];
    state.rules.forEach((rule,index)=>{
      const ref=rule.kind==='appointment'?rule.order_number:rule.kind==='deadline'?rule.excluded_order_number:null;
      const invoiceRef=rule.invoice_number||null;
      const key=ref?`pedido:${String(ref).toLocaleLowerCase()}`:invoiceRef?`nf:${String(invoiceRef).replace(/^0+/, '')}`:`regra:${index}`;
      let group=groups.find((item)=>item.key===key);
      if(!group){group={key,reference:ref||'',indices:[],target_index:null,target_conflict:false,appointment_targets:new Set(),target_candidates:new Set()};groups.push(group);}
      group.indices.push(index);
      if(Number.isInteger(rule.target_index)){group.target_candidates.add(rule.target_index);if(rule.kind==='appointment')group.appointment_targets.add(rule.target_index);}
    });
    groups.forEach((group)=>{
      if(group.appointment_targets.size===1){
        group.target_index=[...group.appointment_targets][0];
        group.indices.forEach((index)=>{if(state.rules[index].kind==='deadline')state.rules[index].target_index=group.target_index;});
      }else if(group.appointment_targets.size>1){group.target_conflict=true;}
      else if(group.target_candidates.size===1)group.target_index=[...group.target_candidates][0];
      else if(group.target_candidates.size>1)group.target_conflict=true;
      delete group.appointment_targets;delete group.target_candidates;
    });
    return groups;
  };
  const renderRuleGroup = (group, groupIndex) => {
    const related=group.indices.map((i)=>state.rules[i]);
    const needsInvoice=related.some((rule)=>['appointment','deadline'].includes(rule.kind));
    const needsManualTarget=needsInvoice&&related.some((rule)=>rule.scope!=='manifesto')&&(group.target_index===null||group.target_conflict||related.some((rule)=>rule.association_status==='unresolved'))&&related.some((rule)=>!isGuidanceOnlyAppointment(rule));
    const canResolveManually=legacy.perfil?.perfil==='admin';
    const selector=needsManualTarget&&canResolveManually?`<label class="gd-rule-target">Corrigir associação${group.reference?` do pedido ${esc(group.reference)}`:''} <span class="gd-muted">Nenhum vínculo foi presumido. Selecione a NF somente após conferir o documento; a resolução será auditada.</span><select data-gd-rule-group="${groupIndex}">${invoiceOptions(group.target_index??'')}</select></label>`:'';
    const manualNotice=needsManualTarget&&!canResolveManually?'<div class="gd-alert">Esta exceção exige revisão administrativa; nenhuma NF foi vinculada.</div>':'';
    return `<section class="gd-rule-group">${selector}${manualNotice}${group.indices.map((index)=>{
      const rule=state.rules[index],assoc=rule.association_status||'unresolved',hasTime=['appointment','deadline'].includes(rule.kind);
      const guidanceOnly=isGuidanceOnlyAppointment(rule);
      const valueDate=rule.date||(rule.at_local||'').slice(0,10),valueTime=rule.time||(rule.at_local||'').slice(11,16);
      const timeLabel=valueDate&&valueTime?`${valueDate} ${valueTime}`:'Data/hora não identificada';
      const timeEdit=hasTime?`<details class="gd-rule-source" ${!valueDate||!valueTime?'open':''}><summary>${!valueDate||!valueTime?'Informar dado ausente':'Corrigir data ou hora (opcional)'}</summary><div class="gd-rule-datetime"><label>Data<input type="date" data-gd-rule-date="${index}" value="${esc(valueDate)}"></label><label>Hora<input type="time" data-gd-rule-time="${index}" value="${esc(valueTime)}"></label></div></details>`:'';
      const contextReview=rule.kind==='vehicle_context_review'?`<details class="gd-rule-source" open><summary>Revisão necessária do contexto do veículo</summary><label>Interpretação após conferir o PDF<select data-gd-context-review="${index}"><option value="">Pendente de confirmação</option><option value="ppe_only" ${rule.manual_resolution==='ppe_only'?'selected':''}>Confirmo que esta menção não exige tipo de veículo; o requisito de EPI permanece</option></select></label></details>`:'';
      const equipment=rule.kind==='safety_equipment'&&(rule.items||[]).length?`<span class="gd-tag">${esc((rule.items||[]).join(', '))}</span>`:'';
      const reason=assoc==='unresolved'?guidanceOnly?'<div class="gd-muted">A associação à NF não é inequívoca. Agendamento e observação do PDF permanecem como orientação operacional; nenhuma NF foi presumida.</div>':`<div class="gd-alert danger">${esc(rule.association_reason||'Não foi possível identificar uma única NF para esta regra. Nenhum vínculo foi criado automaticamente.')}</div>`:'';
      const identified=assoc==='matched_from_document'?`<div class="gd-muted">${esc(rule.association_basis==='document_order'?'Pedido identificado no PDF':rule.association_basis==='document_invoice_number'?'NF identificada no PDF':rule.association_basis==='document_order_and_invoice'?'Pedido e NF conferem no PDF':rule.association_basis==='single_invoice_manifest'?'Única NF do manifesto':rule.association_basis==='manifest_scope'?'Prazo aplicado ao manifesto':'Identificação documental única')}</div>`:'';
      return `<div class="gd-rule-line"><div class="gd-rule-heading"><b>${esc(ruleLabel(rule.kind))}</b><span class="gd-tag ${guidanceOnly?'ok':['unresolved','needs_review'].includes(assoc)?'warn':'ok'}">${esc(associationLabel(rule))}</span></div>${identified}${reason}${equipment}${hasTime?`<div class="gd-muted">${esc(timeLabel)}</div>`:''}${timeEdit}${contextReview}</div>`;
    }).join('')}</section>`;
  };
  const renderEditor = async () => {
    const target=document.getElementById('gdEditor');
    if(!target||!state.form)return;
    await loadDriverOptions();
    const selectedDriver=(state.driverOptions||[]).find((item)=>item.user_id===state.form.driver_id);
    if(selectedDriver)state.form.driver_name=selectedDriver.nome||selectedDriver.email||selectedDriver.user_id;
    const drivers=(state.driverOptions||[]).map((d)=>`<option value="${esc(d.user_id)}" ${d.user_id===state.form.driver_id?'selected':''}>${esc(d.nome||d.user_id)}</option>`).join('');
    const pdfPreview=state.fileUrl||state.form.pdf_signed_url;
    const settingsComplete=['max_shift_minutes','max_continuous_drive_minutes','break_minutes','safety_buffer_minutes'].every((key)=>state.form[key]!==null&&state.form[key]!==undefined&&state.form[key]!=='')&&state.invoices.every((invoice)=>invoice.service_minutes!==null&&invoice.service_minutes!==undefined&&invoice.service_minutes!=='');
    target.innerHTML=`<div class="gd-toolbar gd-editor-title"><h2>${state.file?'Conferir importação':state.active?'Manifesto '+esc(state.form.manifest_number||''):'Novo manifesto'}</h2>${state.form.status==='draft'&&state.active&&canDeleteDraft()?'<button id="gdDeleteActiveDraft" type="button" class="btn danger">Excluir rascunho</button>':''}<button id="gdCloseEditor" class="gd-smallbtn">Fechar</button></div>
      ${!settingsComplete?'<div class="gd-alert">Alguns parâmetros operacionais ainda não estão cadastrados. O rascunho poderá ser salvo, mas a liberação aguardará o cadastro em <a href="#config" data-gd-open-config>Configurações</a>.</div>':''}
      ${!String(state.form.origin_address||'').trim()?'<div class="gd-alert">A origem está pendente. O rascunho pode ser salvo; confirme o ponto real de saída antes do cálculo. O endereço padrão não será aplicado retroativamente.</div>':''}
      ${state.form.parsed_header?.warnings?.length?`<div class="gd-alert">${state.form.parsed_header.warnings.map(esc).join('<br>')}</div>`:''}
      ${pdfPreview?`<details class="gd-document"><summary><span class="btn ghost">Visualizar documento</span></summary><iframe class="gd-pdf" title="Prévia do manifesto PDF" src="${esc(pdfPreview)}"></iframe></details>`:'<div class="gd-muted">PDF original indisponível para comparação neste manifesto.</div>'}
      <section class="gd-card"><h3>Saída e motorista</h3><div class="gd-formgrid gd-trip-grid">
       <label>Manifesto *<input data-gd-field="manifest_number" value="${esc(state.form.manifest_number)}"></label>
       <label>Motorista<select data-gd-field="driver_id"><option value="">Selecione se não identificado</option>${drivers}</select></label>
       <label>Partida<input data-gd-field="departure_at" type="datetime-local" value="${esc(state.form.departure_at)}"></label>
       <label>Origem<input data-gd-field="origin_address" value="${esc(state.form.origin_address)}" placeholder="${esc(DEFAULT_ORIGIN_ADDRESS)}"></label>
      </div><details class="gd-trip-details"><summary>Mais dados da viagem e limites (ajustáveis nesta viagem)</summary><div class="gd-formgrid">
       <label>Data de emissão<input data-gd-field="issue_date" type="date" value="${esc(state.form.issue_date)}"></label><label>Placa<input data-gd-field="vehicle_plate" value="${esc(state.form.vehicle_plate)}"></label><label>Tipo de veículo<input data-gd-field="vehicle_type" value="${esc(state.form.vehicle_type)}"></label><label>Referência de frete<input data-gd-field="freight_number" value="${esc(state.form.freight_number)}"></label>
       <label>Jornada máxima (min) · antes do cálculo<input data-gd-field="max_shift_minutes" type="number" min="1" value="${esc(state.form.max_shift_minutes)}"></label><label>Direção contínua máxima (min) · antes do cálculo<input data-gd-field="max_continuous_drive_minutes" type="number" min="0" value="${esc(state.form.max_continuous_drive_minutes)}"></label><label>Pausa/descanso (min) · antes do cálculo<input data-gd-field="break_minutes" type="number" min="0" value="${esc(state.form.break_minutes)}"></label>
       <label>Volumes totais<input data-gd-field="total_volumes" type="number" min="0" value="${esc(state.form.total_volumes)}"></label><label>Peso real total (kg)<input data-gd-field="real_weight_kg" type="number" min="0" step="0.001" value="${esc(state.form.real_weight_kg)}"></label><label>Peso taxado total (kg)<input data-gd-field="taxed_weight_kg" type="number" min="0" step="0.001" value="${esc(state.form.taxed_weight_kg)}"></label><label>Valor total das NFs (R$)<input data-gd-field="total_invoice_value" type="number" min="0" step="0.01" value="${esc(state.form.total_invoice_value)}"></label>
       <label>Margem de segurança desta viagem (min) · antes do cálculo<input data-gd-field="safety_buffer_minutes" type="number" min="0" value="${esc(state.form.safety_buffer_minutes??settingValue('safety_buffer_minutes'))}"></label>
      </div></details><details class="gd-trip-details"><summary>Corrigir texto original do PDF</summary><label>Texto lido/transcrito<textarea rows="4" data-gd-field="original_observations">${esc(state.form.original_observations)}</textarea></label><button id="gdInterpret" class="btn ghost" type="button">Atualizar interpretação</button><p class="gd-muted">Vínculos documentais únicos são automáticos. O sistema não associa quando há ambiguidade; somente essas exceções exigem correção auditada.</p></details></section>
      <section class="gd-card"><div class="gd-toolbar"><div><h3>Entregas</h3><p class="gd-muted">Revise ou complete somente os dados indispensáveis que não foram identificados no PDF antes da liberação.</p></div><button id="gdAddInvoice" class="btn ghost">Adicionar entrega</button></div><div class="gd-tablewrap"><table class="gd-invoice-table"><thead><tr><th>NF</th><th>Destinatário</th><th>Endereço</th><th>Cidade/UF</th><th>Vol.</th><th>Outros dados</th></tr></thead><tbody id="gdInvoices">${state.invoices.map(renderInvoice).join('')}</tbody></table></div></section>
      <section class="gd-card gd-operational-summary"><h3>Observações operacionais</h3>${state.form.original_observations?`<div class="gd-observations">${esc(state.form.original_observations)}</div>`:'<div class="gd-muted">Nenhuma observação extraída do documento.</div>'}<div id="gdRules">${ruleGroups().map(renderRuleGroup).join('')||'<div class="gd-empty">Nenhuma restrição interpretada; confira o texto original antes de liberar.</div>'}</div>${(state.activeDetail?.audit||[]).filter((entry)=>entry.evento==='restriction_association_confirmed').length?`<details class="gd-audit"><summary>Auditoria das associações pedido–NF</summary>${(state.activeDetail.audit||[]).filter((entry)=>entry.evento==='restriction_association_confirmed').map((entry)=>`<div><b>${esc(entry.detalhes?.order_reference||'Pedido')}</b> · NF ${esc(entry.detalhes?.invoice_number||'—')} · administrador ${esc(entry.ator_id)} · ${esc(fmt(entry.registrado_em))}</div>`).join('')}</details>`:''}</section>
      <div class="gd-actions">${['draft','planned'].includes(state.form.status)?`<label class="gd-release-ack"><input id="gdReleaseAck" type="checkbox" ${state.form.review_confirmed===true?'checked':''}><span>Confirmo que conferi as notas, os endereços, motorista, origem/partida, veículo, jornada e observações/restrições operacionais.</span></label><button id="gdComplete" class="btn orange" ${state.completionBusy?'disabled':''}>${state.completionBusy?'Processando…':'Salvar e liberar para o motorista'}</button>`:state.form.status==='released'&&!state.form.started_at?`<button id="gdRecalculateRoute" class="btn ghost" ${state.completionBusy?'disabled':''}>${state.completionBusy?'Processando…':'Recalcular rota'}</button><span class="gd-muted">A rota só pode ser recalculada antes do início do manifesto.</span>`:`<span class="gd-tag ok">Manifesto já iniciado ou concluído</span>`}</div>
      <div id="gdEditorMessage" class="gd-statusline" role="status"></div><div id="gdRouteResult"></div>`;
    const existingManifest=state.manifests.some((item)=>String(item.id)===String(state.form.id));
    const canEdit=legacy.hasPermission?.(existingManifest?'manifestos.edit':'manifestos.create')===true;
    const canRelease=legacy.hasPermission?.('manifestos.release')===true&&legacy.hasPermission?.('manifestos.edit')===true;
    target.querySelectorAll('[data-gd-field],[data-gd-invoice-field],[data-gd-invoice-extra],[data-gd-invoice-stop],[data-gd-rule-date],[data-gd-rule-time],[data-gd-rule-group],[data-gd-context-review],[data-gd-reorder-move]').forEach((field)=>{field.disabled=!canEdit;});
    for(const id of ['gdAddInvoice','gdInterpret']){const button=document.getElementById(id);if(button)button.hidden=!canEdit;}
    target.querySelectorAll('[data-gd-remove-invoice]').forEach((button)=>button.hidden=!canEdit);
    const releaseButton=document.getElementById('gdComplete');if(releaseButton)releaseButton.hidden=!(canEdit&&canRelease);
    const recalculateButton=document.getElementById('gdRecalculateRoute');if(recalculateButton)recalculateButton.hidden=!legacy.hasPermission?.('manifestos.edit');
    target.querySelectorAll('tr[data-gd-invoice]').forEach((tr,index)=>{
      const invoice=state.invoices[index];if(!invoice)return;
      const holder=tr.querySelector('[data-gd-invoice-extra]');
      const fields=holder.querySelector('.gd-invoice-extra-fields');
      const label=document.createElement('label');label.textContent='Agrupar na mesma parada (somente endereço comprovadamente igual)';
      const select=document.createElement('select');select.dataset.gdInvoiceStop=String(index);
      const separate=document.createElement('option');separate.value='__new__';separate.textContent='Manter parada separada';select.append(separate);
      const groups=new Map();state.invoices.forEach((item,i)=>{if(!groups.has(item.stop_id))groups.set(item.stop_id,{invoice:item,index:i});});
      [...groups.entries()].forEach(([stopId,group],groupIndex)=>{const option=document.createElement('option');option.value=stopId;option.textContent=`Parada ${groupIndex+1} · NF ${group.invoice.invoice_number||group.index+1} · ${group.invoice.recipient||'destinatário'}`;select.append(option);});
      select.value=invoice.stop_id;label.append(select);fields.append(label);
    });
    if(state.completionBusy)setEditorBusy(true);
    target.querySelector('#gdCloseEditor').addEventListener('click',()=>{state.form=null;state.file=null;if(state.fileUrl)URL.revokeObjectURL(state.fileUrl);state.fileUrl='';target.innerHTML='<div class="gd-empty">Importe um manifesto em PDF ou abra um existente.</div>';});
    target.querySelector('#gdDeleteActiveDraft')?.addEventListener('click',(event)=>deleteDraft(state.active,event.currentTarget));
    target.querySelectorAll('[data-gd-open-config]').forEach((a)=>a.addEventListener('click',(event)=>{event.preventDefault();openPage('config');}));
    target.querySelectorAll('[data-gd-field]').forEach((el)=>{const update=()=>{state.form[el.dataset.gdField]=el.value;if(el.dataset.gdField==='driver_id'){const driver=(state.driverOptions||[]).find((item)=>item.user_id===el.value);state.form.driver_name=driver?.nome||null;}invalidateReleaseConfirmation();};el.addEventListener('input',update);el.addEventListener('change',update);});
    target.querySelectorAll('[data-gd-invoice-field]').forEach((el)=>{const update=()=>{const invoice=state.invoices[Number(el.dataset.gdInvoice)];if(invoice){const field=el.dataset.gdInvoiceField;invoice[field]=el.value;if(field==='order_number'){invoice.order_number_source=String(el.value||'').trim()?(invoice.document_order_number&&String(invoice.document_order_number)===String(el.value)?'document_explicit':'admin_confirmed'):'unknown';}if(field==='order_number_source'&&el.value==='document_explicit'&&(!invoice.document_order_number||String(invoice.document_order_number)!==String(invoice.order_number||'')))invoice.order_number_source=String(invoice.order_number||'').trim()?'admin_confirmed':'unknown';}invalidateReleaseConfirmation();};el.addEventListener('input',update);el.addEventListener('change',()=>{update();if(['order_number','order_number_source'].includes(el.dataset.gdInvoiceField)){state.rules=resolveRestrictionAssociations(state.rules,true);renderEditor();}});});
    target.querySelectorAll('[data-gd-invoice-stop]').forEach((el)=>el.addEventListener('change',()=>{const invoice=state.invoices[Number(el.dataset.gdInvoiceStop)];if(!invoice)return;invalidateReleaseConfirmation();invoice.stop_id=el.value==='__new__'?uuid():el.value;renderEditor();}));
    target.querySelectorAll('[data-gd-rule-group]').forEach((el)=>el.addEventListener('change',()=>{const group=ruleGroups()[Number(el.dataset.gdRuleGroup)];if(!group)return;invalidateReleaseConfirmation();const selected=el.value===''?null:Number(el.value);group.indices.forEach((i)=>{const rule=state.rules[i];if(['appointment','deadline'].includes(rule.kind)&&rule.scope!=='manifesto'){rule.target_index=selected;rule.association_status=selected===null?'unresolved':'confirmed';rule.association_source=selected===null?null:'manual';rule.association_basis=selected===null?null:'manual_admin_selection';}});renderEditor();}));
    target.querySelectorAll('[data-gd-rule-date]').forEach((el)=>el.addEventListener('input',()=>{const rule=state.rules[Number(el.dataset.gdRuleDate)];if(rule){invalidateReleaseConfirmation();rule.date=el.value;if(rule.kind==='appointment')rule.at_local=`${el.value}T${rule.time||(rule.at_local||'').slice(11,16)}`;}}));
    target.querySelectorAll('[data-gd-rule-time]').forEach((el)=>el.addEventListener('input',()=>{const rule=state.rules[Number(el.dataset.gdRuleTime)];if(rule){invalidateReleaseConfirmation();rule.time=el.value;if(rule.kind==='appointment')rule.at_local=`${rule.date||(rule.at_local||'').slice(0,10)}T${el.value}`;}}));
    target.querySelectorAll('[data-gd-context-review]').forEach((el)=>el.addEventListener('change',()=>{const rule=state.rules[Number(el.dataset.gdContextReview)];if(rule){invalidateReleaseConfirmation();rule.manual_resolution=el.value;rule.association_status=el.value==='ppe_only'?'not_applicable':'needs_review';renderEditor();}}));
    target.querySelector('#gdAddInvoice').addEventListener('click',()=>{invalidateReleaseConfirmation();state.invoices.push({id:uuid(),stop_id:uuid(),invoice_number:'',series:'',recipient:'',address:'',city:'',state:'',volumes:'',real_weight_kg:'',taxed_weight_kg:'',invoice_value:'',order_number:'',order_number_source:'unknown',service_minutes:settingValue('average_service_minutes'),confirmed:false});renderEditor();});
    target.querySelectorAll('[data-gd-remove-invoice]').forEach((el)=>el.addEventListener('click',()=>{if(state.invoices.length<=1){showEditorMessage('O manifesto precisa conter ao menos uma NF.','error');return;}invalidateReleaseConfirmation();const removed=Number(el.dataset.gdRemoveInvoice);state.invoices.splice(removed,1);state.rules.forEach((r)=>{if(r.target_index===removed){r.target_index=null;r.association_status='unresolved';}else if(Number.isInteger(r.target_index)&&r.target_index>removed)r.target_index--});renderEditor();}));
    target.querySelector('#gdInterpret').addEventListener('click',()=>{invalidateReleaseConfirmation();const obs=target.querySelector('[data-gd-field="original_observations"]').value;state.form.original_observations=obs;state.rules=resolveRestrictionAssociations(core.parseOperationalNotes(obs).rules);renderEditor();});
    target.querySelector('#gdReleaseAck')?.addEventListener('change',(event)=>{state.form.review_confirmed=event.currentTarget.checked;if(!event.currentTarget.checked)invalidateReleaseConfirmation();});
    target.querySelector('#gdComplete')?.addEventListener('click',()=>saveDraft('release'));
    target.querySelector('#gdRecalculateRoute')?.addEventListener('click',()=>recalculateReleasedRoute());
    if(state.route)renderRoute(state.route,state.routeId);
  };
  const renderInvoice = (invoice,index) => `<tr data-gd-invoice="${index}"><td><input aria-label="Número da NF" data-gd-invoice="${index}" data-gd-invoice-field="invoice_number" value="${esc(invoice.invoice_number||'')}" placeholder="NF"></td><td><input aria-label="Destinatário" data-gd-invoice="${index}" data-gd-invoice-field="recipient" value="${esc(invoice.recipient||'')}" placeholder="Destinatário"></td><td><input aria-label="Endereço completo" data-gd-invoice="${index}" data-gd-invoice-field="address" value="${esc(invoice.address||'')}" placeholder="Endereço"></td><td><div class="gd-cityuf"><input aria-label="Cidade" data-gd-invoice="${index}" data-gd-invoice-field="city" value="${esc(invoice.city||'')}" placeholder="Cidade"><input aria-label="UF" maxlength="2" data-gd-invoice="${index}" data-gd-invoice-field="state" value="${esc(invoice.state||'')}" placeholder="UF"></div></td><td><input aria-label="Volumes" type="number" min="0" data-gd-invoice="${index}" data-gd-invoice-field="volumes" value="${esc(invoice.volumes??'')}" placeholder="—"></td><td><details data-gd-invoice-extra><summary>Peso, valores e pedido</summary><div class="gd-invoice-extra-fields"><label>Frete lido no PDF<input readonly value="${esc(invoice.freight_number||'')}"></label><label>Série<input data-gd-invoice="${index}" data-gd-invoice-field="series" value="${esc(invoice.series||'')}"></label><label>Peso real (kg)<input type="number" min="0" step="0.001" data-gd-invoice="${index}" data-gd-invoice-field="real_weight_kg" value="${esc(invoice.real_weight_kg??'')}"></label><label>Peso taxado (kg)<input type="number" min="0" step="0.001" data-gd-invoice="${index}" data-gd-invoice-field="taxed_weight_kg" value="${esc(invoice.taxed_weight_kg??'')}"></label><label>Valor fiscal da NF (R$)<input type="number" min="0" step="0.01" data-gd-invoice="${index}" data-gd-invoice-field="invoice_value" value="${esc(invoice.invoice_value??'')}"></label><label>Referência de pedido (somente documentada)<input data-gd-invoice="${index}" data-gd-invoice-field="order_number" value="${esc(invoice.order_number||'')}"></label><label>Fonte da referência<select data-gd-invoice="${index}" data-gd-invoice-field="order_number_source"><option value="unknown" ${invoice.order_number_source==='unknown'?'selected':''}>Desconhecida</option><option value="document_explicit" ${invoice.order_number_source==='document_explicit'?'selected':''}>Explícita no PDF</option><option value="admin_confirmed" ${invoice.order_number_source==='admin_confirmed'?'selected':''}>Confirmada pelo administrador</option></select></label><label>Atendimento desta entrega (min)<input type="number" min="0" data-gd-invoice="${index}" data-gd-invoice-field="service_minutes" value="${esc(invoice.service_minutes??'')}"></label><button type="button" class="gd-smallbtn" data-gd-remove-invoice="${index}">Remover NF</button></div></details></td></tr>`;

  const showEditorMessage = (text, type='') => { const el=document.getElementById('gdEditorMessage'); if(el){el.className='gd-statusline '+(type==='error'?'gd-alert danger':type==='ok'?'gd-alert good':'');el.textContent=text;} };
  const prepareForRelease = () => {
    try {
      const f=state.form;
      if(!f||!String(f.manifest_number||'').trim()||!f.driver_id||!String(f.origin_address||'').trim()||!localToIso(f.departure_at)) throw new Error('Informe o motorista, a origem e a partida que não puderam ser identificados no PDF.');
      if(f.review_confirmed!==true) throw new Error('Marque a confirmação de conferência administrativa antes de planejar e liberar.');
      const selectedDriver=(state.driverOptions||[]).find((item)=>item.user_id===f.driver_id&&item.ativo!==false);
      if(!selectedDriver) throw new Error('Selecione um motorista cadastrado e ativo.');
      f.driver_name=selectedDriver.nome||selectedDriver.email||selectedDriver.user_id;
      if(!String(f.vehicle_plate||'').trim()||!String(f.vehicle_type||'').trim()) throw new Error('Complete placa e tipo de veículo em “Mais dados da viagem”.');
      for(const key of ['max_shift_minutes','max_continuous_drive_minutes','break_minutes','safety_buffer_minutes']) if(f[key]===''||f[key]===null||f[key]===undefined||!Number.isInteger(Number(f[key]))||Number(f[key])<(key==='max_shift_minutes'?1:0)||Number(f[key])>1440) throw new Error('Faltam parâmetros de jornada/descanso ou margem. Cadastre os valores em Configurações; nenhum valor será presumido.');
      if(!state.invoices.length) throw new Error('Inclua ao menos uma entrega.');
      const duplicate=new Set();
      for(const invoice of state.invoices){
        if(!String(invoice.invoice_number||'').trim()||!String(invoice.recipient||'').trim()||!String(invoice.address||'').trim()||!String(invoice.city||'').trim()||String(invoice.state||'').trim().length!==2) throw new Error('Há dados indispensáveis pendentes: NF, destinatário, endereço e cidade/UF.');
        if(invoice.volumes!==''&&(!Number.isInteger(Number(invoice.volumes))||Number(invoice.volumes)<0)) throw new Error('Volumes deve ser um número inteiro zero ou maior.');
        if(invoice.service_minutes===''||invoice.service_minutes===null||invoice.service_minutes===undefined||!Number.isInteger(Number(invoice.service_minutes))||Number(invoice.service_minutes)<0||Number(invoice.service_minutes)>1440) throw new Error('Atendimento por entrega não foi identificado nem está configurado. Complete em Mais dados da viagem ou Configurações.');
        const normalizedNumber=String(invoice.invoice_number).trim().toUpperCase().replace(/^0+/, '')||'0';
        const key=`${normalizedNumber}|${String(invoice.series||'').trim().toUpperCase()}`;if(duplicate.has(key))throw new Error('Há NFs repetidas no manifesto. Revise a tabela antes da liberação.');duplicate.add(key);
      }
      for(const group of ruleGroups()) for(const index of group.indices){
        const rule=state.rules[index];if(rule.required===false)continue;
        if(!rule.original_text&&!f.original_observations)throw new Error('Há uma restrição sem trecho original para conferência.');
        if(['appointment','deadline'].includes(rule.kind)){
          if(rule.kind==='deadline'&&rule.scope==='manifesto'){
            if(rule.association_status!=='matched_from_document'||rule.association_source!=='document'||rule.association_basis!=='manifest_scope')throw new Error('O prazo geral do manifesto não foi identificado com segurança. Revise a observação original.');
          }else{
            const target=Number.isInteger(group.target_index)?group.target_index:rule.target_index;
            if(!Number.isInteger(target)||!state.invoices[target]){
              const date=rule.date||(rule.at_local||'').slice(0,10),time=rule.time||(rule.at_local||'').slice(11,16);
              const evidence=String(rule.original_text||f.original_observations||'').trim();
              const safeUnlinkedAppointment=core.isSafeUnlinkedAppointment({required:rule.required!==false,kind:rule.kind,scope:rule.scope,association_status:rule.association_status,reference:group.reference,original_text:evidence,at_local:rule.at_local||`${date}T${time}`});
              if(safeUnlinkedAppointment)continue;
              throw new Error(`Há uma exceção sem NF associada para ${ruleLabel(rule.kind)}${group.reference?` do pedido ${group.reference}`:''}. Confira o documento; nenhuma NF será vinculada automaticamente.`);
            }
            if(rule.association_status==='matched_from_document'){
              if(rule.association_source!=='document')throw new Error('A associação automática não contém origem documental verificável.');
              const match=group.reference?core.findExplicitOrderInvoice(group.reference,state.invoices):null;
              if(match&&match.index!==target)throw new Error(`O PDF associa o pedido ${group.reference} a outra NF. Nenhum vínculo automático foi aplicado.`);
              const selected=state.invoices[target];
              if(group.reference&&selected.order_number_source==='document_explicit'&&String(selected.order_number||'').trim()!==String(group.reference).trim())throw new Error('O pedido documentado não corresponde à NF associada. Revise a exceção no PDF.');
            }else if(rule.association_status==='confirmed'&&rule.association_source==='manual'&&legacy.perfil?.perfil==='admin'){
              // Exceções manuais são permitidas apenas para administrador e auditadas no backend.
            }else throw new Error(`A exceção de ${ruleLabel(rule.kind)} exige resolução administrativa auditada.`);
            rule.target_index=target;
          }
          const date=rule.date||(rule.at_local||'').slice(0,10),time=rule.time||(rule.at_local||'').slice(11,16);
          if(!date||!time)throw new Error(`${ruleLabel(rule.kind)} exige data e hora válidas.`);
          if(rule.kind==='appointment')rule.at_local=`${date}T${time}`;
          else {rule.date=date;rule.time=time;}
        }
      }
      for(const rule of state.rules){
        if(rule.required===false) continue;
        if(rule.kind==='vehicle_context_review'&&rule.manual_resolution!=='ppe_only') throw new Error('Há uma restrição de veículo/EPI pendente de interpretação segura.');
        if(rule.kind==='safety_equipment'){
          const restored=core.restoreSafetyEquipmentRule(rule,f.original_observations||'');
          rule.items=restored.items;rule.original_text=restored.original_text;
          if(!(rule.items||[]).length||!rule.original_text) throw new Error('Os equipamentos de segurança exigem identificação no texto original salvo.');
        }
        if(!['appointment','deadline','safety_equipment','vehicle_context_review'].includes(rule.kind)&&!['confirmed','matched_from_document','not_applicable'].includes(rule.association_status)) throw new Error(`A restrição “${ruleLabel(rule.kind)}” precisa de interpretação segura antes de liberar.`);
      }
      for(const rule of state.rules) if(rule.required!==false){
        if(rule.kind==='safety_equipment') rule.association_status='matched_from_document';
        else if(rule.kind==='vehicle_context_review') rule.association_status='not_applicable';
        else if(['appointment','deadline'].includes(rule.kind)&&rule.association_status==='confirmed'&&rule.association_source!=='manual') throw new Error(`O vínculo de ${ruleLabel(rule.kind)} precisa ser documentalmente identificado ou resolvido manualmente por administrador.`);
      }
      state.invoices.forEach((invoice)=>{invoice.confirmed=true;});
      f.duty_confirmed=true;f.vehicle_confirmed=true;f.checklist_confirmed=true;f.review_confirmed=true;
      return {ok:true};
    } catch(error) {
      const f=state.form;
      if(f){f.duty_confirmed=false;f.vehicle_confirmed=false;f.checklist_confirmed=false;f.review_confirmed=false;}
      state.invoices.forEach((invoice)=>{invoice.confirmed=false;});
      return {ok:false,error:error.message||String(error)};
    }
  };
  const emptyToNull = (value) => String(value??'').trim() || null;
  const highlightOperationalNotes = (value) => esc(value||'').replace(/\b(?:pedido\s+\d+|\d{1,2}\/\d{1,2}\/\d{2,4}\s+as\s+\d{1,2}(?::\d{2})?\s*hs?|(?:até|ate|as|às)\s+\d{1,2}(?::\d{2})?\s*(?:hs?|h)?|kit\s+epi|botas?|luvas?|epis?|motorista|ajudante)\b/gi,'<mark class="gd-note-highlight">$&</mark>');
  const currentPayload = () => {
    const f=state.form;
    if(!f || !String(f.manifest_number||'').trim()) throw new Error('Informe o número do manifesto para salvar o rascunho.');
    if(!state.file && !f.source_sha256) throw new Error('O arquivo PDF original é obrigatório para salvar o primeiro rascunho.');
    if(!state.invoices.length) throw new Error('Inclua ao menos uma linha de NF; nenhum documento fictício será criado.');
    const ids=new Set();
    const stopsById=new Map();
    state.invoices.forEach((x)=>{
      if(!x.id) x.id=uuid(); if(!x.stop_id) x.stop_id=uuid();
      const invoiceNumber=emptyToNull(x.invoice_number), series=emptyToNull(x.series)||'';
      if(invoiceNumber){const key=`${invoiceNumber}|${series}`;if(ids.has(key)) throw new Error('Há NFs repetidas no mesmo manifesto.');ids.add(key);}
      const recipient=emptyToNull(x.recipient),address=emptyToNull(x.address),city=emptyToNull(x.city),stateCode=emptyToNull(x.state)?.toUpperCase()||null;
      const serviceMinutes=numberOrNull(x.service_minutes);
      const existing=stopsById.get(x.stop_id);
      if(existing && [existing.address,existing.city,existing.state].join('|')!==[address,city,stateCode].join('|')) throw new Error('As NFs vinculadas à mesma parada têm endereços diferentes. Separe as paradas antes de salvar.');
      if(existing && existing.service_minutes!==serviceMinutes) throw new Error('As NFs da mesma parada precisam compartilhar o mesmo tempo de atendimento; ajuste os valores antes de salvar.');
      if(!existing) stopsById.set(x.stop_id,{id:x.stop_id,sequence:stopsById.size+1,recipient,address,city,state:stateCode,service_minutes:serviceMinutes,window_start:null,window_end:null,deadline_at:null,rest_allowed:false,confirmed:x.confirmed===true,invoices:[]});
      else existing.confirmed=existing.confirmed&&x.confirmed===true;
      stopsById.get(x.stop_id).invoices.push({id:x.id,invoice_number:invoiceNumber,series,access_key:emptyToNull(x.access_key),recipient,address,city,state:stateCode,volumes:numberOrNull(x.volumes),real_weight_kg:numberOrNull(x.real_weight_kg),taxed_weight_kg:numberOrNull(x.taxed_weight_kg),invoice_value:numberOrNull(x.invoice_value),order_number:emptyToNull(x.order_number),order_number_source:x.order_number_source||'unknown'});
    });
    const invoices=state.invoices;
    const groups=ruleGroups();
    const restrictions=state.rules.map((r,index)=>{
      let stopId=null,invoiceId=null,scope=r.scope||'manifesto',association=r.association_status||'unresolved';
      const group=groups.find((item)=>item.indices.includes(index));
      const target=Number.isInteger(group?.target_index)?group.target_index:Number.isInteger(r.target_index)?r.target_index:null;
      const date=r.date||(r.at_local||'').slice(0,10),time=r.time||(r.at_local||'').slice(11,16);
      const iso=date&&time?localToIso(`${date}T${time}`):null;
      if(r.kind==='appointment'){
        if(target!==null&&invoices[target]){
          invoiceId=invoices[target].id;scope='order';
          association=r.association_status==='confirmed'&&r.association_source==='manual'?'confirmed':r.association_status==='matched_from_document'&&r.association_source==='document'?'matched_from_document':'unresolved';
          const reference=r.order_number||null;
          if(reference&&invoices[target].order_number_source!=='document_explicit'&&r.association_source==='manual'){invoices[target].order_number=reference;invoices[target].order_number_source='admin_confirmed';}
          if(iso){const stop=stopsById.get(invoices[target].stop_id);stop.window_start=iso;stop.window_end=iso;}else association='unresolved';
        }else{scope='unresolved';association='unresolved';}
      }else if(r.kind==='deadline'){
        if(r.scope==='manifesto'&&r.association_status==='matched_from_document'&&r.association_source==='document'){
          scope='manifesto';association=iso?'matched_from_document':'unresolved';
          if(iso)for(const invoice of invoices){const stop=stopsById.get(invoice.stop_id);stop.deadline_at=iso;}
        }else if(target!==null&&invoices[target]){
          invoiceId=invoices[target].id;scope='all_except_order';
          association=r.association_status==='confirmed'&&r.association_source==='manual'?'confirmed':r.association_status==='matched_from_document'&&r.association_source==='document'?'matched_from_document':'unresolved';
          const reference=r.excluded_order_number||r.order_number||null;
          if(reference&&invoices[target].order_number_source!=='document_explicit'&&r.association_source==='manual'){invoices[target].order_number=reference;invoices[target].order_number_source='admin_confirmed';}
          if(iso){for(let i=0;i<invoices.length;i++)if(i!==target){const stop=stopsById.get(invoices[i].stop_id);stop.deadline_at=iso;}}else association='unresolved';
        }else{scope='unresolved';association='unresolved';}
      }else if(r.kind==='safety_equipment'&&['confirmed','matched_from_document'].includes(association))association='matched_from_document';
      if(r.required&&['unresolved','needs_review'].includes(association))association='unresolved';
      const targetIndex=scope==='manifesto'?null:Number.isInteger(group?.target_index)?group.target_index:r.target_index??null;
      return {id:r.id||uuid(),stop_id:stopId,invoice_id:invoiceId,kind:r.kind||'other',scope,order_number:r.order_number||r.excluded_order_number||null,required:r.required!==false,association_status:association,original_text:r.original_text||state.form.original_observations,rule:{...r,scope,association_status:association,association_source:r.association_source||null,association_basis:r.association_basis||null,date,time,original_text:r.original_text||state.form.original_observations,target_index:targetIndex}};
    });
    return {id:f.id,manifest_number:String(f.manifest_number).trim(),issue_date:f.issue_date||null,driver_id:f.driver_id||null,driver_name:f.driver_name||null,vehicle_plate:f.vehicle_plate||null,vehicle_type:f.vehicle_type||null,freight_number:f.freight_number||null,origin_address:emptyToNull(f.origin_address),departure_at:localToIso(f.departure_at),duty:{max_shift_minutes:numberOrNull(f.max_shift_minutes),max_continuous_drive_minutes:numberOrNull(f.max_continuous_drive_minutes),break_minutes:numberOrNull(f.break_minutes),safety_buffer_minutes:numberOrNull(f.safety_buffer_minutes)},duty_confirmed:!!f.duty_confirmed,vehicle_confirmed:!!f.vehicle_confirmed,checklist_confirmed:!!f.checklist_confirmed,review_confirmed:!!f.review_confirmed,original_observations:f.original_observations||'',totals:{invoice_count:invoices.length,volumes:numberOrNull(f.total_volumes),real_weight_kg:numberOrNull(f.real_weight_kg),taxed_weight_kg:numberOrNull(f.taxed_weight_kg),invoice_value:numberOrNull(f.total_invoice_value)},parsed_header:f.parsed_header||{},source_sha256:f.source_sha256||state.fileHash,source_pdf_path:f.source_pdf_path||`manifestos/${f.id}/${f.source_sha256||state.fileHash}.pdf`,stops:[...stopsById.values()],restrictions};
  };
  const saveDraft = async (mode='draft') => {
    const message=document.getElementById('gdEditorMessage'); if(message)message.textContent='';
    const releaseRequested=mode==='release';
    if(releaseRequested&&state.completionBusy)return;
    if(releaseRequested){state.completionBusy=true;setEditorBusy(true);const button=document.getElementById('gdComplete');if(button){button.disabled=true;button.textContent='Processando…';}}
    const previousSha=state.form?.source_sha256||'';
    const previousPath=state.form?.source_pdf_path||'';
    try {
      const review=releaseRequested?prepareForRelease():{ok:true};
      if(state.fileHash && state.manifests.some((m)=>m.hash_pdf===state.fileHash) && state.active===state.form.id && !state.form.source_pdf_path) throw new Error('Este PDF já está registrado.');
      const payload=currentPayload();
      const stopIds=payload.stops.map((s)=>String(s.id));
      const stopSet=new Set(stopIds);
      const retained=state.sequence.map(String).filter((id,index,all)=>stopSet.has(id)&&all.indexOf(id)===index);
      state.sequence=[...retained,...stopIds.filter((id)=>!retained.includes(id))];
      const unchangedPdf=!!(state.file&&previousSha&&state.fileHash===previousSha&&previousPath);
      if(state.file&&!unchangedPdf){
        const form=new FormData(); form.append('file',state.file,state.file.name); form.append('manifest_id',payload.id);
        showEditorMessage('Enviando PDF ao Storage privado…');
        const upload=await invoke(form);
        payload.source_sha256=upload.sha256; payload.source_pdf_path=upload.path; state.form.source_sha256=upload.sha256; state.form.source_pdf_path=upload.path; state.fileHash=upload.sha256;
      }
      showEditorMessage('Salvando manifesto…');
      const saved=await invoke({action:'create-draft',manifest:payload}); state.file=null; state.active=saved.id; state.form.id=saved.id; state.form.status=saved.status||'draft'; state.route=null; state.routeId=null;
      if(!releaseRequested){
        showEditorMessage('Rascunho salvo; nenhuma entrega foi liberada.','ok');
        await loadAdminData(); await renderEditor(); return;
      }
      if(!review.ok){
        await loadAdminData(); await renderEditor();
        showEditorMessage(`Rascunho salvo. Liberação pendente: ${review.error}`,'error'); return;
      }
      showEditorMessage('Calculando a sequência sugerida…');
      let planned;
      try { planned=await invoke({action:'save-route',id:saved.id}); }
      catch(routeError){state.route=null;state.routeId=null;state.form.status='draft';await loadAdminData().catch(()=>{});await renderEditor();showEditorMessage(`Rascunho salvo. Liberação pendente: ${routeError.message}`,'error');return;}
      const provisional=planned.route?.provisional===true&&planned.route?.validation_status==='pending';
      if((!planned.route?.feasible&&!provisional)||!planned.route_id){
        state.route=planned.route||null;state.routeId=null;state.form.status='draft';await renderEditor();
        if(state.route)renderRoute(state.route,null);
        showEditorMessage(`Rascunho salvo. A rota não está liberada: ${(planned.blockers||[]).join(' ')||'revise as pendências informadas.'}`,'error');return;
      }
      state.route=planned.route;state.routeId=planned.route_id;state.form.status='planned';
      showEditorMessage(provisional?'Rota ainda não validada. Salvando a sequência provisória e liberando as entregas…':'Rota validada. Liberando as entregas ao motorista…');
      let released;
      try { released=await invoke({action:'release',id:saved.id,route_id:planned.route_id}); }
      catch(releaseError){
        await loadAdminData().catch(()=>{}); await loadManifest(saved.id).catch(()=>{});
        showEditorMessage(`Rota calculada e salva; a liberação ainda não foi confirmada: ${releaseError.message}. Atualize e verifique o estado do manifesto antes de tentar novamente.`,'error'); return;
      }
      state.form.status='released';
      await loadAdminData().catch(()=>{});
      await loadManifest(saved.id);
      showEditorMessage(`${released.released_invoices} entrega(s) vinculada(s) ao motorista e liberada(s).${provisional?` ${planned.warning||planned.route?.metrics?.map_warning||'Rota ainda não validada; sequência provisória sem horários estimados.'}`:''}`,provisional?'':'ok');
    } catch (error) {
      showEditorMessage(error.message,'error');
    } finally {
      if(releaseRequested){state.completionBusy=false;setEditorBusy(false);const button=document.getElementById('gdComplete');if(button){button.disabled=false;button.textContent='Salvar e liberar para o motorista';}const recalculate=document.getElementById('gdRecalculateRoute');if(recalculate){recalculate.disabled=false;recalculate.textContent='Recalcular rota';}}
    }
  };
  const recalculateReleasedRoute = async () => {
    if(state.completionBusy||state.form?.status!=='released'||state.form?.started_at)return;
    const manifestId=state.form.id;
    state.completionBusy=true;setEditorBusy(true);
    try{
      const result=await invoke({action:'save-route',id:manifestId});
      if(result.route_id){state.route=result.route;state.routeId=result.route_id;}
      await loadAdminData().catch(()=>{});await loadManifest(manifestId);
      const message=result.provider_unavailable
        ? (result.warning||'Rota ainda não validada. A rota ativa anterior foi preservada.')
        : result.route?.provisional?'Rota ainda não validada; sequência provisória mantida sem horários estimados.':'Rota recalculada e validada.';
      showEditorMessage(message,result.route?.provisional?'':'ok');
    }catch(error){showEditorMessage(`Não foi possível recalcular. A rota ativa anterior foi preservada: ${error.message}`,'error');}
    finally{state.completionBusy=false;setEditorBusy(false);const button=document.getElementById('gdRecalculateRoute');if(button){button.disabled=false;button.textContent='Recalcular rota';}}
  };
  const renderRoute = (route, routeId) => {
    const container=document.getElementById('gdRouteResult'); if(!container||!route)return;
    const seq=route.sequence||[]; const arrivals=new Map((route.arrivals||[]).map((x)=>[x.stop_id,x]));
    const stopsById=new Map((state.invoices||[]).map((x)=>[x.stop_id,x]));
    const routeStops=state.activeDetail?.stops||[];
    const nameById=new Map(routeStops.map((s)=>[s.id,s.destinatario]));
    const provisional=route.provisional===true||route.validation_status==='pending';
    const sequenceHtml=seq.map((id,i)=>{
      const stop=routeStops.find((x)=>x.id===id)||stopsById.get(id)||{};
      const appointment=stop.janela_inicio||stop.janela_fim?`Agendamento: ${fmt(stop.janela_inicio)}–${fmt(stop.janela_fim)}`:'';
      const deadline=stop.prazo_ate?`Prazo limite: ${fmt(stop.prazo_ate)}`:'';
      const timing=provisional?[appointment,deadline].filter(Boolean).join(' · '):`${fmt(arrivals.get(id)?.arrival_at)} · conclusão ${fmt(arrivals.get(id)?.completion_at)}`;
      return `<div class="gd-order-item"><b>${i+1}.</b><div class="gd-order-text"><b>${esc(nameById.get(id)||stop.destinatario||stop.recipient||id)}</b>${timing?`<small>${esc(timing)}</small>`:''}</div></div>`;
    }).join('');
    container.innerHTML=`<div class="gd-card"><h3>${provisional?'Sequência provisória':'Resultado do cálculo'}</h3>${provisional?`<div class="gd-alert">${esc(route.metrics?.map_warning||'Rota ainda não validada. A sequência provisória prioriza agendamentos e prazos cadastrados; não há horários estimados.')}</div>`:''}<div class="gd-stat"><div><span>Distância</span><b>${route.metrics?.distance_meters!=null?(Number(route.metrics.distance_meters)/1000).toFixed(1)+' km':'—'}</b></div>${!provisional?`<div><span>Conclusão estimada</span><b>${esc(fmt(route.metrics?.estimated_completion_at))}</b></div><div><span>Margem por trecho</span><b>${esc(state.form?.safety_buffer_minutes??'—')} min</b></div>`:''}<div><span>Tráfego</span><b>${route.traffic_aware?'estimativa TRAFFIC_AWARE':'não considerado'}</b></div><div><span>Validação</span><b>${provisional?'Pendente':route.feasible?'Validada':'Bloqueada'}</b></div></div>${!provisional?'<p class="gd-muted">A estimativa do servidor considera a margem configurada em cada trecho. Previsões não garantem horário de chegada.</p>':''}${route.metrics?.map_warning&&!provisional?`<div class="gd-alert">${esc(route.metrics.map_warning)}</div>`:''}${(route.metrics?.blockers||[]).map((x)=>`<div class="gd-alert ${provisional?'':'danger'}">${esc(x)}</div>`).join('')}<div id="gdRouteMap" class="gd-map"></div><h3>Sequência atual</h3>${sequenceHtml}</div>`;
    drawMap('gdRouteMap',route,state.activeDetail?.stops||[]);
  };
  // Navigation, detail loading, and DOM events are installed after the legacy app has rendered.
  const drawMap = (containerId, route, stops=[]) => {
    const node=document.getElementById(containerId); if(!node||!window.L)return;
    let map;
    if(containerId==='gdRouteMap') { if(state.map){state.map.remove();state.map=null;} state.map=L.map(node).setView([-22.9,-43.2],10); map=state.map; }
    else { if(state.monitorMap){state.monitorMap.remove();state.monitorMap=null;} state.monitorMap=L.map(node).setView([-22.9,-43.2],10); map=state.monitorMap; }
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',{maxZoom:19,attribution:'© OpenStreetMap contributors'}).addTo(map);
    const layers=L.layerGroup().addTo(map);
    const geometry=route?.geometry?.encoded_polyline;
    if(geometry){const points=decodePolyline(geometry);if(points.length)L.polyline(points,{color:'#f58220',weight:5,opacity:.9}).addTo(layers);}
    const byId=new Map(stops.map((s)=>[s.id,s]));
    const bounds=[];
    (route?.sequence||[]).forEach((id,index)=>{
      const stop=byId.get(id); const fallback=route?.geometry?.leg_points?.[index];
      const lat=Number(stop?.latitude??fallback?.latitude),lng=Number(stop?.longitude??fallback?.longitude);
      if(Number.isFinite(lat)&&Number.isFinite(lng)){const point=[lat,lng];bounds.push(point);L.marker(point,{icon:L.divIcon({className:'',html:`<span style="display:grid;place-items:center;width:28px;height:28px;background:#f58220;color:white;border:2px solid white;border-radius:50%;font-weight:800">${index+1}</span>`,iconSize:[28,28],iconAnchor:[14,14]})}).addTo(layers).bindPopup(`${index+1}. ${esc(stop.destinatario||stop.endereco)}`);}
    });
    if(bounds.length)map.fitBounds(bounds,{padding:[25,25],maxZoom:14});else if(geometry){const pts=decodePolyline(geometry);if(pts.length)map.fitBounds(pts,{padding:[24,24]});}
    setTimeout(()=>map.invalidateSize(),100);
  };
  const decodePolyline = (encoded) => {
    const points=[];let index=0,lat=0,lng=0;
    while(index<encoded.length){let b,shift=0,result=0;do{b=encoded.charCodeAt(index++)-63;result|=(b&0x1f)<<shift;shift+=5;}while(b>=0x20&&index<encoded.length);lat+=(result&1)?~(result>>1):(result>>1);shift=0;result=0;do{b=encoded.charCodeAt(index++)-63;result|=(b&0x1f)<<shift;shift+=5;}while(b>=0x20&&index<encoded.length);lng+=(result&1)?~(result>>1):(result>>1);points.push([lat/1e5,lng/1e5]);}
    return points;
  };

  const loadAllList = async () => {
    const manifests=[],pending=[];let offset=0,pendingOffset=0,moreManifests=true,morePending=true,iterations=0;
    while((moreManifests||morePending)&&iterations<20){
      const limit=Math.min(250,5000-manifests.length);
      const data=await invoke({action:'list',limit:Math.max(1,limit),offset,pending_limit:250,pending_offset:pendingOffset});
      const page=data.manifests||[],pendingPage=data.pending_changes||[];
      manifests.push(...page);pending.push(...pendingPage);
      moreManifests=data.manifests_has_more===true;morePending=data.pending_has_more===true;
      offset=data.manifests_next_offset??offset+page.length;pendingOffset=data.pending_next_offset??pendingOffset+pendingPage.length;
      iterations++;
      if(!page.length&&!pendingPage.length&&(moreManifests||morePending))throw new Error('A paginação do monitor não avançou; atualize e tente novamente.');
    }
    return {manifests,pending_changes:pending,truncated:moreManifests||morePending};
  };
  const mapLimit = async (items,limit,worker) => {
    const out=new Array(items.length);let next=0;
    await Promise.all(Array.from({length:Math.min(limit,items.length)},async()=>{while(next<items.length){const i=next++;out[i]=await worker(items[i],i);}}));
    return out;
  };

  const loadAdminData = async () => {
    if(!legacy.hasScreenAccess?.('manifestos'))return;
    showMessage('Atualizando lista de manifestos…');
    const data=await loadAllList(); state.manifests=data.manifests;state.pending=data.pending_changes;state.listTruncated=data.truncated;
    renderAdminList();renderPending();renderSummary();showMessage(data.truncated?'Lista parcial: limite de 5.000 registros atingido.':'Lista atualizada.');
  };
  const renderSummary = () => {
    const el=document.getElementById('gdSummary'); if(!el)return;
    const statuses=state.manifests.reduce((a,m)=>(a[m.status]=(a[m.status]||0)+1,a),{});
    el.innerHTML=`<div><span>Rascunhos</span><b>${statuses.draft||0}</b></div><div><span>Planejados</span><b>${statuses.planned||0}</b></div><div><span>Em andamento</span><b>${(statuses.released||0)+(statuses.in_progress||0)}</b></div><div><span>Concluídos</span><b>${statuses.completed||0}</b></div><div><span>Aprovação/alerta</span><b>${state.pending.length}</b></div>`;
  };
  const deleteDraft = async (id, button) => {
    if(!canDeleteDraft()){showError(new Error('Somente Administrador pode excluir rascunhos.'));return;}
    const manifest=state.manifests.find((item)=>String(item.id)===String(id))||(String(state.activeDetail?.manifest?.id)===String(id)?state.activeDetail.manifest:null);
    if(!manifest||manifest.status!=='draft'){showError(new Error('Apenas rascunhos elegíveis podem ser excluídos.'));return;}
    if(!confirm(`Excluir definitivamente o rascunho do manifesto ${manifest.numero_manifesto} e seu PDF original? As confirmações administrativas serão mantidas em auditoria. Esta ação não pode ser desfeita.`))return;
    button.disabled=true;button.textContent='Excluindo…';
    try{
      const {data:result,error:deleteError}=await legacy.sb.rpc('global_manifesto_excluir_rascunho',{p_manifesto:id});
      if(deleteError){const message=deleteError.code==='42501'?'Acesso administrativo necessário.':deleteError.code==='P0002'?'Rascunho não encontrado.':deleteError.code==='P0001'?'Este rascunho tem vínculo operacional, rota ou alteração auditada e não pode ser excluído.':'Não foi possível excluir este rascunho.';throw new Error(message);}
      if(!result||!result.audit_id||!result.pdf_path)throw new Error('A exclusão não retornou a auditoria esperada.');
      let pdfCleanupPending=true;
      try{
        const {error:storageError}=await legacy.sb.storage.from('global-entregas').remove([result.pdf_path]);
        if(!storageError){const {error:auditError}=await legacy.sb.rpc('global_manifesto_marcar_pdf_excluido',{p_audit_id:result.audit_id});pdfCleanupPending=!!auditError;if(auditError)console.warn('Auditoria de limpeza do PDF privado permanece pendente.');}
        else console.warn('PDF privado permanece pendente de limpeza.');
      }catch(_){console.warn('PDF privado permanece pendente de limpeza.');}
      if(state.active===id){state.active=null;state.activeDetail=null;state.form=null;state.invoices=[];state.rules=[];state.route=null;state.routeId=null;state.sequence=[];state.file=null;state.fileHash='';if(state.fileUrl)URL.revokeObjectURL(state.fileUrl);state.fileUrl='';const editor=document.getElementById('gdEditor');if(editor)editor.innerHTML='<div class="gd-empty">Rascunho excluído. Importe um manifesto em PDF ou abra outro existente.</div>';}
      let refreshFailed=false;
      try{await loadAdminData();}catch(_){refreshFailed=true;console.warn('Lista de manifestos não atualizada após a exclusão.');}
      const outcome=pdfCleanupPending?`Rascunho ${manifest.numero_manifesto} excluído; confirmações preservadas na auditoria. O PDF privado ficou pendente de limpeza.`:`Rascunho ${manifest.numero_manifesto} e PDF original excluídos; confirmações preservadas na auditoria.`;
      showMessage(refreshFailed?`${outcome} A lista pode estar desatualizada; clique em Atualizar.`:outcome,pdfCleanupPending?'gd-alert':'gd-alert good');
    }catch(error){button.disabled=false;button.textContent='Excluir rascunho';showError(error);}
  };
  const renderAdminList = () => {
    const el=document.getElementById('gdManifestList'); if(!el)return;
    if(!state.manifests.length){el.innerHTML='<div class="gd-empty">Nenhum manifesto importado.</div>';return;}
    el.innerHTML=state.manifests.map((m)=>`<div class="gd-manifest-row"><button type="button" class="btn ghost" data-gd-open="${esc(m.id)}"><b>${esc(m.numero_manifesto)}</b> · ${esc(m.motorista_nome||'Motorista não selecionado')}<br><small>${esc(m.status)} · emissão ${esc(m.data_emissao||'—')} · ${esc(m.versao_rota||0)} versão(s)</small></button>${m.status==='draft'&&canDeleteDraft()?`<button type="button" class="btn danger" data-gd-delete-draft="${esc(m.id)}" aria-label="Excluir rascunho do manifesto ${esc(m.numero_manifesto)}">Excluir rascunho</button>`:''}</div>`).join('');
    el.querySelectorAll('[data-gd-open]').forEach((b)=>b.addEventListener('click',()=>loadManifest(b.dataset.gdOpen).catch(showError)));
    el.querySelectorAll('[data-gd-delete-draft]').forEach((b)=>b.addEventListener('click',()=>deleteDraft(b.dataset.gdDeleteDraft,b)));
  };
  const renderPending = () => {
    const el=document.getElementById('gdPendingList'); if(!el)return;
    if(!state.pending.length){el.innerHTML='<div class="gd-empty">Sem solicitações pendentes ou alertas de risco.</div>';return;}
    el.innerHTML=state.pending.map((c)=>`<div class="gd-card"><b>${esc(c.status==='pending_approval'?'Aguardando aprovação':'Risco aplicado — revisar')}</b><p>Manifesto ${esc(state.manifests.find((m)=>m.id===c.manifesto_id)?.numero_manifesto||c.manifesto_id)} · motivo ${esc(c.motivo)} · impacto ${esc(c.impacto_sla)}</p><p class="gd-muted">${esc(c.motivo_detalhe||'')} · ${esc(fmt(c.criado_em))}</p>${c.status==='pending_approval'&&legacy.hasPermission?.('manifestos.approve')?`<div class="gd-actions"><button class="btn orange" data-gd-decision="${esc(c.id)}" data-approve="true">Revisar e aprovar</button><button class="btn danger" data-gd-decision="${esc(c.id)}" data-approve="false">Rejeitar</button></div>`:''}</div>`).join('');
    el.querySelectorAll('[data-gd-decision]').forEach((b)=>b.addEventListener('click',()=>decideChange(b.dataset.gdDecision,b.dataset.approve==='true')));
  };
  const normalizePersistedRule = (value) => {let node=value&&typeof value==='object'?value:{},merged={...node};for(let depth=0;depth<8&&node.rule&&typeof node.rule==='object'&&!Array.isArray(node.rule);depth++){node=node.rule;merged={...merged,...node};}delete merged.rule;return merged;};
  const loadManifest = async (id) => {
    showMessage('Carregando manifesto…');
    const data=await invoke({action:'get',id,include_pdf:true}); state.active=id;state.activeDetail=data;
    state.manifests=state.manifests.map((m)=>m.id===id?{...m,...data.manifest}:m);
    const stops=new Map((data.stops||[]).map((s)=>[s.id,s]));
    state.invoices=(data.invoices||[]).map((i)=>{
      const s=stops.get(i.parada_id)||{};
      const location=core.manifestRouteLocation(i,stops.get(i.parada_id));
      return {id:i.id,stop_id:i.parada_id,invoice_number:i.numero_nf,series:i.serie,access_key:i.chave_acesso,recipient:i.destinatario,address:location.address,city:location.city,state:location.state,volumes:i.volumes,real_weight_kg:i.peso_real_kg,taxed_weight_kg:i.peso_taxado_kg,invoice_value:i.valor_nota,freight_number:(data.manifest.cabecalho_extraido?.freight_numbers||[]).find((x)=>String(x.invoice_number)===String(i.numero_nf))?.freight_number||'',order_number:i.numero_pedido,order_number_source:i.origem_pedido||'unknown',document_order_number:i.origem_pedido==='document_explicit'?String(i.numero_pedido||''):null,service_minutes:s.minutos_atendimento,confirmed:s.dados_confirmados,latitude:s.latitude,longitude:s.longitude,window_start:s.janela_inicio,window_end:s.janela_fim,deadline_at:s.prazo_ate,rest_allowed:s.parada_descanso_permitida,delivery_status:i.delivery_status};
    });
    state.rules=(data.restrictions||[]).map((r)=>{const persisted=normalizePersistedRule(r.regra);const rule={...persisted,id:r.id,kind:r.tipo,scope:r.escopo,order_number:r.referencia_pedido||persisted.order_number||null,excluded_order_number:r.tipo==='deadline'?(r.referencia_pedido||persisted.excluded_order_number||persisted.order_number||null):persisted.excluded_order_number,association_status:r.associacao_status,association_source:persisted.association_source||(r.associacao_status==='confirmed'?'manual':r.associacao_status==='matched_from_document'?'document':null),original_text:r.evidencia_original||persisted.original_text||data.manifest.observacoes_originais||'',required:r.obrigatoria,target_index:state.invoices.findIndex((i)=>i.id===r.manifesto_entrega_id),confirmada_por:r.confirmada_por||null};return rule.kind==='safety_equipment'?core.restoreSafetyEquipmentRule(rule,r.evidencia_original||data.manifest.observacoes_originais||''):rule;});
    state.rules=resolveRestrictionAssociations(state.rules,true);
    state.form={id:data.manifest.id,status:data.manifest.status,started_at:data.manifest.iniciado_em,manifest_number:data.manifest.numero_manifesto,issue_date:data.manifest.data_emissao||'',driver_id:data.manifest.motorista_id||'',driver_name:data.manifest.motorista_nome||'',vehicle_plate:data.manifest.placa||'',vehicle_type:data.manifest.tipo_veiculo||'',freight_number:data.manifest.numero_frete||'',origin_address:data.manifest.endereco_origem||'',departure_at:isoToLocal(data.manifest.partida_em),max_shift_minutes:data.manifest.jornada?.max_shift_minutes??'',max_continuous_drive_minutes:data.manifest.jornada?.max_continuous_drive_minutes??'',break_minutes:data.manifest.jornada?.break_minutes??'',safety_buffer_minutes:data.manifest.cabecalho_extraido?.operational_settings?.safety_buffer_minutes??settingValue('safety_buffer_minutes'),duty_confirmed:data.manifest.jornada_confirmada,vehicle_confirmed:data.manifest.veiculo_confirmado,checklist_confirmed:data.manifest.checklist_confirmado,review_confirmed:data.manifest.revisao_administrativa,total_volumes:data.manifest.totais?.volumes??'',real_weight_kg:data.manifest.totais?.real_weight_kg??'',taxed_weight_kg:data.manifest.totais?.taxed_weight_kg??'',total_invoice_value:data.manifest.totais?.invoice_value??'',original_observations:data.manifest.observacoes_originais||'',parsed_header:data.manifest.cabecalho_extraido||{},source_sha256:data.manifest.hash_pdf,source_pdf_path:data.manifest.caminho_pdf,pdf_signed_url:data.manifest.pdf_signed_url};
    state.form.safety_buffer_minutes=data.manifest.jornada?.safety_buffer_minutes??data.manifest.cabecalho_extraido?.operational_settings?.safety_buffer_minutes??settingValue('safety_buffer_minutes');
    const activeRoute=(data.routes||[]).find((r)=>r.status==='active');const validationStatus=activeRoute?.metricas?.validation_status||(activeRoute?.fonte==='manual_review'?'pending':'validated');state.route=activeRoute?{feasible:activeRoute.fonte==='google_routes_api'&&validationStatus==='validated',source:activeRoute.fonte,validation_status:validationStatus,provisional:validationStatus==='pending',sequence:activeRoute.sequencia,arrivals:activeRoute.chegadas,geometry:activeRoute.metricas?.geometry,traffic_aware:activeRoute.trafego_considerado,metrics:activeRoute.metricas}:null;state.routeId=activeRoute?.id||null;state.sequence=state.route?.sequence||[];
    state.file=null;state.fileHash=''; await renderEditor(); if(state.route)renderRoute(state.route,state.routeId);showMessage(`Manifesto ${data.manifest.numero_manifesto} carregado.`);
  };
  const newManifest = async () => {
    requireUiPermission('manifestos.import_pdf');
    requireUiPermission('manifestos.create');
    if(!state.settingsLoaded) await loadOperationalSettings().catch(()=>null);
    const files=document.createElement('input'); files.type='file';files.accept='application/pdf,.pdf';files.onchange=async()=>{try{await parsePdf(files.files?.[0]);}catch(e){showError(e);}};files.click();
  };
  const openPageHandler = (id) => { document.querySelector('#app main')?.classList.toggle('gd-fullwidth',id==='manifestos'||id==='gdMonitor'); if(id==='manifestos'&&legacy.hasScreenAccess?.('manifestos')){if(legacy.perfil?.perfil==='admin'&&legacy.hasPermission?.('config.view'))loadOperationalSettings().then(loadAdminData).catch(showError);else loadAdminData().catch(showError);} if(id==='config'&&legacy.perfil?.perfil==='admin'&&legacy.hasPermission?.('config.view'))loadOperationalSettings().catch(showError); if(id==='gdMonitor'&&legacy.hasScreenAccess?.('gdMonitor')){if(legacy.perfil?.perfil==='admin'){ensureMessageRealtime();if(legacy.hasPermission?.('config.view'))loadOperationalSettings().catch(()=>{});}loadMonitoring().then(()=>{if(legacy.perfil?.perfil==='admin')recoverPendingMessages(true);}).catch(showError);} };

  // Driver manifesto navigation: one persistent trip per manifesto; legacy deliveries remain for avulsos only.
  const manifestStatusLabel=(value)=>({released:'Disponível',in_progress:'Em andamento',completed:'Concluído',planned:'Planejado',draft:'Rascunho',cancelled:'Cancelado'}[value]||'Disponível');
  const deliveryStatusLabel=(invoice)=>invoice.attempt_failed?'Insucesso registrado':invoice.delivery_status==='entregue'?'Entregue':invoice.delivery_status==='not_released'?'Aguardando liberação':'Pendente';
  const tripForDetail=(detail)=>core.buildDriverTripView([detail],[]).trips[0]||null;
  const detailForManifest=(id)=>state.driverManifests.find((item)=>String(item.manifest?.id)===String(id))||null;
  const currentPendingInvoice=(trip)=>trip?.currentInvoice||null;
  const pauseOtherActiveTrip = (manifestId) => {const current=readActiveTrip();if(current&&String(current.manifest_id)!==String(manifestId)&&current.paused===false){saveActiveTrip({...current,paused:true});window.pararGPS?.();}};
  const renderDriverCards = () => {
    const root=document.getElementById('driverHome'); if(!root||legacy.perfil?.perfil!=='motorista')return;
    if(!state.driverDataLoaded){root.innerHTML=`<h1>Minhas viagens</h1><div class="panel gd-empty">${esc(state.driverLoadError||'Carregando manifestos e entregas…')}</div>`;const tbody=document.getElementById('listaEntregas');if(tbody)tbody.innerHTML='<tr><td colspan="7">Carregando entregas sem duplicidade…</td></tr>';return;}
    const view=core.buildDriverTripView([...state.driverManifests,...state.completedManifestLinks],legacy.entregas||[]);
    const tripsHtml=view.trips.filter((trip)=>trip.manifest.status!=='completed').map((trip)=>{
      const manifest=trip.manifest,detail=trip.detail,active=trip.route;
      const savedHere=readActiveTrip(manifest.id);
      const isRunning=manifest.status==='in_progress';
      const paused=savedHere?savedHere.paused!==false:true;
      const provisional=!active||active?.fonte==='manual_review'||active?.metricas?.validation_status==='pending';
      const unresolvedAppointment=(detail.restrictions||[]).map((item)=>{let rule=item.regra&&typeof item.regra==='object'?{...item.regra}:{};for(let depth=0;depth<8&&rule.rule&&typeof rule.rule==='object';depth++)rule={...rule,...rule.rule};return {...rule,required:item.obrigatoria===true,kind:item.tipo,scope:item.escopo,association_status:item.associacao_status,reference:item.referencia_pedido||rule.order_number||rule.excluded_order_number,original_text:item.evidencia_original||rule.original_text,manifesto_entrega_id:item.manifesto_entrega_id};}).find((rule)=>core.isSafeUnlinkedAppointment(rule));
      const arrivals=new Map((active?.chegadas||[]).map((item)=>[item.stop_id,item]));
      const stops=trip.stops.filter((entry)=>entry.invoices.length>0);
      const current=trip.currentInvoice;
      const currentStopNo=current?stops.findIndex((entry)=>String(entry.stop.id)===String(current.parada_id))+1:stops.length;
      const failures=trip.invoices.filter(({invoice})=>invoice.attempt_failed).length;
      const canNavigate=legacy.hasPermission?.('rotaIntegrada.navigate')===true;
      const canStart=legacy.hasPermission?.('rotaIntegrada.start')===true;
      const canPause=legacy.hasPermission?.('rotaIntegrada.pause')===true;
      const canReorder=legacy.hasPermission?.('rotaIntegrada.reorder')===true;
      const canReadMessages=legacy.hasPermission?.('rotaIntegrada.read_messages')===true;
      const canViewProof=legacy.hasPermission?.('entregas.view_proof')===true;
      const primary=manifest.status==='completed'?'':isRunning
        ?(canPause&&(!paused||canStart)?`<button type="button" class="btn orange full" data-gd-trip-action="${paused?'resume':'pause'}" data-gd-trip-id="${esc(manifest.id)}">${paused?'RETOMAR VIAGEM':'PAUSAR VIAGEM'}</button>`:'')
        :(canStart&&canNavigate?`<button type="button" class="btn orange full" data-gd-trip-action="start" data-gd-trip-id="${esc(manifest.id)}">INICIAR VIAGEM</button>`:'');
      const stopsHtml=stops.map((entry,index)=>{
        const stop=entry.stop;
        const slot=stop?.janela_inicio||stop?.janela_fim?`${fmt(stop.janela_inicio)}${stop.janela_fim&&stop.janela_fim!==stop.janela_inicio?' – '+fmt(stop.janela_fim):''}`:'Sem agendamento registrado';
        const deadline=stop?.prazo_ate?fmt(stop.prazo_ate):'Sem prazo limite registrado';
        const arrival=arrivals.get(stop?.id)?.arrival_at;
        const isCurrent=current&&String(current.parada_id)===String(stop?.id);
        const notes=(detail.restrictions||[]).filter((rule)=>String(rule.parada_id||'')===String(stop?.id)).map((rule)=>rule.evidencia_original).filter(Boolean);
        const invoicesHtml=entry.invoices.map((invoice)=>`<div class="gd-trip-invoice"><span>NF ${esc(invoice.numero_nf||'—')} · ${esc(deliveryStatusLabel(invoice))}</span>${invoice.attempt_failed?`<small>Motivo: ${esc(invoice.attempt_failed_reason||'Não informado')} · ${esc(fmt(invoice.attempt_failed_at))}</small>`:''}${canViewProof&&invoice.delivery_status==='entregue'&&invoice.entrega_id?`<button type="button" class="gd-smallbtn" data-gd-proof="${esc(invoice.entrega_id)}">Ver comprovante individual</button>`:''}</div>`).join('');
        return `<li class="${isCurrent?'is-current':''}"><div class="gd-trip-stop-heading"><b>Parada ${index+1}${isCurrent?' · ATUAL':''} — ${esc(stop?.destinatario||entry.invoices[0]?.destinatario||'Destinatário')}</b><small>${esc(stop?.endereco||entry.invoices[0]?.endereco||'Endereço pendente')} · ${esc([stop?.cidade||entry.invoices[0]?.cidade,stop?.uf||entry.invoices[0]?.uf].filter(Boolean).join('/'))}</small><small class="gd-critical-time">Agendamento: ${esc(slot)} · Prazo limite: ${esc(deadline)}${!provisional&&arrival?` · Previsão: ${esc(fmt(arrival))}`:''}</small>${notes.length?`<small>Observação: ${highlightOperationalNotes([...new Set(notes)].join(' · '))}</small>`:''}${invoicesHtml}</div></li>`;
      }).join('');
      const observations=manifest.observacoes_originais||'Sem observações operacionais registradas.';
      const statusLine=current?`Parada ${currentStopNo} de ${trip.totalStops} · NF ${current.numero_nf||'—'} · ${current.destinatario||''}`:failures?`Todas as paradas foram visitadas; ${failures} insucesso(s) registrado(s).`:'Todas as entregas resolvidas.';
      return `<article class="panel gd-manifestDriver" data-gd-manifest-card="${esc(manifest.id)}"><h2>Manifesto ${esc(manifest.numero_manifesto)} · ${esc(manifestStatusLabel(manifest.status))}</h2>${provisional?`<div class="gd-alert">${esc(active?.metricas?.map_warning||'Rota ainda não validada. Sequência provisória; viabilidade dos horários pendente e sem previsões fictícias.')}</div>`:''}${unresolvedAppointment?`<div class="gd-alert">Agendamento do pedido ${esc(unresolvedAppointment.order_number||unresolvedAppointment.excluded_order_number)} (${esc(unresolvedAppointment.at_local)}) sem associação inequívoca a uma NF. Consulte a observação original; nenhuma NF foi selecionada automaticamente.</div>`:''}<div class="gd-stat gd-trip-stats"><div><span>Notas fiscais</span><b>${trip.totalInvoices}</b></div><div><span>Paradas</span><b>${trip.totalStops}</b></div><div><span>Progresso</span><b>${trip.completedInvoices}/${trip.totalInvoices}</b></div><div><span>Conclusão</span><b>${trip.progressPercent}%</b></div></div><div class="gd-progress"><span style="width:${trip.progressPercent}%"></span></div>${manifest.status==='in_progress'?`<p class="gd-current-stop"><b>${esc(statusLine)}</b></p>`:''}<h3>Sequência programada</h3><ol class="gd-trip-stops">${stopsHtml}</ol><div class="gd-observations gd-driver-observations"><b>Observações operacionais completas</b><br>${highlightOperationalNotes(observations)}</div><div class="gd-toolbar gd-trip-actions">${primary}${manifest.status!=='completed'&&canReadMessages?`<button type="button" class="btn ghost" data-gd-driver-message="${esc(manifest.id)}">Mensagens <span class="gd-unread-badge" data-gd-unread-count hidden>0</span></button>`:''}${manifest.status!=='completed'&&canReorder?`<button type="button" class="btn ghost" data-gd-driver-reorder="${esc(manifest.id)}">Alterar sequência</button>`:''}</div></article>`;
    }).join('');
    const pendingStandalone=view.standaloneDeliveries.filter((delivery)=>String(delivery.status||'pendente')!=='entregue'&&!delivery.confirmado);
    const avulsoHtml=pendingStandalone.length?`<section class="gd-standalone"><h2>Entregas avulsas</h2>${pendingStandalone.map((delivery)=>`<article class="panel gd-standalone-card"><h3>NF ${esc(delivery.numero_nf||'—')} · ${esc(nomeDestinatario(delivery.destinatario)||'Destinatário')}</h3><p>${esc(delivery.endereco_entrega||'Endereço não cadastrado')} · ${esc([delivery.cidade,delivery.uf].filter(Boolean).join('/'))}</p>${legacy.hasPermission?.('rotaIntegrada.navigate')?`<button type="button" class="btn orange full" data-gd-single-nav="${esc(delivery.id)}">Iniciar rota avulsa</button>`:''}</article>`).join('')}</section>`:'';
    root.innerHTML=`<h1>Minhas viagens</h1><p class="gd-muted">Um manifesto corresponde a uma viagem contínua; notas fiscais vinculadas não aparecem como entregas avulsas.</p>${tripsHtml}${avulsoHtml}${!tripsHtml&&!avulsoHtml?'<div class="panel gd-empty">Tudo certo! Nenhuma viagem ou entrega avulsa pendente.</div>':''}`;
    const tbody=document.getElementById('listaEntregas');
    if(tbody&&typeof window.row==='function')tbody.innerHTML=view.standaloneDeliveries.map((delivery)=>window.row(delivery)).join('');
    root.querySelectorAll('[data-gd-trip-action]').forEach((button)=>button.addEventListener('click',async()=>{
      try{
        const action=button.dataset.gdTripAction,id=button.dataset.gdTripId;
        if(action==='start')await startDriverTrip(id);
        else if(action==='resume')await resumeDriverTrip(id);
        else if(action==='pause')pauseDriverTrip(id);
      }catch(error){showError(error);}
    }));
    root.querySelectorAll('[data-gd-single-nav]').forEach((button)=>button.addEventListener('click',async()=>{
      try{if(typeof window.abrirRotaEntrega!=='function')throw new Error('A navegação não está disponível.');await window.abrirRotaEntrega(button.dataset.gdSingleNav);}
      catch(error){showError(error);}
    }));
    root.querySelectorAll('[data-gd-proof]').forEach((button)=>button.addEventListener('click',()=>window.abrirComprovante?.(button.dataset.gdProof)));
    root.querySelectorAll('[data-gd-driver-reorder]').forEach((button)=>button.addEventListener('click',()=>openReorder(button.dataset.gdDriverReorder)));
    root.querySelectorAll('[data-gd-driver-message]').forEach((button)=>button.addEventListener('click',()=>manageConversation(button.dataset.gdDriverMessage).catch(showError)));
    updateMessageBadges();
  };

  const renderTripRouteContext = (detail,trip,invoice) => {
    const routePage=document.getElementById('rotaIntegrada');if(!routePage||!invoice)return;
    const stops=trip.stops.filter((entry)=>entry.invoices.length>0);
    const stopIndex=stops.findIndex((entry)=>String(entry.stop.id)===String(invoice.parada_id));
    const stop=stops[stopIndex]?.stop||{};
    const summary=document.getElementById('rotaResumo');
    const routeSummary=`Manifesto ${detail.manifest.numero_manifesto} · Parada ${stopIndex+1} de ${trip.totalStops} · NF ${invoice.numero_nf} · ${invoice.destinatario||stop.destinatario||''}`;
    if(summary)summary.textContent=routeSummary;
    let context=document.getElementById('gdTripRouteSummary');
    if(!context){context=document.createElement('div');context.id='gdTripRouteSummary';context.className='gd-trip-route-summary';document.getElementById('navTop')?.append(context);}
    context.textContent=routeSummary;
    let note=document.getElementById('gdTripRouteNotes');
    if(!note){note=document.createElement('div');note.id='gdTripRouteNotes';note.className='gd-hidden';document.getElementById('navTop')?.append(note);}
    note.innerHTML=`<b>Observações operacionais completas do manifesto</b><br>${highlightOperationalNotes(detail.manifest.observacoes_originais||'Sem observações operacionais registradas.')}`;
    note.setAttribute('aria-hidden','true');
    let controls=document.getElementById('gdTripRouteControls');
    if(!controls){controls=document.createElement('div');controls.id='gdTripRouteControls';controls.className='gd-toolbar';document.getElementById('rotaAviso')?.insertAdjacentElement('afterend',controls);}
    controls.innerHTML='<button type="button" class="btn ghost" id="gdTripFailure">Registrar tentativa sem entrega</button><span class="gd-muted">A NF permanece pendente; a tentativa fica registrada na auditoria.</span>';
    document.getElementById('gdTripFailure')?.addEventListener('click',()=>recordTripFailure(detail.manifest.id,invoice.entrega_id));
  };

  const refreshDriver = async () => {
    if(legacy.perfil?.perfil!=='motorista')return;
    if(state.driverBusy){state.driverRefreshPending=true;return;}
    state.driverBusy=true;
    try{
      const listed=await loadAllList();
      if(listed.truncated)throw new Error('A lista excedeu o limite seguro de 5.000 manifestos; atualização bloqueada para evitar duplicidade entre NFs vinculadas e avulsas.');
      const active=listed.manifests.filter((m)=>['released','in_progress'].includes(m.status));
      const completedWithPending=listed.manifests.filter((m)=>m.status==='completed'&&Number(m.entregas_total||0)>Number(m.entregas_concluidas||0));
      const details=await mapLimit([...active,...completedWithPending],8,(m)=>invoke({action:'get',id:m.id}).catch(()=>null));
      if(details.some((detail)=>!detail))throw new Error('Um ou mais detalhes de manifesto não foram carregados; atualização bloqueada para evitar duplicidade.');
      state.driverManifests=details.filter((detail)=>['released','in_progress'].includes(detail.manifest?.status));
      state.completedManifestLinks=details.filter((detail)=>detail.manifest?.status==='completed');
      state.driverDataLoaded=true;state.driverLoadError='';
      for(const detail of state.driverManifests){
        const trip=tripForDetail(detail);
        if(detail.manifest.status==='in_progress'&&!trip?.currentInvoice){
          try{const result=await invoke({action:'complete-manifest',id:detail.manifest.id});if(result.completed?.status==='completed')detail.manifest.status='completed';}catch(error){console.warn('Conclusão da viagem pendente:',error.message);}
        }
      }
      renderDriverCards();
      if(state.resumeAfterForeground){const requestedVersion=state.resumeRequestVersion;await resumeSavedActiveTrip();if(requestedVersion===state.resumeRequestVersion)state.resumeAfterForeground=false;}
      await recoverPendingMessages(true);
    }catch(error){console.warn('Manifestos do motorista:',error.message);state.driverLoadError='Não foi possível carregar os manifestos. Atualize a tela ou solicite apoio à central; as NFs não foram exibidas como avulsas para evitar duplicidade.';renderDriverCards();}finally{state.driverBusy=false;if(state.driverRefreshPending){state.driverRefreshPending=false;setTimeout(()=>refreshDriver(),0);}}
  };

  const openTripNavigation = async (detail,trip,invoice) => {
    if(!invoice?.entrega_id)throw new Error('A próxima NF ainda não está vinculada a uma entrega válida.');
    if(!(legacy.entregas||[]).some((delivery)=>String(delivery.id)===String(invoice.entrega_id)))await legacy.carregarEntregas();
    if(!(legacy.entregas||[]).some((delivery)=>String(delivery.id)===String(invoice.entrega_id)))throw new Error('A entrega individual da próxima NF não está disponível para este motorista. Peça à central para verificar o vínculo.');
    const current={manifest_id:detail.manifest.id,current_delivery_id:invoice.entrega_id,paused:false};
    saveActiveTrip(current);
    if(typeof window.abrirRotaEntrega!=='function')throw new Error('A navegação integrada não está disponível.');
    await window.abrirRotaEntrega(invoice.entrega_id);
    renderTripRouteContext(detail,trip,invoice);
  };
  const startDriverTrip = async (manifestId) => {
    const detail=detailForManifest(manifestId);const trip=detail&&tripForDetail(detail);const invoice=currentPendingInvoice(trip);
    if(!detail||!invoice)throw new Error('Não há NFs pendentes nesta viagem.');
    const observations=String(detail.manifest.observacoes_originais||'Sem observações operacionais registradas.');
    if(!window.confirm(`Antes de iniciar, leia as observações completas exibidas no cartão do manifesto.\n\n${observations}\n\nDeclaro que li e estou ciente dos agendamentos, horários-limite e exigências operacionais. Iniciar a viagem?`))return;
    pauseOtherActiveTrip(manifestId);
    await invoke({action:'start-manifest',id:manifestId,acknowledged:true});
    saveActiveTrip({manifest_id:manifestId,current_delivery_id:invoice.entrega_id,paused:true});
    try{await openTripNavigation(detail,trip,invoice);}catch(error){renderDriverCards();refreshDriver();throw error;}
    refreshDriver();
  };
  const resumeDriverTrip = async (manifestId) => {
    const detail=detailForManifest(manifestId);const trip=detail&&tripForDetail(detail);
    if(!detail||!trip)throw new Error('Não foi possível recuperar a viagem. Atualize a tela e tente novamente.');
    const saved=readActiveTrip(manifestId);const savedInvoice=saved?detail.invoices.find((item)=>String(item.entrega_id)===String(saved.current_delivery_id)):null;
    const invoice=savedInvoice&&savedInvoice.delivery_status!=='entregue'&&!savedInvoice.attempt_failed?savedInvoice:currentPendingInvoice(trip);
    if(!invoice){await invoke({action:'complete-manifest',id:manifestId});clearActiveTrip(manifestId);await legacy.carregarEntregas();return;}
    pauseOtherActiveTrip(manifestId);
    if(savedInvoice&&savedInvoice.parada_id===invoice.parada_id&&typeof window.iniciarBaixa==='function'&&saved?.resume_proof===true){window.iniciarBaixa(invoice.entrega_id);return;}
    await openTripNavigation(detail,trip,invoice);
  };
  const resumeSavedActiveTrip = async () => {
    if(legacy.perfil?.perfil!=='motorista'||document.visibilityState!=='visible')return false;
    const saved=readActiveTrip();
    if(!saved||saved.paused!==false)return false;
    const detail=state.driverManifests.find((item)=>String(item.manifest?.id)===String(saved.manifest_id));
    if(!detail||detail.manifest?.status!=='in_progress')return false;
    const trip=tripForDetail(detail);
    const savedInvoice=detail.invoices.find((item)=>String(item.entrega_id)===String(saved.current_delivery_id));
    const invoice=savedInvoice&&savedInvoice.delivery_status!=='entregue'&&!savedInvoice.attempt_failed?savedInvoice:currentPendingInvoice(trip);
    if(!invoice)return false;
    const routePage=document.getElementById('rotaIntegrada');
    const sameVisibleRoute=routePage&&!routePage.classList.contains('hidden')&&typeof rotaAtual!=='undefined'&&String(rotaAtual?.id)===String(invoice.entrega_id)&&typeof navAtiva!=='undefined'&&navAtiva;
    if(sameVisibleRoute)return false;
    await resumeDriverTrip(saved.manifest_id);
    return true;
  };
  const pauseDriverTrip = (manifestId) => {
    const saved=readActiveTrip(manifestId)||{};saveActiveTrip({...saved,manifest_id:manifestId,paused:true});
    window.pararGPS?.();
    renderDriverCards();
  };
  const handleTripOutcome = async (manifestId,deliveryId) => {
    await legacy.carregarEntregas();
    const refreshed=await invoke({action:'get',id:manifestId});
    state.driverManifests=state.driverManifests.map((detail)=>detail.manifest.id===manifestId?refreshed:detail);
    const trip=tripForDetail(refreshed);const completed=refreshed.invoices.find((invoice)=>String(invoice.entrega_id)===String(deliveryId));
    const next=currentPendingInvoice(trip);
    if(!next){
      if(refreshed.manifest.status!=='completed')await invoke({action:'complete-manifest',id:manifestId});
      clearActiveTrip(manifestId);
      await legacy.show('entregas');
      renderDriverCards();
      return true;
    }
    const sameStop=completed&&String(completed.parada_id)===String(next.parada_id);
    saveActiveTrip({manifest_id:manifestId,current_delivery_id:next.entrega_id,paused:false,resume_proof:sameStop});
    if(sameStop&&typeof window.iniciarBaixa==='function')window.iniciarBaixa(next.entrega_id);
    else await openTripNavigation(refreshed,trip,next);
    renderDriverCards();
    return true;
  };
  const recordTripFailure = async (manifestId,deliveryId) => {
    if(!deliveryId)throw new Error('NF sem entrega individual vinculada.');
    const reason=window.prompt('Motivo da tentativa sem entrega (ex.: destinatário ausente, local fechado):');
    if(reason===null)return;
    const attemptReason=String(reason).trim();if(attemptReason.length<5)throw new Error('Descreva o motivo em pelo menos cinco caracteres.');
    await invoke({action:'delivery-attempt-failed',manifest_id:manifestId,delivery_id:deliveryId,attempt_id:uuid(),reason:attemptReason});
    const refreshed=await invoke({action:'get',id:manifestId});
    state.driverManifests=state.driverManifests.map((detail)=>detail.manifest.id===manifestId?refreshed:detail);
    const trip=tripForDetail(refreshed);const next=currentPendingInvoice(trip);
    if(!next){
      await invoke({action:'complete-manifest',id:manifestId});clearActiveTrip(manifestId);await legacy.show('entregas');renderDriverCards();return;
    }
    saveActiveTrip({manifest_id:manifestId,current_delivery_id:next.entrega_id,paused:false});
    if(String(next.parada_id)===String(refreshed.invoices.find((item)=>String(item.entrega_id)===String(deliveryId))?.parada_id)&&typeof window.iniciarBaixa==='function')window.iniciarBaixa(next.entrega_id);
    else await openTripNavigation(refreshed,trip,next);
    renderDriverCards();
  };

  const scheduleDriverRefresh = () => {
    if(state.driverRefreshTimer)clearTimeout(state.driverRefreshTimer);
    state.driverRefreshTimer=setTimeout(()=>{
      state.driverRefreshTimer=null;
      if(legacy.perfil?.perfil==='motorista'&&document.visibilityState==='visible')legacy.carregarEntregas().catch((error)=>console.warn('Atualização de entregas:',error.message));
    },350);
  };
  const messageDetailFor=(manifestId)=>detailForManifest(manifestId)||state.monitorData.find((detail)=>String(detail.manifest?.id)===String(manifestId))||null;
  const messageUnreadCount=(manifestId,rows)=>{
    const userId=String(legacy.perfil?.user_id||''),detail=messageDetailFor(manifestId),driverId=String(detail?.manifest?.motorista_id||'');
    return (rows||[]).filter((message)=>!message.read_at&&(legacy.perfil?.perfil==='motorista'?String(message.recipient_user_id)===userId:String(message.sender_user_id)===driverId&&driverId!==userId)).length;
  };
  const updateMessageBadges=()=>{
    document.querySelectorAll('[data-gd-unread-count]').forEach((badge)=>{
      const button=badge.closest('[data-gd-driver-message],[data-gd-monitor-message],[data-gd-nav-message]');
      const id=button?.dataset.gdDriverMessage||button?.dataset.gdMonitorMessage||button?.dataset.gdNavMessage||'';
      const count=Number(state.unreadByManifest.get(String(id))||0);
      badge.textContent=count>99?'99+':String(count);badge.hidden=count===0;
      badge.setAttribute('aria-label',`${count} mensagens não lidas`);
    });
    const navButton=document.getElementById('gdNavMessages');
    if(navButton){const active=readActiveTrip();const first=[...state.unreadByManifest].find(([,count])=>count>0)?.[0];navButton.dataset.gdNavMessage=String(active?.manifest_id||first||'');const count=[...state.unreadByManifest.values()].reduce((total,value)=>total+Number(value||0),0);const badge=navButton.querySelector('[data-gd-unread-count]');if(badge){badge.textContent=count>99?'99+':String(count);badge.hidden=count===0;badge.setAttribute('aria-label',`${count} mensagens não lidas`);}}
  };
  const mergeMessageRows=(manifestId,incoming)=>{
    const id=String(manifestId),merged=new Map((state.messageRows.get(id)||[]).map((message)=>[String(message.id),message]));
    for(const message of incoming||[])if(message?.id)merged.set(String(message.id),{...merged.get(String(message.id)),...message});
    const rows=[...merged.values()].sort((a,b)=>Date.parse(a.created_at||0)-Date.parse(b.created_at||0)||String(a.id).localeCompare(String(b.id)));
    state.messageRows.set(id,rows);state.unreadByManifest.set(id,messageUnreadCount(id,rows));updateMessageBadges();
    if(String(state.messagePanelManifest)===id&&state.messagePanelSafe)renderConversationMessages();
    return rows;
  };
  const isDriverMessage=(message)=>{
    const detail=messageDetailFor(message?.manifesto_id);return !!detail&&String(message?.sender_user_id)===String(detail.manifest?.motorista_id||'');
  };
  const isIncomingMessage=(message)=>{
    const userId=String(legacy.perfil?.user_id||'');
    return String(message?.recipient_user_id)===userId||(legacy.perfil?.perfil==='admin'&&isDriverMessage(message)&&String(message?.sender_user_id)!==userId);
  };
  const messageCanBeReadHere=(message)=>{
    if(legacy.perfil?.perfil==='motorista')return String(message?.recipient_user_id)===String(legacy.perfil?.user_id||'');
    return legacy.perfil?.perfil==='admin'&&isDriverMessage(message);
  };
  const playMessageAlert=()=>{
    try{
      const AudioContextClass=window.AudioContext||window.webkitAudioContext;
      if(AudioContextClass&&!state.messageAudioContext)state.messageAudioContext=new AudioContextClass();
      const context=state.messageAudioContext;if(context?.state==='suspended')context.resume().catch(()=>{});
      if(context?.state==='running'){
        [880,660].forEach((frequency,index)=>{const oscillator=context.createOscillator(),gain=context.createGain(),start=context.currentTime+index*.18;oscillator.frequency.value=frequency;oscillator.type='sine';gain.gain.setValueAtTime(.0001,start);gain.gain.exponentialRampToValueAtTime(.12,start+.025);gain.gain.exponentialRampToValueAtTime(.0001,start+.13);oscillator.connect(gain);gain.connect(context.destination);oscillator.start(start);oscillator.stop(start+.14);});
      }
    }catch(_){}
    try{if(document.visibilityState==='visible'&&typeof navigator!=='undefined'&&typeof navigator.vibrate==='function')navigator.vibrate([80,45,80]);}catch(_){}
  };
  const showMessageToast=(manifestId,{canOpen=true}={})=>{
    const nav=document.getElementById('rotaIntegrada'),fullscreenRoot=document.fullscreenElement;
    const fullscreenContainsNavigation=!!(fullscreenRoot&&nav&&(fullscreenRoot===nav||fullscreenRoot.contains(nav)));
    const inNavigation=!!nav&&(nav.classList.contains('nav-expand')||fullscreenRoot===nav||!!(fullscreenRoot&&fullscreenRoot.contains(nav))||!!(fullscreenRoot&&nav.contains(fullscreenRoot)));
    const toastHost=fullscreenContainsNavigation?fullscreenRoot:inNavigation&&nav?nav:fullscreenRoot||document.body;
    let toast=document.getElementById('gdMessageToast');
    if(!toast){toast=document.createElement('div');toast.id='gdMessageToast';toast.className='gd-message-toast';toast.setAttribute('role','status');toast.setAttribute('aria-live','polite');}
    if(toast.parentElement!==toastHost)toastHost.append(toast);
    toast.replaceChildren();const copy=document.createElement('span');copy.className='gd-message-toast-copy';const title=document.createElement('strong');title.textContent=legacy.perfil?.perfil==='motorista'?'Você tem uma nova mensagem':'Nova resposta do motorista.';copy.append(title);
    if(legacy.perfil?.perfil==='motorista'){const hint=document.createElement('span');hint.textContent='Consulte quando estiver parado em local seguro.';copy.append(hint);}toast.append(copy);
    toast.dataset.navigation=inNavigation?'true':'false';
    if(canOpen&&!inNavigation){const button=document.createElement('button');button.type='button';button.className='gd-smallbtn';button.textContent='Abrir conversa';button.addEventListener('click',()=>manageConversation(manifestId).catch((error)=>{const status=document.getElementById('gdConversationStatus');if(status)status.textContent=error.message;}));toast.append(button);}
    toast.hidden=false;clearTimeout(state.messageToastTimer);state.messageToastTimer=setTimeout(()=>{toast.hidden=true;},7000);
  };
  const notifyIncomingMessage=(row)=>{
    if(!row||!isIncomingMessage(row))return;
    const alertKey=`${row.manifesto_id}:${row.id}`;
    if(state.alertedMessageIds.has(alertKey))return;
    state.alertedMessageIds.add(alertKey);
    playMessageAlert();
    if(document.visibilityState==='hidden'&&'Notification' in window&&Notification.permission==='granted')try{new Notification('Nova mensagem · Global Driver',{body:'Mensagem recebida. Consulte somente quando estiver parado em local seguro.',tag:`gd-msg-${row.manifesto_id}`,data:{manifestId:row.manifesto_id}});}catch(_){}
    showMessageToast(row.manifesto_id,{canOpen:true});
  };
  const acknowledgeMessageReceived=async(message)=>{
    if(!message||message.received_at||!isIncomingMessage(message))return;
    try{const result=await invoke({action:'receive-message',manifest_id:message.manifesto_id,message_id:message.id});if(result.received)mergeMessageRows(message.manifesto_id,[{...message,...result.received}]);}
    catch(error){console.warn('Confirmação de recebimento da mensagem:',error.message);}
  };
  const refreshUnreadCounts=async()=>{
    if(!legacy.perfil?.user_id)return;
    const result=await invoke({action:'list-unread-messages'}),counts=new Map();
    for(const message of result.messages||[]){const id=String(message.manifesto_id);counts.set(id,(counts.get(id)||0)+1);const cached=state.messageRows.get(id);if(cached?.some((row)=>String(row.id)===String(message.id)))mergeMessageRows(id,[message]);}
    state.unreadByManifest=counts;updateMessageBadges();return result.messages||[];
  };
  const loadConversationMessages=async(manifestId)=>{
    const messages=[];let offset=0,hasMore=true;
    while(hasMore){const page=await invoke({action:'list-messages',manifest_id:manifestId,limit:500,offset});messages.push(...(page.messages||[]));hasMore=page.has_more===true;offset=Number(page.next_offset||offset+500);if(offset>100000)throw new Error('O histórico excede o limite de paginação disponível.');}
    return messages;
  };
  const recoverPendingMessages=async(force=false)=>{
    if(!legacy.perfil?.user_id||state.messageRecoveryBusy)return;
    const now=Date.now();if(!force&&now-state.messageRecoveryLastAt<30000)return;
    state.messageRecoveryBusy=true;state.messageRecoveryLastAt=now;
    try{const pending=await refreshUnreadCounts();for(const message of pending)notifyIncomingMessage(message);await mapLimit(pending,6,(message)=>acknowledgeMessageReceived(message));if(state.messagePanelManifest&&state.messagePanelSafe){const rows=await loadConversationMessages(state.messagePanelManifest);mergeMessageRows(state.messagePanelManifest,rows);await mapLimit(rows.filter((message)=>messageCanBeReadHere(message)&&!message.received_at),6,(message)=>acknowledgeMessageReceived(message));}}
    catch(error){console.warn('Recuperação de mensagens pendentes:',error.message);}
    finally{state.messageRecoveryBusy=false;}
  };
  const applyMessageRealtime=(payload)=>{
    const row=payload?.new;if(!row?.manifesto_id||!row?.id)return;
    mergeMessageRows(row.manifesto_id,[row]);
    if(payload.eventType==='INSERT'){notifyIncomingMessage(row);acknowledgeMessageReceived(row);}
  };
  const messageStatusText=(message)=>{
    const received=message.received_at?`Recebida ${fmt(message.received_at)}`:message.read_at?'Recebida (horário não registrado)':'Aguardando recebimento';
    const read=message.read_at?`Lida ${fmt(message.read_at)}`:'Não lida';
    return `Enviada ${fmt(message.created_at)} · ${received} · ${read}`;
  };
  const renderConversationMessages=()=>{
    const list=document.getElementById('gdConversationMessages'),manifestId=String(state.messagePanelManifest||'');
    if(!list||!manifestId||!state.messagePanelSafe)return;
    const detail=messageDetailFor(manifestId),driverId=String(detail?.manifest?.motorista_id||''),userId=String(legacy.perfil?.user_id||'');
    const messages=state.messageRows.get(manifestId)||[];
    list.innerHTML=messages.map((message)=>{
      const outgoing=String(message.sender_user_id)===userId,driverSent=String(message.sender_user_id)===driverId;
      const sender=outgoing?(legacy.perfil?.perfil==='motorista'?'Você':'Central'):legacy.perfil?.perfil==='motorista'?'Central':driverSent?(detail?.manifest?.motorista_nome||'Motorista'):'Central';
      const canRead=messageCanBeReadHere(message)&&!message.read_at;
      return `<article class="gd-message-bubble ${outgoing?'outgoing':'incoming'}" data-gd-message-id="${esc(message.id)}" data-gd-message-unread="${canRead?'true':'false'}"><b>${esc(sender)}</b><p>${esc(message.body||'')}</p><time datetime="${esc(message.created_at||'')}">${esc(fmt(message.created_at))}</time><small class="gd-message-stages">${esc(messageStatusText(message))}</small></article>`;
    }).join('')||'<div class="gd-empty">Ainda não há mensagens nesta viagem.</div>';
    list.scrollTop=list.scrollHeight;
    state.messageSeenObserver?.disconnect();
    if(typeof window.IntersectionObserver==='function'){
      state.messageSeenObserver=new window.IntersectionObserver((entries)=>{for(const entry of entries)if(entry.isIntersecting&&entry.intersectionRatio>=.7){const id=entry.target.dataset.gdMessageId,message=(state.messageRows.get(manifestId)||[]).find((row)=>String(row.id)===String(id));if(message&&messageCanBeReadHere(message)&&!message.read_at)markMessageRead(manifestId,message).catch((error)=>console.warn('Confirmação de leitura:',error.message));}}, {root:list,threshold:.7});
      list.querySelectorAll('[data-gd-message-unread="true"]').forEach((element)=>state.messageSeenObserver.observe(element));
    }
  };
  const markMessageRead=async(manifestId,message)=>{
    if(!messageCanBeReadHere(message)||message.read_at)return;
    const result=await invoke({action:'read-message',manifest_id:manifestId,message_id:message.id});
    if(result.read)mergeMessageRows(manifestId,[{...message,...result.read}]);
  };
  const ensureMessagePanel=()=>{
    let panel=document.getElementById('gdConversationPanel');if(panel)return panel;
    const main=document.querySelector('#app main');if(!main)return null;
    panel=document.createElement('aside');panel.id='gdConversationPanel';panel.className='gd-conversation-panel';panel.hidden=true;panel.setAttribute('role','dialog');panel.setAttribute('aria-modal','false');panel.setAttribute('aria-labelledby','gdConversationTitle');
    panel.innerHTML='<header class="gd-conversation-header"><div><b id="gdConversationTitle">Conversa do manifesto</b><small id="gdConversationSubtitle">Histórico vinculado à viagem</small></div><button type="button" class="gd-smallbtn" id="gdConversationClose" aria-label="Fechar conversa">×</button></header><div id="gdConversationSafetyGate" class="gd-conversation-safety" hidden><b>Somente parado em local seguro</b><p>Pare o veículo e pause a navegação antes de consultar ou responder.</p><label class="gd-check"><input type="checkbox" id="gdConversationSafe"> Confirmo que estou parado em local seguro.</label></div><div id="gdConversationMessages" class="gd-conversation-messages" role="log" aria-live="polite" aria-relevant="additions text"></div><form id="gdConversationForm" class="gd-conversation-form"><label class="gd-sr-only" for="gdConversationInput">Mensagem</label><textarea id="gdConversationInput" maxlength="1000" rows="2" placeholder="Digite sua mensagem…" required></textarea><button type="submit" class="btn orange" id="gdConversationSend">Enviar</button><p id="gdConversationStatus" role="status" aria-live="polite"></p></form>';
    const monitorGrid=legacy.hasScreenAccess?.('gdMonitor')?document.querySelector('#gdMonitor .gd-monitor-grid'):null;
    if(monitorGrid){panel.classList.add('gd-monitor-conversation-panel');monitorGrid.append(panel);}else main.append(panel);
    panel.querySelector('#gdConversationClose').addEventListener('click',closeConversation);
    panel.querySelector('#gdConversationSafe').addEventListener('change',(event)=>{
      state.messagePanelSafe=event.target.checked;
      const list=panel.querySelector('#gdConversationMessages'),form=panel.querySelector('#gdConversationForm'),isDriver=legacy.perfil?.perfil==='motorista';
      list.hidden=isDriver&&!state.messagePanelSafe;form.querySelector('#gdConversationInput').disabled=isDriver?(!state.messagePanelSafe||!state.messagePanelSendAllowed):!legacy.hasPermission?.('gdMonitor.send_message');form.querySelector('#gdConversationSend').disabled=isDriver?(!state.messagePanelSafe||!state.messagePanelSendAllowed):!legacy.hasPermission?.('gdMonitor.send_message');
      if(state.messagePanelSafe)renderConversationMessages();else{state.messageSeenObserver?.disconnect();list.innerHTML='';}
    });
    panel.querySelector('#gdConversationForm').addEventListener('submit',async(event)=>{
      event.preventDefault();const manifestId=String(state.messagePanelManifest||''),detail=messageDetailFor(manifestId),isDriver=legacy.perfil?.perfil==='motorista';
      const input=panel.querySelector('#gdConversationInput'),button=panel.querySelector('#gdConversationSend'),status=panel.querySelector('#gdConversationStatus'),body=String(input.value||'').trim();
      if(!manifestId||!body)return;
      if(isDriver&&(!state.messagePanelSafe||!panel.querySelector('#gdConversationSafe').checked||legacy.navigationActive||readActiveTrip(manifestId)?.paused===false)){status.textContent='Pare e pause a navegação em local seguro antes de responder.';return;}
      if(isDriver&&detail?.manifest?.status!=='in_progress'){status.textContent='O motorista só pode responder durante uma viagem ativa.';return;}
      button.disabled=true;status.textContent='Enviando…';
      try{const result=await invoke({action:'send-message',manifest_id:manifestId,body,safe_to_message:isDriver?panel.querySelector('#gdConversationSafe').checked:true});mergeMessageRows(manifestId,[result.message]);input.value='';status.textContent=`Enviada ${fmt(result.message.created_at)} · aguardando recebimento.`;}
      catch(error){status.textContent=`Não enviada: ${error.message}. A mensagem não foi registrada.`;}
      finally{button.disabled=false;input.focus();}
    });
    return panel;
  };
  const closeConversation=()=>{const panel=document.getElementById('gdConversationPanel');if(!panel)return;state.messageSeenObserver?.disconnect();panel.hidden=true;document.querySelector('#gdMonitor .gd-monitor-grid')?.classList.remove('gd-monitor-grid-conversation');state.messagePanelManifest=null;state.messagePanelSafe=false;state.messagePanelSendAllowed=false;};
  const manageConversation=async(manifestId)=>{
    const id=String(manifestId||'');if(!id)throw new Error('Selecione um manifesto para abrir a conversa.');
    const panel=ensureMessagePanel();if(!panel)throw new Error('A conversa não está disponível nesta tela.');
    let detail=messageDetailFor(id);if(!detail){detail=await invoke({action:'get',id});if(legacy.perfil?.perfil==='motorista')state.driverManifests.push(detail);else state.monitorData.push(detail);}
    const isDriver=legacy.perfil?.perfil==='motorista',activeTrip=readActiveTrip(id);
    if(isDriver&&(legacy.navigationActive||activeTrip?.paused===false)){showMessageToast(id,{canOpen:false});return;}
    state.messagePanelManifest=id;state.messagePanelSafe=!isDriver;state.messagePanelSendAllowed=isDriver?detail.manifest?.status==='in_progress':legacy.hasPermission?.('gdMonitor.send_message')===true;if(!isDriver)document.querySelector('#gdMonitor .gd-monitor-grid')?.classList.add('gd-monitor-grid-conversation');panel.hidden=false;
    panel.querySelector('#gdConversationTitle').textContent=`Manifesto ${detail.manifest?.numero_manifesto||''} · ${isDriver?'Central':'Motorista'}`;
    panel.querySelector('#gdConversationSubtitle').textContent=`${detail.manifest?.motorista_nome||'Motorista'} · ${({released:'Disponível',in_progress:'Em viagem',completed:'Concluído'})[detail.manifest?.status]||detail.manifest?.status||'Manifesto'}`;
    const gate=panel.querySelector('#gdConversationSafetyGate'),safe=panel.querySelector('#gdConversationSafe'),list=panel.querySelector('#gdConversationMessages'),input=panel.querySelector('#gdConversationInput'),send=panel.querySelector('#gdConversationSend'),status=panel.querySelector('#gdConversationStatus');
    gate.hidden=!isDriver;safe.checked=false;list.hidden=isDriver;input.disabled=isDriver||!legacy.hasPermission?.('gdMonitor.send_message');send.disabled=isDriver||!legacy.hasPermission?.('gdMonitor.send_message');input.value='';
    status.textContent=isDriver&&detail.manifest?.status!=='in_progress'?'A conversa está disponível para consulta; respostas serão habilitadas quando a viagem estiver em andamento.':'';
    list.innerHTML='<div class="gd-empty">Carregando histórico…</div>';
    try{
      const messages=await loadConversationMessages(id);mergeMessageRows(id,messages);
      await mapLimit(messages.filter((message)=>!message.received_at&&isIncomingMessage(message)),6,(message)=>acknowledgeMessageReceived(message));
      if(!isDriver)renderConversationMessages();
      await refreshUnreadCounts();
    }catch(error){status.textContent=`Não foi possível carregar o histórico: ${error.message}`;}
  };
  const lockDriverConversation=()=>{
    if(legacy.perfil?.perfil!=='motorista')return;
    const panel=document.getElementById('gdConversationPanel');if(!panel||panel.hidden)return;
    closeConversation();
  };
  const ensureMessageRealtime=()=>{
    const userId=legacy.perfil?.user_id;if(!userId||!legacy.sb?.channel||state.messageChannelUser===userId)return;
    if(state.messageChannel)legacy.sb.removeChannel?.(state.messageChannel);state.messageChannelUser=userId;
    state.messageChannel=legacy.sb.channel(`global-driver-messages-${userId}`)
      .on('postgres_changes',{event:'*',schema:'public',table:'global_manifesto_mensagens'},applyMessageRealtime)
      .subscribe((status)=>{if(status==='SUBSCRIBED')recoverPendingMessages(true);else if(['CHANNEL_ERROR','TIMED_OUT','CLOSED'].includes(status))setTimeout(()=>recoverPendingMessages(true),2000);});
    if(!state.messagePollTimer)state.messagePollTimer=setInterval(()=>{if(document.visibilityState==='visible')recoverPendingMessages(false);},15000);
  };
  const ensureDriverRealtime = () => {
    const userId=legacy.perfil?.perfil==='motorista'?legacy.perfil.user_id:null;if(!userId||!legacy.sb?.channel)return;
    if(state.driverChannelUser!==userId){if(state.driverChannel)legacy.sb.removeChannel?.(state.driverChannel);state.driverChannelUser=userId;state.driverChannel=legacy.sb.channel(`global-driver-deliveries-${userId}`).on('postgres_changes',{event:'*',schema:'public',table:'global_entregas',filter:`motorista_id=eq.${userId}`},scheduleDriverRefresh).subscribe();}
    ensureMessageRealtime();
  };
  const install = () => {
    addStyles();addPage();addNavigation();
    const monitorStats=document.getElementById('gdMonitorStats');
    if(monitorStats&&!document.getElementById('gdMonitorCentralUpdate'))monitorStats.insertAdjacentHTML('afterend','<div id="gdMonitorCentralUpdate" class="gd-monitor-central-update">Última atualização da central: ainda não recebida.</div>');
    const monitorNote=document.querySelector('#gdMonitor .gd-muted');
    if(monitorNote&&!monitorNote.textContent.includes('Sinal de GPS: verde até 30 s'))monitorNote.textContent+=' Sinal de GPS: verde até 30 s, amarelo acima de 30 s até 60 s e vermelho acima de 60 s. A última posição válida permanece no mapa mesmo sem comunicação atual.';
    const grayRiskOption=document.querySelector('#gdFilterRisk option[value="gray"]');if(grayRiskOption)grayRiskOption.textContent='Sem previsão de chegada';
    document.getElementById('gdNew')?.addEventListener('click',()=>newManifest().catch(showError));
    document.getElementById('gdRefresh')?.addEventListener('click',()=>loadAdminData().catch(showError));
    document.getElementById('gdCloseReorder')?.addEventListener('click',closeReorder);
    const originalShow=window.show;
    if(typeof originalShow==='function')window.show=function(id,button){const routePage=document.getElementById('rotaIntegrada');if(id!=='rotaIntegrada'&&routePage&&!routePage.classList.contains('hidden')){const saved=readActiveTrip();if(saved&&saved.paused===false)saveActiveTrip({...saved,paused:true});}originalShow(id,button);openPageHandler(id);};
    const originalLogout=window.sair;
    if(typeof originalLogout==='function')window.sair=async function(...args){const saved=readActiveTrip();if(saved&&saved.paused===false){saveActiveTrip({...saved,paused:true,logout_at:new Date().toISOString()});showMessage('Viagem preservada para retomada após o próximo login. O evento de logout não é enviado à Torre nesta versão.','gd-alert');}return originalLogout.apply(this,args);};
    const originalRender=window.renderEntregas;
    if(typeof originalRender==='function')window.renderEntregas=function(){originalRender();if(legacy.perfil?.perfil==='motorista'){state.resumeAfterForeground=true;state.resumeRequestVersion++;ensureDriverRealtime();renderDriverCards();refreshDriver();}};
    const originalNavToggle=window.ativarNav;
    if(typeof originalNavToggle==='function')window.ativarNav=function(...args){const result=originalNavToggle.apply(this,args);const saved=readActiveTrip();if(saved)saveActiveTrip({...saved,paused:!legacy.navigationActive});if(legacy.navigationActive)lockDriverConversation();return result;};
    const originalCloseRoute=window.fecharRota;
    if(typeof originalCloseRoute==='function')window.fecharRota=function(...args){const saved=readActiveTrip();if(saved)saveActiveTrip({...saved,paused:true});const result=originalCloseRoute.apply(this,args);renderDriverCards();return result;};
    const originalOpenRoute=window.abrirRotaEntrega;
    if(typeof originalOpenRoute==='function')window.abrirRotaEntrega=async function(id,...args){const saved=readActiveTrip();if(!saved||String(saved.current_delivery_id)!==String(id)){document.getElementById('gdTripRouteNotes')?.remove();document.getElementById('gdTripRouteControls')?.remove();}return originalOpenRoute.call(this,id,...args);};
    if(legacy.perfil?.perfil==='admin'){addNavigation();}
    if(legacy.perfil?.perfil==='motorista'){state.resumeAfterForeground=true;state.resumeRequestVersion++;ensureDriverRealtime();refreshDriver();}
    document.getElementById('gdNavMessages')?.addEventListener('click',()=>{const button=document.getElementById('gdNavMessages'),id=button?.dataset.gdNavMessage||readActiveTrip()?.manifest_id;if(id)manageConversation(id).catch((error)=>{const status=document.getElementById('gdConversationStatus');if(status)status.textContent=error.message;});else showMessage('Nenhuma conversa de manifesto disponível.','gd-alert');});
    const primeMessageAudio=()=>{try{const AudioContextClass=window.AudioContext||window.webkitAudioContext;if(AudioContextClass&&!state.messageAudioContext)state.messageAudioContext=new AudioContextClass();if(state.messageAudioContext?.state==='suspended')state.messageAudioContext.resume().catch(()=>{});}catch(_){}};
    document.addEventListener('pointerdown',primeMessageAudio,{once:true,passive:true});
    document.addEventListener('visibilitychange',()=>{
      if(document.visibilityState==='hidden'){state.wasHidden=true;return;}
      if(!state.wasHidden)return;
      state.wasHidden=false;
      if(legacy.perfil?.perfil==='motorista'){state.resumeAfterForeground=true;state.resumeRequestVersion++;scheduleDriverRefresh();refreshDriver();}
      recoverPendingMessages(true);
    });
    window.addEventListener('pageshow',(event)=>{if(event.persisted&&legacy.perfil?.perfil==='motorista'){state.resumeAfterForeground=true;state.resumeRequestVersion++;refreshDriver();}});
    window.addEventListener('offline',()=>{const routePage=document.getElementById('rotaIntegrada');if(routePage&&!routePage.classList.contains('hidden'))window.mensagemRota?.('Sem conexão informada pelo dispositivo. A posição salva pela central permanece válida; esta versão web não armazena pontos GPS offline.');else showMessage('Sem conexão informada pelo dispositivo. O checkpoint do manifesto foi preservado; coordenadas offline não são enfileiradas na versão web.','gd-alert');});
    window.addEventListener('online',()=>{if(legacy.perfil?.perfil==='motorista'){state.resumeAfterForeground=true;state.resumeRequestVersion++;refreshDriver();}recoverPendingMessages(true);});
  };
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',install,{once:true});else install();

  // Driver reorder modal.
  let reorderContext=null;
  const openReorder = async (manifestId) => {
    try{
      const detail=state.driverManifests.find((d)=>d.manifest.id===manifestId)||await invoke({action:'get',id:manifestId});
      const active=(detail.routes||[]).find((r)=>r.status==='active');
      const current=(active?.sequencia||detail.stops.map((s)=>s.id)).map(String);
      const completed=new Set(detail.invoices.filter((i)=>i.delivery_status==='entregue'||i.attempt_failed===true).map((i)=>i.parada_id));
      reorderContext={detail,manifestId,current,sequence:current.slice(),completed,preview:null,location:null};
      renderReorder();document.getElementById('gdReorderModal').hidden=false;
    }catch(error){showError(error);}
  };
  const renderReorder = () => {
    const ctx=reorderContext;if(!ctx)return;const el=document.getElementById('gdReorderContent');
    const byId=new Map(ctx.detail.stops.map((s)=>[s.id,s]));
    const cards=ctx.sequence.map((id,i)=>{const stop=byId.get(id);const fixed=ctx.completed.has(id);return `<div class="gd-order-item"><b>${i+1}.</b><div class="gd-order-text"><b>${esc(stop?.destinatario||'Parada')}</b><small>${esc(stop?.endereco||'')}</small></div><button class="gd-smallbtn" data-gd-reorder-move="${i}" data-dir="-1" ${i===0||fixed||ctx.completed.has(ctx.sequence[i-1])?'disabled':''}>↑</button><button class="gd-smallbtn" data-gd-reorder-move="${i}" data-dir="1" ${i===ctx.sequence.length-1||fixed||ctx.completed.has(ctx.sequence[i+1])?'disabled':''}>↓</button></div>`;}).join('');
    el.innerHTML=`<div class="gd-alert danger"><b>ATENÇÃO, MOTORISTA!</b><br>${esc(NOTICE.replace('ATENÇÃO, MOTORISTA! ',''))}</div><div class="gd-alert">A verificação de veículo estacionado usa a posição e a velocidade informadas pelo navegador; não é uma prova antifraude e o GPS pode estar indisponível ou impreciso.</div><p><b>Observações operacionais completas</b></p><div class="gd-observations">${esc(ctx.detail.manifest.observacoes_originais||'Sem observações registradas.')}</div><h3>Sequência original</h3>${ctx.current.map((id,i)=>`<div>${i+1}. ${esc(byId.get(id)?.destinatario||id)}</div>`).join('')}<h3>Nova sequência proposta</h3>${cards}<label>Motivo da alteração<select id="gdReason"><option value="">Selecione</option><option value="traffic">Trânsito intenso</option><option value="road_block">Bloqueio de vias</option><option value="client_request">Solicitação do cliente</option><option value="recipient_closed">Destinatário fechado</option><option value="vehicle_problem">Problema com o veículo</option><option value="access_restriction">Restrição de acesso</option><option value="other">Outros motivos</option></select></label><label id="gdReasonDetailLabel" class="hidden">Descreva o motivo<input id="gdReasonDetail"></label><button class="btn ghost full" id="gdPreviewReorder">Recalcular previsão e impacto</button><div id="gdReorderPreview"></div><label class="gd-check"><input id="gdAck" class="gd-tick" type="checkbox"> ${esc(ACK)}</label><div class="gd-actions"><button id="gdConfirmReorder" class="btn orange" disabled>Confirmar alteração</button><button id="gdCancelReorder" class="btn ghost">Manter sequência original</button></div><div id="gdReorderMessage" class="gd-statusline"></div>`;
    el.querySelectorAll('[data-gd-reorder-move]').forEach((b)=>b.addEventListener('click',()=>{const i=Number(b.dataset.gdReorderMove),j=i+Number(b.dataset.dir);if(j<0||j>=ctx.sequence.length||ctx.completed.has(ctx.sequence[i])||ctx.completed.has(ctx.sequence[j]))return;[ctx.sequence[i],ctx.sequence[j]]=[ctx.sequence[j],ctx.sequence[i]];ctx.preview=null;renderReorder();}));
    el.querySelector('#gdReason').addEventListener('change',(e)=>{el.querySelector('#gdReasonDetailLabel').classList.toggle('hidden',e.target.value!=='other');});
    el.querySelector('#gdPreviewReorder').addEventListener('click',previewReorder);
    el.querySelector('#gdAck').addEventListener('change',updateReorderConfirm);
    el.querySelector('#gdReason').addEventListener('change',updateReorderConfirm);
    el.querySelector('#gdReasonDetail')?.addEventListener('input',updateReorderConfirm);
    el.querySelector('#gdConfirmReorder').addEventListener('click',confirmReorder);
    el.querySelector('#gdCancelReorder').addEventListener('click',closeReorder);
  };
  const closeReorder = () => {document.getElementById('gdReorderModal').hidden=true;reorderContext=null;};
  const captureParkedLocation = () => new Promise((resolve,reject)=>{
    if(!navigator.geolocation)return reject(new Error('GPS indisponível. A alteração exige localização atual do veículo estacionado.'));
    navigator.geolocation.getCurrentPosition((p)=>resolve({latitude:p.coords.latitude,longitude:p.coords.longitude,accuracy_m:p.coords.accuracy,speed_mps:p.coords.speed,captured_at:new Date(p.timestamp).toISOString()}),(e)=>reject(new Error('Não foi possível confirmar GPS: '+e.message)),{enableHighAccuracy:true,maximumAge:0,timeout:15000});
  });
  const previewReorder = async () => {
    const ctx=reorderContext;if(!ctx)return;
    const msg=document.getElementById('gdReorderMessage');msg.textContent='Obtendo posição e recalculando rota…';
    try{
      if(legacy.navigationActive)throw new Error('Pause a navegação e estacione antes de alterar a sequência.');
      const location=await captureParkedLocation();
      const data=await invoke({action:'preview-reorder',id:ctx.manifestId,sequence:ctx.sequence,parked_confirmed:true,location});
      ctx.location=location;ctx.preview=data;
      const preview=document.getElementById('gdReorderPreview');const impact=data.impact||'unknown';
      preview.innerHTML=`<div class="gd-alert ${impact==='mandatory_violation'||impact==='unknown'?'danger':impact==='at_risk'?'':'good'}"><b>Impacto: ${esc(impact)}</b><br>${(data.warnings||[]).map(esc).join('<br>')||'Previsão recalculada para esta sequência.'}<br>Conclusão estimada: ${esc(fmt(data.route?.metrics?.estimated_completion_at))}. ${data.route?.traffic_aware?'A previsão considera o trânsito informado no horário de partida e pode variar; não prevê condições futuras específicas de cada trecho nem garante SLA.':'Trânsito não considerado.'}</div>${(data.route?.arrivals||[]).map((x)=>`<div>${esc(x.stop_id)} · chegada ${esc(fmt(x.arrival_at))} · fim ${esc(fmt(x.completion_at))}</div>`).join('')}`;
      msg.textContent='Previsão atualizada. Leia o impacto, escolha o motivo e marque ciência para habilitar a confirmação.';updateReorderConfirm();
    }catch(error){ctx.preview=null;document.getElementById('gdReorderPreview').innerHTML=`<div class="gd-alert danger">${esc(error.message)}</div>`;msg.textContent='Não foi possível calcular; nenhuma alteração foi gravada.';updateReorderConfirm();}
  };
  const updateReorderConfirm = () => {
    const ctx=reorderContext,el=document.getElementById('gdReorderContent');if(!ctx||!el)return;
    const reason=el.querySelector('#gdReason')?.value||'';const detail=el.querySelector('#gdReasonDetail')?.value.trim()||'';const ack=el.querySelector('#gdAck')?.checked;
    const valid=!!ctx.preview&&core.evaluateReorder(ctx.current,ctx.sequence,[...ctx.completed]).ok&&ctx.current.some((id,i)=>id!==ctx.sequence[i])&&!!reason&&ack&&(reason!=='other'||detail.length>=5);
    el.querySelector('#gdConfirmReorder').disabled=!valid;
  };
  const confirmReorder = async () => {
    const ctx=reorderContext;if(!ctx)return;const el=document.getElementById('gdReorderContent');
    const reason=el.querySelector('#gdReason').value,detail=el.querySelector('#gdReasonDetail')?.value.trim()||'';
    if(!ctx.preview||!el.querySelector('#gdAck').checked||!reason||(reason==='other'&&detail.length<5))return;
    const btn=el.querySelector('#gdConfirmReorder');btn.disabled=true;el.querySelector('#gdReorderMessage').textContent='Gravando solicitação e auditoria…';
    try{
      const result=await invoke({action:'reorder',id:ctx.manifestId,sequence:ctx.sequence,reason,reason_detail:detail,acknowledged:true,observations:ctx.detail.manifest.observacoes_originais||'',parked_confirmed:true,location:ctx.location});
      const status=result.change?.status;
      el.querySelector('#gdReorderMessage').textContent=status==='pending_approval'?'Solicitação registrada. A sequência original continua ativa até decisão administrativa.':status==='applied_with_warning'?'Alteração aplicada com risco destacado e enviada para revisão administrativa.':'Alteração aplicada e auditada.';
      await refreshDriver();setTimeout(closeReorder,1200);
    }catch(error){el.querySelector('#gdReorderMessage').textContent=error.message;btn.disabled=false;}
  };
  const decideChange = async (id,approve) => {
    let reason='';let override=false;
    if(approve){reason=prompt('Justificativa administrativa para a aprovação (mínimo 10 caracteres):')||'';if(reason.trim().length<10){alert('Informe justificativa com pelo menos 10 caracteres.');return;}override=confirm('Se o recálculo comprovar violação de um horário obrigatório, você autoriza explicitamente a exceção? Se não, a solicitação será recusada quando houver violação.');}
    else if(!confirm('Rejeitar esta solicitação de alteração?'))return;
    try{await invoke({action:'decide-change',change_id:id,approve,admin_reason:reason.trim(),override_authorized:override});await loadAdminData();showMessage(approve?'Decisão administrativa registrada e auditada.':'Solicitação rejeitada e auditada.','gd-alert good');}
    catch(error){showError(error);}
  };

  // Admin and operations monitor; uses authorized existing GPS rows without fabricating positions.
  const parseMonitorCoordinate=(value,min,max)=>{
    if((typeof value!=='number'&&typeof value!=='string')||(typeof value==='string'&&!value.trim()))return null;
    const parsed=Number(value);return Number.isFinite(parsed)&&parsed>=min&&parsed<=max?parsed:null;
  };
  const monitorGeoPoint=(latitude,longitude)=>{
    const lat=parseMonitorCoordinate(latitude,-90,90),lng=parseMonitorCoordinate(longitude,-180,180);
    return lat===null||lng===null||(lat===0&&lng===0)?null:[lat,lng];
  };
  const monitorTimestampMs=(value)=>typeof value==='string'&&value.trim()?Date.parse(value):NaN;
  const monitorTimestampLabel=(value)=>{const ms=monitorTimestampMs(value);return Number.isFinite(ms)?new Date(ms).toLocaleString('pt-BR',{dateStyle:'short',timeStyle:'medium'}):'Horário indisponível';};
  const monitorElapsedLabel=(value,now=Date.now())=>{
    const timestamp=monitorTimestampMs(value);if(!Number.isFinite(timestamp))return value?'Tempo sem comunicação indisponível':'Sem comunicação';
    const seconds=Math.floor(Math.max(0,now-timestamp)/1000);
    if(seconds<60)return `há ${seconds} s`;
    if(seconds<3600)return `há ${Math.floor(seconds/60)} min ${seconds%60} s`;
    if(seconds<86400)return `há ${Math.floor(seconds/3600)} h ${Math.floor(seconds%3600/60)} min`;
    return `há ${Math.floor(seconds/86400)} d ${Math.floor(seconds%86400/3600)} h`;
  };
  const gpsSignalInfo=(gps,now=Date.now())=>{
    if(!gps)return {color:'red',label:'Sem localização GPS válida',age:Infinity,elapsed:'Sem comunicação'};
    const timestamp=monitorTimestampMs(gps.atualizado_em);
    if(!Number.isFinite(timestamp))return {color:'red',label:'Horário da posição indisponível',age:Infinity,elapsed:'Tempo sem comunicação indisponível'};
    const age=Math.max(0,now-timestamp);
    return age<=30000?{color:'green',label:'Sinal atualizado',age,elapsed:monitorElapsedLabel(gps.atualizado_em,now)}:age<=60000?{color:'yellow',label:'Sinal com atraso',age,elapsed:monitorElapsedLabel(gps.atualizado_em,now)}:{color:'red',label:'Sem comunicação',age,elapsed:monitorElapsedLabel(gps.atualizado_em,now)};
  };
  const isMonitorOperationalManifest=(manifest)=>['planned','released','in_progress'].includes(manifest?.status);
  const getMonitorGps=(d)=>{
    const deliveryIds=new Set((d.invoices||[]).map((invoice)=>String(invoice.entrega_id)).filter(Boolean));
    const latest=(state.monitorGps||[]).filter((row)=>deliveryIds.has(String(row.entrega_id))).map((row)=>{
      const point=monitorGeoPoint(row.latitude,row.longitude);return point?{...row,latitude:point[0],longitude:point[1]}:null;
    }).filter(Boolean).sort((a,b)=>{
      const at=monitorTimestampMs(a.atualizado_em),bt=monitorTimestampMs(b.atualizado_em);
      return (Number.isFinite(bt)?bt:-Infinity)-(Number.isFinite(at)?at:-Infinity);
    })[0]||null;
    const key=String(d.manifest.id),cached=state.monitorLastValidGps.get(key);
    if(latest){
      const latestAt=monitorTimestampMs(latest.atualizado_em),cachedAt=monitorTimestampMs(cached?.atualizado_em);
      if(!cached||(!Number.isFinite(cachedAt)&&Number.isFinite(latestAt))||(Number.isFinite(latestAt)&&Number.isFinite(cachedAt)&&latestAt>=cachedAt)||(!Number.isFinite(latestAt)&&!Number.isFinite(cachedAt)))state.monitorLastValidGps.set(key,latest);
    }
    return state.monitorLastValidGps.get(key)||null;
  };
  const monitorTarget = (d) => {
    const route=(d.routes||[]).find((r)=>r.status==='active');
    const stopById=new Map((d.stops||[]).map((x)=>[String(x.id),x]));
    const pending=(route?.sequencia||[]).map(String).find((id)=>(d.invoices||[]).some((i)=>String(i.parada_id)===id&&i.delivery_status!=='entregue'&&!i.attempt_failed));
    const stop=stopById.get(pending)||null;
    const arrival=(route?.chegadas||[]).find((x)=>String(x.stop_id)===String(stop?.id));
    const commitment=[stop?.janela_fim,stop?.prazo_ate].filter(Boolean).map(Date.parse).filter(Number.isFinite).sort((a,b)=>a-b)[0]||null;
    const provisional=!route||route.fonte==='manual_review'||route.metricas?.validation_status==='pending'||route.metricas?.provisional===true;
    const eta=(!provisional&&arrival?.arrival_at)?Date.parse(arrival.arrival_at):null;
    const gps=getMonitorGps(d),signal=gpsSignalInfo(gps),gpsTimestamp=monitorTimestampMs(gps?.atualizado_em);
    const age=gps&&Number.isFinite(gpsTimestamp)?Math.max(0,Date.now()-gpsTimestamp):Infinity;
    const stale=!gps||!Number.isFinite(age)||age>Number(state.operationalSettings?.gps_stale_minutes||5)*60000;
    const tolerance=Number(state.operationalSettings?.delay_tolerance_minutes||0)*60000;
    const warn=Number(state.operationalSettings?.risk_warning_minutes||30)*60000;
    let risk='gray';
    if(d.manifest.status==='completed'){const evaluated=(d.invoices||[]).filter(i=>{const st=stopById.get(String(i.parada_id));return i.delivery_status==='entregue'&&i.delivery_completed_at&&[st?.janela_fim,st?.prazo_ate].some(Boolean);});const lateDone=evaluated.some(i=>{const st=stopById.get(String(i.parada_id));const due=[st?.janela_fim,st?.prazo_ate].filter(Boolean).map(Date.parse).filter(Number.isFinite).sort((a,b)=>a-b)[0];return due!==undefined&&Date.parse(i.delivery_completed_at)>due+tolerance;});risk=evaluated.length?(lateDone?'purple':'blue'):'gray';}
    else if(eta!==null&&commitment!==null) risk=eta>commitment+tolerance?'red':eta>=commitment-warn?'yellow':'green';
    else if((d.invoices||[]).some(i=>i.delivery_status==='entregue'&&i.delivery_completed_at)) risk='blue';
    return {route,stop,arrival,commitment,eta,provisional,gps,age,stale,signal,risk};
  };
  const monitorRiskLabel=(risk)=>({green:'No prazo previsto',yellow:'Risco de atraso',red:'Atraso previsto',blue:'Concluído no prazo observado',purple:'Concluído após prazo observado',gray:'Sem previsão de chegada'}[risk]||'Sem previsão de chegada');
  const buildMonitorTimeline=(d)=>{
    const events=[];const m=d.manifest;
    if(m.criado_em)events.push([m.criado_em,'Manifesto programado/importado']);
    if(m.liberado_em)events.push([m.liberado_em,'Manifesto liberado ao motorista']);
    if(m.iniciado_em)events.push([m.iniciado_em,'Viagem iniciada']);
    for(const r of d.routes||[])if(r.status==='active'&&r.calculada_em)events.push([r.calculada_em,r.fonte==='manual_review'?'Sequência provisória registrada':'Rota calculada/validada']);
    for(const a of d.timeline||[]){const name=({route_planned:'Rota calculada',manifest_released:'Manifesto liberado',manifest_started:'Viagem iniciada',reorder_requested:'Alteração de sequência solicitada',reorder_applied:'Sequência alterada',reorder_applied_with_warning:'Sequência alterada com alerta',reorder_approved:'Alteração aprovada',reorder_rejected:'Alteração rejeitada',delivery_attempt_failed:'Tentativa sem entrega registrada'})[a.evento]||a.evento;events.push([a.registrado_em,name]);}
    for(const c of d.changes||[])events.push([c.criado_em,`Alteração de sequência: ${c.status}`]);
    for(const i of d.invoices||[]){if(i.delivery_completed_at)events.push([i.delivery_completed_at,`NF ${i.numero_nf} baixada como entregue`]);if(i.attempt_failed_at)events.push([i.attempt_failed_at,`NF ${i.numero_nf}: tentativa sem entrega — ${i.attempt_failed_reason||'motivo não informado'}`]);}
    return [...new Map(events.filter(x=>x[0]).map(x=>[`${x[0]}|${x[1]}`,x])).values()].sort((a,b)=>Date.parse(b[0])-Date.parse(a[0])).slice(0,100);
  };
  const renderMonitorMap=()=>{
    const node=document.getElementById('gdMonitorMap');if(!node)return;
    if(state.monitorMap){state.monitorMap.remove();state.monitorMap=null;}
    if(!window.L){node.innerHTML='<div class="gd-empty">Mapa indisponível.</div>';return;}
    const leaflet=window.L,bounds=[],features=[];const selected=state.monitorData.find(d=>String(d.manifest.id)===String(state.monitorSelected));
    const rows=selected?[selected]:(state.monitorFiltered||state.monitorData).filter(d=>['released','in_progress'].includes(d.manifest.status));
    for(const d of rows){const t=monitorTarget(d),color=t.signal.color;
      const route=t.route;if(route?.metricas?.geometry?.encoded_polyline){try{const pts=decodePolyline(route.metricas.geometry.encoded_polyline);if(pts.length&&pts.every((point)=>monitorGeoPoint(point[0],point[1]))){features.push({type:'route',points:pts});bounds.push(...pts);}}catch(_){}}
      for(const stop of d.stops||[]){const point=monitorGeoPoint(stop.latitude,stop.longitude);if(point){bounds.push(point);features.push({type:'stop',point,popup:`${esc(d.manifest.numero_manifesto)} · ${esc(stop.destinatario)} · ${esc(stop.endereco)}`});}}
      const gps=t.gps,point=gps&&monitorGeoPoint(gps.latitude,gps.longitude);if(gps&&point){bounds.push(point);features.push({type:'gps',point,color,popup:`${esc(d.manifest.motorista_nome||'Motorista')} · Manifesto ${esc(d.manifest.numero_manifesto)} · ${esc(t.signal.label)} · Última localização: ${esc(monitorTimestampLabel(gps.atualizado_em))}`});}
    }
    if(!bounds.length){node.innerHTML=rows.length?'<div class="gd-empty">Nenhuma coordenada válida registrada para exibir. A posição do veículo não foi presumida.</div>':'<div class="gd-empty">Nenhum manifesto em aberto para exibir.</div>';return;}
    node.textContent='';const selectedTarget=selected?monitorTarget(selected):null,focus=selectedTarget?.gps?monitorGeoPoint(selectedTarget.gps.latitude,selectedTarget.gps.longitude):null;
    const map=leaflet.map(node).setView(focus||bounds[0],focus?16:8);state.monitorMap=map;const layers=leaflet.layerGroup().addTo(map);state.monitorLayer=layers;
    leaflet.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',{maxZoom:19,attribution:'© OpenStreetMap contributors'}).addTo(map);
    for(const feature of features){if(feature.type==='route')leaflet.polyline(feature.points,{color:'#f58220',weight:4,opacity:.55}).addTo(layers);else if(feature.type==='stop')leaflet.circleMarker(feature.point,{radius:5,color:'#30353a',fillColor:'#f58220',fillOpacity:.9}).addTo(layers).bindPopup(feature.popup);else{const icon=leaflet.divIcon({className:'gd-monitor-vehicle-marker',html:`<span class="gd-monitor-vehicle ${feature.color}" role="img" aria-label="Veículo na última posição GPS válida"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5.2 11.2 6.6 7a2 2 0 0 1 1.9-1.4h7a2 2 0 0 1 1.9 1.4l1.4 4.2 1.2.7c.6.4 1 1.1 1 1.8v3.1h-2.1a2.7 2.7 0 0 1-5.2 0h-3.4a2.7 2.7 0 0 1-5.2 0H3v-3.1c0-.7.4-1.4 1-1.8l1.2-.7ZM7.4 11h9.2l-1.1-3.3H8.5L7.4 11Zm-.5 5.8a1.2 1.2 0 1 0 0-2.4 1.2 1.2 0 0 0 0 2.4Zm10.2 0a1.2 1.2 0 1 0 0-2.4 1.2 1.2 0 0 0 0 2.4ZM5.7 13l-.8.5v.9h2.4a2.6 2.6 0 0 1 4.7 0h3.9a2.6 2.6 0 0 1 4.7 0h.4v-.9l-.8-.5H5.7Z"/></svg></span>`,iconSize:[40,40],iconAnchor:[20,20]});leaflet.marker(feature.point,{icon,title:'Última posição GPS válida'}).addTo(layers).bindPopup(feature.popup);}}
    if(!focus){if(bounds.length>1)map.fitBounds(bounds,{padding:[30,30],maxZoom:15});else map.setView(bounds[0],14);}
    setTimeout(()=>map.invalidateSize(),100);
  };
  const refreshMonitorLiveCounters=()=>{
    const now=Date.now();
    document.querySelectorAll('[data-gd-gps-status]').forEach((node)=>{
      const gps=node.dataset.gdGpsKnown==='true'?{atualizado_em:node.dataset.gdGpsAt||''}:null,info=gpsSignalInfo(gps,now);
      node.className=`gd-gps-status ${info.color}`;node.setAttribute('aria-label',`GPS: ${info.label}; ${info.elapsed}`);
      const container=node.closest('.gd-monitor-gps-fact')||node,label=container.querySelector('[data-gd-gps-label]'),age=container.querySelector('[data-gd-gps-age]');if(label)label.textContent=info.label;if(age)age.textContent=info.elapsed;
    });
  };
  const renderMonitorCentralUpdate=()=>{
    const node=document.getElementById('gdMonitorCentralUpdate');if(node)node.textContent=`Última atualização da central: ${state.monitorRefreshedAt?monitorTimestampLabel(state.monitorRefreshedAt):'ainda não recebida.'}`;
  };
  const applyMonitorFilters=()=>{
    const list=document.getElementById('gdMonitorList');if(!list)return;
    const q=(document.getElementById('gdFilterSearch')?.value||'').trim().toLocaleLowerCase('pt-BR');const driver=document.getElementById('gdFilterDriver')?.value||'';const from=document.getElementById('gdFilterDateFrom')?.value||'';const to=document.getElementById('gdFilterDateTo')?.value||'';const status=document.getElementById('gdFilterStatus')?.value||'';const risk=document.getElementById('gdFilterRisk')?.value||'';
    const rows=state.monitorData.filter(d=>{const date=String(d.manifest.data_emissao||d.manifest.criado_em||'').slice(0,10);const t=monitorTarget(d);const hay=`${d.manifest.numero_manifesto} ${d.manifest.motorista_nome||''}`.toLocaleLowerCase('pt-BR');return(!q||hay.includes(q))&&(!driver||String(d.manifest.motorista_id)===driver)&&(!from||date>=from)&&(!to||date<=to)&&(!status||d.manifest.status===status)&&(!risk||t.risk===risk);});
    if(state.monitorSelected&&!rows.some(d=>String(d.manifest.id)===String(state.monitorSelected)))state.monitorSelected=rows[0]?.manifest.id||null;state.monitorFiltered=rows;
    list.innerHTML=rows.map(d=>{const t=monitorTarget(d),complete=d.invoices.filter(i=>i.delivery_status==='entregue').length,signal=gpsSignalInfo(t.gps),known=!!t.gps,stamp=t.gps?.atualizado_em||'';return `<button class="gd-monitor-card ${String(d.manifest.id)===String(state.monitorSelected)?'selected':''}" type="button" data-gd-monitor-select="${esc(d.manifest.id)}"><b>Manifesto ${esc(d.manifest.numero_manifesto)}</b><span>${esc(d.manifest.motorista_nome||'Motorista não identificado')} · ${esc(({planned:'Programado',released:'Liberado',in_progress:'Em viagem',completed:'Concluído'})[d.manifest.status]||d.manifest.status)}</span><span>${complete}/${d.invoices.length} NFs · ${esc(t.stop?.destinatario||'Próxima parada não disponível')}</span><span class="gd-risk ${t.risk}">${esc(monitorRiskLabel(t.risk))}</span><span class="gd-gps-status ${signal.color}" data-gd-gps-status data-gd-gps-known="${known}" data-gd-gps-at="${esc(stamp)}"><b data-gd-gps-label>${esc(signal.label)}</b> · <span data-gd-gps-age>${esc(signal.elapsed)}</span></span><small class="gd-location-last"><b>Última localização recebida:</b> ${esc(known?monitorTimestampLabel(stamp):'Nenhuma posição válida registrada')}</small></button>`;}).join('')||'<div class="gd-empty">Nenhum manifesto corresponde aos filtros.</div>';
    list.querySelectorAll('[data-gd-monitor-select]').forEach(b=>b.addEventListener('click',()=>{state.monitorSelected=b.dataset.gdMonitorSelect;applyMonitorFilters();}));
    renderMonitorMap();renderMonitorDetail();
    refreshMonitorLiveCounters();
  };
  const renderMonitorDetail=()=>{
    const target=document.getElementById('gdMonitorDetail');if(!target)return;const d=state.monitorData.find(x=>String(x.manifest.id)===String(state.monitorSelected));if(!d){target.innerHTML='<div class="gd-empty">Nenhum manifesto em aberto para monitoramento.</div>';return;}
    const t=monitorTarget(d),timeline=buildMonitorTimeline(d);const notes=d.manifest.observacoes_originais||'Sem observações registradas.';const completed=d.invoices.filter(i=>i.delivery_status==='entregue');
    const signal=gpsSignalInfo(t.gps),known=!!t.gps,stamp=t.gps?.atualizado_em||'',point=t.gps&&monitorGeoPoint(t.gps.latitude,t.gps.longitude);
    target.innerHTML=`<div class="gd-monitor-detail-head"><h2>${esc(d.manifest.motorista_nome||'Motorista')} · Manifesto ${esc(d.manifest.numero_manifesto)}</h2><span class="gd-risk ${t.risk}">${esc(monitorRiskLabel(t.risk))}</span></div><div class="gd-monitor-facts"><div class="gd-monitor-gps-fact"><b>Sinal GPS</b><span class="gd-gps-status ${signal.color}" data-gd-gps-status data-gd-gps-known="${known}" data-gd-gps-at="${esc(stamp)}"><b data-gd-gps-label>${esc(signal.label)}</b></span><div class="gd-location-last"><b>Última localização recebida:</b><br>${esc(known?monitorTimestampLabel(stamp):'Nenhuma posição válida registrada')}</div><div><b>Tempo sem comunicação:</b> <span data-gd-gps-age>${esc(signal.elapsed)}</span></div><div><b>Última posição válida:</b> ${point?`${esc(point[0])}, ${esc(point[1])}`:'não registrada'}</div></div><div>Próxima parada: ${esc(t.stop?.destinatario||'—')}</div><div>Previsão: ${t.eta!==null?esc(fmt(new Date(t.eta).toISOString())):'indisponível (sem rota validada/ETA)'}</div><div>Velocidade, rumo, tempo parado e percurso histórico: não persistidos.</div><div>Distância restante: indisponível (o sistema só persiste a distância total da rota)</div><div>Agendamento/prazo: ${t.stop?esc(fmt(t.stop.janela_fim||t.stop.prazo_ate)):'—'}</div></div>${t.provisional?'<div class="gd-alert">Rota pendente de validação. Não há ETA exibida.</div>':''}${(legacy.hasPermission?.('gdMonitor.read_messages')||legacy.hasPermission?.('gdMonitor.send_message'))?`<div class="gd-toolbar"><button class="btn orange" data-gd-monitor-message="${esc(d.manifest.id)}">Mensagens (${esc(d.manifest.numero_manifesto)}) <span class="gd-unread-badge" data-gd-unread-count hidden>0</span></button></div>`:'<div class="gd-alert">Consulta somente leitura. Mensagens não liberadas.</div>'}<h3>Observações operacionais</h3><div class="gd-observations">${highlightOperationalNotes(notes)}</div><h3>Timeline (somente eventos registrados)</h3><ol class="gd-monitor-timeline">${timeline.map(([at,label])=>`<li><time>${esc(fmt(at))}</time> ${esc(label)}</li>`).join('')||'<li>Sem eventos registrados.</li>'}</ol><h3>Entregas</h3><p>${completed.length} entregues · ${d.invoices.length-completed.length} pendentes.</p>`;
    target.querySelector('[data-gd-monitor-message]')?.addEventListener('click',()=>manageConversation(d.manifest.id).catch(showError));
    updateMessageBadges();refreshMonitorLiveCounters();
  };
  const loadMonitoring=async()=>{
    const isAdmin=legacy.perfil?.perfil==='admin';
    if(!isAdmin&&!legacy.hasScreenAccess?.('gdMonitor'))return;
    if(state.monitorBusy){state.monitorRefreshQueued=true;return;}
    state.monitorBusy=true;
    if(isAdmin)await loadOperationalSettings().catch(()=>{});
    try{
      let data,allDetails,visible,hasMore=false;
      if(isAdmin){
        data=await loadAllList();state.manifests=data.manifests;state.pending=data.pending_changes;
        visible=data.manifests.filter(m=>['planned','released','in_progress','completed'].includes(m.status));
        allDetails=(await mapLimit(visible.slice(0,250),8,m=>invoke({action:'get',id:m.id}).catch(()=>null))).filter(Boolean);
        const activeDetails=allDetails.filter(d=>['released','in_progress'].includes(d.manifest?.status));
        const ids=[...new Set(activeDetails.flatMap(d=>d.invoices.map(i=>i.entrega_id).filter(Boolean)))];
        const chunks=[];for(let i=0;i<ids.length;i+=400)chunks.push(ids.slice(i,i+400));
        const gpsBatches=await mapLimit(chunks,4,async chunk=>{const {data:batch,error}=await legacy.sb.from('global_rota_monitoramento').select('entrega_id,latitude,longitude,atualizado_em').in('entrega_id',chunk);if(error){console.warn('Monitor GPS:',error.message);return [];}return batch||[];});
        state.monitorGps=gpsBatches.flat();hasMore=data.truncated||visible.length>250;
      }else{
        data=await invoke({action:'monitor-list',limit:250,offset:0});
        state.manifests=data.manifests||[];state.pending=[];visible=state.manifests;
        allDetails=data.details||[];state.monitorGps=data.positions||[];hasMore=data.has_more===true;
      }
      state.listTruncated=hasMore;
      state.monitorData=allDetails.filter(d=>isMonitorOperationalManifest(d.manifest));
      state.monitorRefreshedAt=new Date().toISOString();renderMonitorCentralUpdate();
      const allInvoices=allDetails.flatMap(d=>d.invoices.map(i=>({d,i})));const done=allInvoices.filter(x=>x.i.delivery_status==='entregue');const pending=allInvoices.length-done.length;const late=Number(state.operationalSettings?.delay_tolerance_minutes||0)*60000;let otd=0,otdEval=0,forecast=0,forecastEval=0,lateCount=0;const now=Date.now();
      for(const {d,i} of allInvoices){const stop=d.stops.find(s=>String(s.id)===String(i.parada_id));const bound=[stop?.janela_fim,stop?.prazo_ate].filter(Boolean).map(Date.parse).filter(Number.isFinite).sort((a,b)=>a-b)[0];if(bound&&i.delivery_status==='entregue'&&i.delivery_completed_at){otdEval++;if(Date.parse(i.delivery_completed_at)<=bound+late)otd++;}const t=monitorTarget(d);if(bound&&i.delivery_status!=='entregue'&&!t.provisional){const route=(d.routes||[]).find(r=>r.status==='active');const eta=(route?.chegadas||[]).find(a=>String(a.stop_id)===String(stop?.id))?.arrival_at;if(eta){forecastEval++;if(Date.parse(eta)<=bound+late&&Date.parse(eta)>=now)forecast++;else lateCount++;}}}
      const active=visible.filter(m=>['released','in_progress'].includes(m.status));const staleCount=active.filter(m=>{const d=state.monitorData.find(x=>String(x.manifest.id)===String(m.id));return d&&monitorTarget(d).signal.color==='red';}).length;const program=visible.filter(m=>m.status==='planned').length;const completed=visible.filter(m=>m.status==='completed').length;
      const stats=document.getElementById('gdMonitorStats');if(stats)stats.innerHTML=`<div><span>Programados</span><b>${program}</b></div><div><span>Em viagem</span><b>${active.filter(m=>m.status==='in_progress').length}</b></div><div><span>Concluídos</span><b>${completed}</b></div><div><span>NFs entregues / pendentes</span><b>${done.length} / ${pending}</b></div><div><span>Risco/atraso previsto</span><b>${lateCount}</b></div><div><span>GPS sem comunicação (&gt;60 s)</span><b>${staleCount}</b></div><div><span>OTD realizado*</span><b>${otd}/${otdEval}</b></div><div><span>Previsão de compromisso*</span><b>${forecast}/${forecastEval}</b></div>`;
      const select=document.getElementById('gdFilterDriver');if(select){const current=select.value;const drivers=[...new Map(state.monitorData.map(d=>[d.manifest.motorista_id,d.manifest.motorista_nome]).filter(x=>x[0])).entries()];select.innerHTML='<option value="">Todos os motoristas</option>'+drivers.map(([id,name])=>`<option value="${esc(id)}">${esc(name||id)}</option>`).join('');select.value=current;}
      document.querySelectorAll('.gd-monitor-warning').forEach(x=>x.remove());if(hasMore)document.getElementById('gdMonitorList')?.insertAdjacentHTML('beforebegin',`<div class="gd-monitor-warning gd-alert">${isAdmin&&data.truncated?'Há mais de 5.000 registros; os resumos administrativos estão limitados. ':''}A Torre está exibindo até 250 manifestos recentes nesta atualização.</div>`);
      if(!state.monitorSelected||!state.monitorData.some(d=>String(d.manifest.id)===String(state.monitorSelected)))state.monitorSelected=state.monitorData.find(d=>['released','in_progress'].includes(d.manifest.status))?.manifest.id||state.monitorData[0]?.manifest.id||null;
      applyMonitorFilters();renderMonitorCentralUpdate();
    }finally{state.monitorBusy=false;if(state.monitorRefreshQueued){state.monitorRefreshQueued=false;setTimeout(()=>loadMonitoring().catch(showError),250);}}
  };
  const refreshSelectedMonitorGps=async()=>{
    const page=document.getElementById('gdMonitor');const isAdmin=legacy.perfil?.perfil==='admin';
    if((!isAdmin&&!legacy.hasScreenAccess?.('gdMonitor'))||state.monitorBusy||document.visibilityState!=='visible'||!page||page.classList.contains('hidden'))return;
    const detail=state.monitorData.find((item)=>String(item.manifest.id)===String(state.monitorSelected));if(!detail||!['released','in_progress'].includes(detail.manifest?.status))return;
    const ids=[...new Set((detail.invoices||[]).map((invoice)=>invoice.entrega_id).filter(Boolean).map(String))];if(!ids.length)return;
    const previous=getMonitorGps(detail);
    const result=await invoke({action:'monitor-gps',id:detail.manifest.id});
    const positions=Array.isArray(result.positions)?result.positions.filter(row=>monitorGeoPoint(row?.latitude,row?.longitude)!==null):[];
    const refreshedIds=new Set(positions.map(row=>String(row.entrega_id)));
    state.monitorGps=[...(state.monitorGps||[]).filter(row=>!refreshedIds.has(String(row.entrega_id))),...positions];
    const current=getMonitorGps(detail),changed=!!current&&(!previous||String(current.atualizado_em)!==String(previous.atualizado_em)||current.latitude!==previous.latitude||current.longitude!==previous.longitude);
    state.monitorRefreshedAt=new Date().toISOString();renderMonitorCentralUpdate();
    if(changed)applyMonitorFilters();else refreshMonitorLiveCounters();
  };
  const startMonitorUpdates=()=>{
    if(state.monitorTimer)clearInterval(state.monitorTimer);state.monitorTimer=setInterval(()=>{if(document.visibilityState==='visible'&&document.getElementById('gdMonitor')&&!document.getElementById('gdMonitor').classList.contains('hidden'))loadMonitoring().catch(showError);},45000);
    if(state.monitorGpsTimer)clearInterval(state.monitorGpsTimer);state.monitorGpsTimer=setInterval(()=>refreshSelectedMonitorGps().catch((error)=>console.warn('Atualização GPS da Torre:',error?.message||error)),5000);
    if(state.monitorClockTimer)clearInterval(state.monitorClockTimer);state.monitorClockTimer=setInterval(refreshMonitorLiveCounters,1000);
    if(legacy.perfil?.perfil==='admin'&&legacy.sb?.channel&&!state.monitorChannel)state.monitorChannel=legacy.sb.channel('gd-control-tower-deliveries').on('postgres_changes',{event:'*',schema:'public',table:'global_entregas'},()=>{if(document.visibilityState==='visible')loadMonitoring().catch(showError);}).subscribe();
    document.getElementById('gdMonitorRefresh')?.addEventListener('click',()=>loadMonitoring().catch(showError));
    ['gdFilterSearch','gdFilterDriver','gdFilterDateFrom','gdFilterDateTo','gdFilterStatus','gdFilterRisk'].forEach(id=>document.getElementById(id)?.addEventListener('input',applyMonitorFilters));
  };

  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',startMonitorUpdates,{once:true});else startMonitorUpdates();

  // Expose only the safe UI hooks needed by the legacy app.
  window.GlobalDriverManifestos={renderDriverHome:()=>refreshDriver(),refresh:()=>legacy.perfil?.perfil==='admin'?loadAdminData():refreshDriver(),onShow:openPageHandler,onProfileLoaded:addNavigation,isCurrentManifestDelivery:(deliveryId)=>{const saved=readActiveTrip();const detail=saved&&detailForManifest(saved.manifest_id);return Boolean(saved&&String(saved.current_delivery_id)===String(deliveryId)&&detail?.invoices?.some((invoice)=>String(invoice.entrega_id)===String(deliveryId)&&invoice.delivery_status!=='entregue'&&!invoice.attempt_failed));},onDeliverySaved:async(deliveryId)=>{const saved=readActiveTrip();if(!saved||String(saved.current_delivery_id)!==String(deliveryId))return false;return handleTripOutcome(saved.manifest_id,deliveryId);},onDeliveryAttemptFailed:async(deliveryId)=>{const saved=readActiveTrip();if(!saved||String(saved.current_delivery_id)!==String(deliveryId)||!detailForManifest(saved.manifest_id))return false;await recordTripFailure(saved.manifest_id,deliveryId);return true;}};
})();
