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
    driverManifests: [], driverBusy: false, map: null, mapLayer: null, monitorMap: null, monitorLayer: null,
    operationalSettings: null, settingsLoaded: false, settingsLoading: null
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
  const invoke = async (body) => {
    const { data, error } = await legacy.sb.functions.invoke('global-manifestos', { body });
    if (error) {
      let detail = '';
      try { detail = (await error.context?.json?.())?.error || ''; } catch (_) {}
      throw new Error(detail || data?.error || error.message || 'Falha de comunicação com o serviço de manifestos.');
    }
    if (data?.error) throw new Error(data.error);
    return data;
  };
  const addStyles = () => {
    if (!document.querySelector('link[data-global-driver-manifest-css]')) {
      const link = document.createElement('link'); link.rel = 'stylesheet'; link.href = 'global-driver-manifests.css'; link.dataset.globalDriverManifestCss = '1'; document.head.append(link);
    }
  };
  const addPage = () => {
    const main = document.querySelector('#app main');
    if (!main || document.getElementById('manifestos')) return;
    main.insertAdjacentHTML('beforeend', `
      <section id="manifestos" class="page hidden">
        <h1>Manifestos e rotas</h1>
        <div class="sub">Importe o documento, confira os dados e só então libere as entregas.</div>
        <div id="gdSummary" class="gd-stat"></div>
        <div id="gdPageMessage" class="gd-statusline" role="status"></div>
        <div class="gd-toolbar gd-primary-tools"><button id="gdNew" class="btn orange">Importar PDF (DANFE)</button><button id="gdRefresh" class="btn ghost">Atualizar</button><a class="btn ghost" href="#config" data-gd-open-config>Configurações operacionais</a></div>
        <details class="gd-secondary"><summary>Manifestos existentes e revisão administrativa</summary><div class="gd-secondary-grid"><div class="panel"><h2>Manifestos</h2><div id="gdManifestList" class="gd-list"><div class="gd-empty">Carregando…</div></div></div><div class="panel"><h2>Revisão administrativa</h2><div id="gdPendingList" class="gd-list"><div class="gd-empty">Nenhum alerta carregado.</div></div></div></div></details>
        <div id="gdEditor" class="panel"><div class="gd-empty">Importe um manifesto em PDF ou abra um existente.</div></div>
      </section>
      <div id="gdReorderModal" class="gd-modal" hidden role="dialog" aria-modal="true" aria-labelledby="gdReorderTitle"><div class="gd-modalbox"><div class="gd-toolbar"><h2 id="gdReorderTitle">Solicitar alteração de sequência</h2><button id="gdCloseReorder" class="gd-smallbtn">Fechar</button></div><div id="gdReorderContent"></div></div></div>
      <section id="gdMonitor" class="page hidden"><h1>Monitoramento de manifestos</h1><div class="sub">Estados, sequência atual, alterações e última posição conhecida.</div><div id="gdMonitorStats" class="gd-stat"></div><div class="panel"><div id="gdMonitorList" class="gd-list"></div><div id="gdMonitorMap" class="gd-map"></div></div></section>`);
  };
  const addNavigation = () => {
    const aside = document.querySelector('#app aside');
    if (aside && !document.getElementById('gdNavManifests')) {
      const button = document.createElement('button'); button.id='gdNavManifests'; button.className='navbtn adm'; button.textContent='▣ Manifestos'; button.addEventListener('click', () => openPage('manifestos', button));
      const monitor = document.querySelector('#app aside .navbtn[onclick*="monitoramento"]');
      aside.insertBefore(button, monitor || null);
      if (!document.getElementById('gdNavMonitor')) {
        const mb = document.createElement('button'); mb.id='gdNavMonitor'; mb.className='navbtn adm'; mb.textContent='◉ Monitoramento de manifestos'; mb.addEventListener('click', () => openPage('gdMonitor', mb));
        aside.insertBefore(mb, monitor || null);
      }
    }
    const mobile = document.querySelector('#app .mobile-nav');
    if (mobile && !document.getElementById('gdMobileManifests')) {
      mobile.classList.add('gd-admin-nav');
      const button = document.createElement('button'); button.id='gdMobileManifests'; button.className='adm'; button.innerHTML='<b>▣</b>Manifestos'; button.addEventListener('click', () => openPage('manifestos', button)); mobile.append(button);
    }
  };
  const openPage = (id, button) => {
    legacy.show(id, button);
    document.querySelector('#app main')?.classList.toggle('gd-fullwidth',id==='manifestos');
      if (id === 'manifestos') { loadOperationalSettings().then(loadAdminData).catch(showError); }
      if (id === 'config' && legacy.perfil?.perfil === 'admin') loadOperationalSettings().catch(showError);
    if (id === 'gdMonitor') loadMonitoring().catch(showError);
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
  const newForm = () => ({ id:uuid(), status:'draft', manifest_number:'', issue_date:'', driver_id:'', driver_name:'', vehicle_plate:'', vehicle_type:'', freight_number:'', origin_address:state.operationalSettings?.default_origin_address || DEFAULT_ORIGIN_ADDRESS, departure_at:'', max_shift_minutes:settingValue('max_shift_minutes'), max_continuous_drive_minutes:settingValue('max_continuous_drive_minutes'), break_minutes:settingValue('break_minutes'), safety_buffer_minutes:settingValue('safety_buffer_minutes'), duty_confirmed:false, vehicle_confirmed:false, checklist_confirmed:false, review_confirmed:false, total_volumes:'', real_weight_kg:'', taxed_weight_kg:'', total_invoice_value:'', original_observations:'', parsed_header:{} });
  const OPERATIONAL_COLUMNS = 'id,default_origin_address,max_shift_minutes,max_continuous_drive_minutes,break_minutes,average_service_minutes,safety_buffer_minutes,updated_at';
  const loadOperationalSettings = async () => {
    if (legacy.perfil?.perfil !== 'admin') return null;
    if (state.settingsLoaded) { renderOperationalConfig(); return state.operationalSettings; }
    if (state.settingsLoading) return state.settingsLoading;
    state.settingsLoading = (async () => {
      const { data, error } = await legacy.sb.from('global_driver_operational_settings').select(OPERATIONAL_COLUMNS).eq('id','global').maybeSingle();
      if (error || !data) {
        state.operationalSettings = { id:'global', default_origin_address:DEFAULT_ORIGIN_ADDRESS, max_shift_minutes:null, max_continuous_drive_minutes:null, break_minutes:null, average_service_minutes:null, safety_buffer_minutes:null };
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
    if (!page || legacy.perfil?.perfil !== 'admin') return;
    let root = document.getElementById('gdOperationalConfig');
    if (!root) { root = document.createElement('div'); root.id='gdOperationalConfig'; page.append(root); }
    const s = state.operationalSettings || {};
    root.innerHTML = `<div class="panel gd-settings"><h2>Parâmetros operacionais de roteirização</h2><p class="gd-muted">Valores definidos pelo administrador. Campos numéricos sem cadastro permanecem vazios; não são presumidos.</p><div class="gd-formgrid"><label class="wide">Endereço padrão de origem<input data-gd-setting="default_origin_address" value="${esc(s.default_origin_address || DEFAULT_ORIGIN_ADDRESS)}"></label><label>Jornada máxima (min)<input type="number" min="1" data-gd-setting="max_shift_minutes" value="${esc(s.max_shift_minutes ?? '')}"></label><label>Direção contínua máxima (min)<input type="number" min="0" data-gd-setting="max_continuous_drive_minutes" value="${esc(s.max_continuous_drive_minutes ?? '')}"></label><label>Pausa/descanso (min)<input type="number" min="0" data-gd-setting="break_minutes" value="${esc(s.break_minutes ?? '')}"></label><label>Atendimento médio por entrega (min)<input type="number" min="0" data-gd-setting="average_service_minutes" value="${esc(s.average_service_minutes ?? '')}"></label><label>Margem de segurança (min)<input type="number" min="0" data-gd-setting="safety_buffer_minutes" value="${esc(s.safety_buffer_minutes ?? '')}"></label></div><div class="gd-toolbar"><button type="button" id="gdSaveSettings" class="btn orange">Salvar configurações</button><span class="gd-muted">Novos manifestos usam estes padrões; endereço, jornada, direção contínua, pausas, atendimento e margem podem ser ajustados por viagem.</span></div><div id="gdSettingsMessage" class="gd-statusline" role="status"></div></div>`;
    root.querySelector('#gdSaveSettings').addEventListener('click', async () => {
      const status = root.querySelector('#gdSettingsMessage');
      const values = Object.fromEntries([...root.querySelectorAll('[data-gd-setting]')].map((el) => [el.dataset.gdSetting, el.value.trim()]));
      const required = ['max_shift_minutes','max_continuous_drive_minutes','break_minutes','average_service_minutes','safety_buffer_minutes'];
      for (const key of required) if (values[key] !== '' && (!Number.isInteger(Number(values[key])) || Number(values[key]) < (key === 'max_shift_minutes' ? 1 : 0) || Number(values[key]) > 1440)) { status.textContent='Informe minutos inteiros entre 0 e 1440; a jornada deve ser maior que zero.'; status.className='gd-statusline gd-alert danger'; return; }
      if (!values.default_origin_address) { status.textContent='Informe o endereço padrão de origem.'; status.className='gd-statusline gd-alert danger'; return; }
      const row = { id:'global', default_origin_address:values.default_origin_address, max_shift_minutes:values.max_shift_minutes === '' ? null : Number(values.max_shift_minutes), max_continuous_drive_minutes:values.max_continuous_drive_minutes === '' ? null : Number(values.max_continuous_drive_minutes), break_minutes:values.break_minutes === '' ? null : Number(values.break_minutes), average_service_minutes:values.average_service_minutes === '' ? null : Number(values.average_service_minutes), safety_buffer_minutes:values.safety_buffer_minutes === '' ? null : Number(values.safety_buffer_minutes), updated_at:new Date().toISOString() };
      status.textContent='Salvando…'; status.className='gd-statusline';
      try {
        const { error } = await legacy.sb.from('global_driver_operational_settings').upsert(row,{ onConflict:'id' });
        if (error) throw error;
        state.operationalSettings=row; state.settingsLoaded=true; status.textContent='Configurações salvas. Serão aplicadas aos próximos manifestos.'; status.className='gd-statusline gd-alert good';
      } catch (error) { status.textContent=error.message || 'Não foi possível salvar as configurações.'; status.className='gd-statusline gd-alert danger'; }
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
    const extracted = core.extractManifestHeader(lines);
    state.file = file; state.fileHash = sha; state.fileUrl = URL.createObjectURL(file);
    state.form = newForm(); state.form.parsed_header = extracted;
    state.form.manifest_number = extracted.manifest_number || '';
    state.form.issue_date = extracted.issue_date || '';
    state.form.driver_name = extracted.driver_name || '';
    state.form.vehicle_plate = extracted.vehicle_plate || '';
    state.form.vehicle_type = extracted.vehicle_type || '';
    state.form.freight_number = extracted.freight_number || '';
    state.form.total_volumes = extracted.totals?.volumes ?? '';
    state.form.real_weight_kg = extracted.totals?.real_weight_kg ?? '';
    state.form.taxed_weight_kg = extracted.totals?.taxed_weight_kg ?? '';
    state.form.total_invoice_value = extracted.totals?.invoice_value ?? '';
    state.form.original_observations = extracted.original_observations || '';
    state.invoices = (extracted.invoices.length ? extracted.invoices : [{ invoice_number:'', recipient:'', address:'', city:'', state:'', volumes:'', real_weight_kg:'', taxed_weight_kg:'', invoice_value:'', order_number:'', order_number_source:'unknown', service_minutes:'', confirmed:false }]).map((x) => ({ ...x, id:uuid(), stop_id:uuid(), order_number_source:x.order_number_source || 'unknown', service_minutes:settingValue('average_service_minutes'), confirmed:false }));
    state.rules = core.parseOperationalNotes(state.form.original_observations).rules.map((r) => ({ ...r }));
    state.rules.forEach((r) => { if (!r.association_status) r.association_status = 'needs_review'; });
    state.active = state.form.id; state.route = null; state.routeId = null;
    await renderEditor();
    if (!extracted.original_observations) showMessage('A leitura não encontrou um rótulo claro de observações. Confira no PDF e transcreva sem completar trechos ausentes.', 'gd-alert');
    else showMessage('Extração inicial concluída. Os campos identificados automaticamente são candidatos; confirme destinatário, endereço, volumes, pesos e totais diretamente no documento.', 'gd-alert');
  };
  const invoiceOptions = (selected = '') => '<option value="">Selecione a NF após conferir</option>' + state.invoices.map((n, i) => `<option value="${i}" ${String(i)===String(selected)?'selected':''}>NF ${esc(n.invoice_number || `sem número (${i+1})`)} — ${esc(n.recipient || 'destinatário a confirmar')}</option>`).join('');
  const ruleLabel = (kind) => ({ appointment:'Agendamento', deadline:'Prazo limite', safety_equipment:'Equipamentos de segurança', vehicle_context_review:'Contexto do veículo', unresolved:'Pendente de confirmação' }[kind] || kind || 'Restrição');
  const associationLabel = (status) => status==='not_applicable' ? 'Confirmado · não aplicável' : ['confirmed','matched_from_document'].includes(status) ? 'Confirmado' : 'Pendente de confirmação';
  const ruleGroups = () => {
    const groups=[];
    state.rules.forEach((rule,index)=>{
      const ref=rule.kind==='appointment'?rule.order_number:rule.kind==='deadline'?rule.excluded_order_number:null;
      const key=ref?`pedido:${String(ref).toLocaleLowerCase()}`:`regra:${index}`;
      let group=groups.find((item)=>item.key===key);
      if(!group){group={key,reference:ref||'',indices:[],target_index:Number.isInteger(rule.target_index)?rule.target_index:null};groups.push(group);}
      group.indices.push(index);
      if(group.target_index===null&&Number.isInteger(rule.target_index))group.target_index=rule.target_index;
    });
    return groups;
  };
  const renderRuleGroup = (group, groupIndex) => {
    const related=group.indices.map((i)=>state.rules[i]);
    const needsInvoice=related.some((rule)=>['appointment','deadline'].includes(rule.kind));
    const selector=needsInvoice?`<label class="gd-rule-target">${group.reference?`NF do pedido ${esc(group.reference)} (selecione somente após comprovar no documento)`:'NF deste compromisso (seleção manual após conferência)'}<select data-gd-rule-group="${groupIndex}">${invoiceOptions(group.target_index??'')}</select></label>`:'';
    return `<section class="gd-rule-group">${selector}${group.indices.map((index)=>{
      const rule=state.rules[index],assoc=rule.association_status||'needs_review',hasTime=['appointment','deadline'].includes(rule.kind);
      const contextReview=rule.kind==='vehicle_context_review'?`<label>Interpretação manual após conferência do PDF<select data-gd-context-review="${index}"><option value="">Pendente de confirmação</option><option value="ppe_only" ${rule.manual_resolution==='ppe_only'?'selected':''}>Confirmo que esta menção não exige tipo de veículo; o requisito de EPI permanece</option></select></label>`:'';
      return `<div class="gd-rule-line"><div class="gd-rule-heading"><b>${esc(ruleLabel(rule.kind))}</b><span class="gd-tag ${['unresolved','needs_review'].includes(assoc)?'warn':'ok'}">${esc(associationLabel(assoc))}</span></div>${hasTime?`<div class="gd-rule-datetime"><label>Data<input type="date" data-gd-rule-date="${index}" value="${esc(rule.date||(rule.at_local||'').slice(0,10))}"></label><label>Hora<input type="time" data-gd-rule-time="${index}" value="${esc(rule.time||(rule.at_local||'').slice(11,16))}"></label></div>`:''}${contextReview}<details class="gd-rule-source"><summary>Observações originais</summary><div class="gd-observations">${esc(rule.original_text||state.form?.original_observations||'—')}</div></details></div>`;
    }).join('')}</section>`;
  };
  const renderEditor = async () => {
    const target=document.getElementById('gdEditor');
    if(!target||!state.form)return;
    if(legacy.perfil?.perfil==='admin'&&(!legacy.motoristas||!legacy.motoristas.length))await legacy.carregarUsuarios();
    const selectedDriver=(legacy.motoristas||[]).find((item)=>item.user_id===state.form.driver_id);
    if(selectedDriver)state.form.driver_name=selectedDriver.nome||selectedDriver.email||selectedDriver.user_id;
    const drivers=(legacy.motoristas||[]).map((d)=>`<option value="${esc(d.user_id)}" ${d.user_id===state.form.driver_id?'selected':''}>${esc(d.nome||d.email||d.user_id)}</option>`).join('');
    const pdfPreview=state.fileUrl||state.form.pdf_signed_url;
    const settingsComplete=['max_shift_minutes','max_continuous_drive_minutes','break_minutes','safety_buffer_minutes'].every((key)=>state.form[key]!==null&&state.form[key]!==undefined&&state.form[key]!=='')&&state.invoices.every((invoice)=>invoice.service_minutes!==null&&invoice.service_minutes!==undefined&&invoice.service_minutes!=='');
    target.innerHTML=`<div class="gd-toolbar gd-editor-title"><h2>${state.file?'Conferir importação':state.active?'Manifesto '+esc(state.form.manifest_number||''):'Novo manifesto'}</h2><button id="gdCloseEditor" class="gd-smallbtn">Fechar</button></div>
      ${!settingsComplete?'<div class="gd-alert">Informe os limites da viagem e o tempo de atendimento por entrega. Use os valores desta viagem ou preencha Configurações operacionais. <a href="#config" data-gd-open-config>Configurações</a></div>':''}
      ${!String(state.form.origin_address||'').trim()?'<div class="gd-alert">Este manifesto não tem origem registrada. Confirme o ponto real de saída antes de salvar ou calcular; o endereço padrão não será aplicado automaticamente.</div>':''}
      ${state.form.parsed_header?.warnings?.length?`<div class="gd-alert">${state.form.parsed_header.warnings.map(esc).join('<br>')}</div>`:''}
      ${pdfPreview?`<details class="gd-document"><summary><span class="btn ghost">Visualizar documento</span></summary><iframe class="gd-pdf" title="Prévia do manifesto PDF" src="${esc(pdfPreview)}"></iframe></details>`:'<div class="gd-muted">PDF original indisponível para comparação neste manifesto.</div>'}
      <section class="gd-card"><h3>Saída e motorista</h3><div class="gd-formgrid gd-trip-grid">
       <label>Manifesto *<input data-gd-field="manifest_number" value="${esc(state.form.manifest_number)}"></label>
       <label>Motorista *<select data-gd-field="driver_id"><option value="">Selecione</option>${drivers}</select></label>
       <label>Partida local *<input data-gd-field="departure_at" type="datetime-local" value="${esc(state.form.departure_at)}"></label>
       <label>Endereço de origem *<input data-gd-field="origin_address" value="${esc(state.form.origin_address)}" placeholder="${esc(DEFAULT_ORIGIN_ADDRESS)}"></label>
      </div><details class="gd-trip-details"><summary>Mais dados da viagem e limites (ajustáveis nesta viagem)</summary><div class="gd-formgrid">
       <label>Data de emissão<input data-gd-field="issue_date" type="date" value="${esc(state.form.issue_date)}"></label><label>Placa<input data-gd-field="vehicle_plate" value="${esc(state.form.vehicle_plate)}"></label><label>Tipo de veículo<input data-gd-field="vehicle_type" value="${esc(state.form.vehicle_type)}"></label><label>Referência de frete<input data-gd-field="freight_number" value="${esc(state.form.freight_number)}"></label>
       <label>Jornada máxima (min) *<input data-gd-field="max_shift_minutes" type="number" min="1" value="${esc(state.form.max_shift_minutes)}"></label><label>Direção contínua máxima (min) *<input data-gd-field="max_continuous_drive_minutes" type="number" min="0" value="${esc(state.form.max_continuous_drive_minutes)}"></label><label>Pausa/descanso (min) *<input data-gd-field="break_minutes" type="number" min="0" value="${esc(state.form.break_minutes)}"></label>
       <label>Volumes totais<input data-gd-field="total_volumes" type="number" min="0" value="${esc(state.form.total_volumes)}"></label><label>Peso real total (kg)<input data-gd-field="real_weight_kg" type="number" min="0" step="0.001" value="${esc(state.form.real_weight_kg)}"></label><label>Peso taxado total (kg)<input data-gd-field="taxed_weight_kg" type="number" min="0" step="0.001" value="${esc(state.form.taxed_weight_kg)}"></label><label>Valor total das NFs (R$)<input data-gd-field="total_invoice_value" type="number" min="0" step="0.01" value="${esc(state.form.total_invoice_value)}"></label>
       <label>Margem de segurança desta viagem (min)<input data-gd-field="safety_buffer_minutes" type="number" min="0" value="${esc(state.form.safety_buffer_minutes??settingValue('safety_buffer_minutes'))}"></label>
      </div></details><details class="gd-trip-details"><summary>Observações operacionais originais</summary><label>Texto lido/transcrito do PDF<textarea rows="4" data-gd-field="original_observations">${esc(state.form.original_observations)}</textarea></label><button id="gdInterpret" class="btn ghost" type="button">Reinterpretar observações</button><p class="gd-muted">O conteúdo original fica preservado; pedido e NF não são associados automaticamente sem prova documental.</p></details></section>
      <section class="gd-card"><div class="gd-toolbar"><div><h3>Entregas</h3><p class="gd-muted">Confira ou edite NF, destinatário, endereço, cidade/UF e volumes.</p></div><button id="gdAddInvoice" class="btn ghost">Adicionar entrega</button></div><div class="gd-tablewrap"><table class="gd-invoice-table"><thead><tr><th>NF</th><th>Destinatário</th><th>Endereço</th><th>Cidade/UF</th><th>Vol.</th><th>Outros dados</th></tr></thead><tbody id="gdInvoices">${state.invoices.map(renderInvoice).join('')}</tbody></table></div></section>
      <section class="gd-card"><h3>Restrições da viagem</h3><p class="gd-muted">Selecione a NF somente após comprovar a associação no documento. Regras do mesmo pedido compartilham uma seleção; pedidos distintos permanecem independentes.</p><div id="gdRules">${ruleGroups().map(renderRuleGroup).join('')||'<div class="gd-empty">Nenhuma restrição identificada. Confira as observações originais.</div>'}</div>${state.rules.filter((r)=>r.kind==='safety_equipment').map((r)=>`<div class="gd-alert">Equipamentos a verificar com motorista/ajudante: ${esc((r.items||[]).join(', '))}.</div>`).join('')}</section>
      <section class="gd-review"><div><b>Conferência administrativa</b><p class="gd-muted">Uma única ação valida os dados, as associações e as restrições antes de marcar os indicadores obrigatórios.</p></div><button id="gdConfirmReview" class="btn ghost">Conferir dados e restrições</button></section>
      <div class="gd-actions"><button id="gdSaveDraft" class="btn ghost">Salvar rascunho</button><button id="gdCalculate" class="btn darkbtn">Calcular rota</button>${state.form.id&&state.routeId?'<button id="gdRelease" class="btn orange">Liberar para motorista</button>':''}</div>
      <div id="gdEditorMessage" class="gd-statusline" role="status"></div><div id="gdRouteResult"></div>`;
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
    target.querySelector('#gdCloseEditor').addEventListener('click',()=>{state.form=null;state.file=null;if(state.fileUrl)URL.revokeObjectURL(state.fileUrl);state.fileUrl='';target.innerHTML='<div class="gd-empty">Importe um manifesto em PDF ou abra um existente.</div>';});
    target.querySelectorAll('[data-gd-open-config]').forEach((a)=>a.addEventListener('click',(event)=>{event.preventDefault();openPage('config');}));
    target.querySelectorAll('[data-gd-field]').forEach((el)=>{const update=()=>{state.form[el.dataset.gdField]=el.value;if(el.dataset.gdField==='driver_id'){const driver=(legacy.motoristas||[]).find((item)=>item.user_id===el.value);state.form.driver_name=driver?.nome||driver?.email||null;}};el.addEventListener('input',update);el.addEventListener('change',update);});
    target.querySelectorAll('[data-gd-invoice-field]').forEach((el)=>{const update=()=>{const invoice=state.invoices[Number(el.dataset.gdInvoice)];if(invoice)invoice[el.dataset.gdInvoiceField]=el.value;};el.addEventListener('input',update);el.addEventListener('change',update);});
    target.querySelectorAll('[data-gd-invoice-stop]').forEach((el)=>el.addEventListener('change',()=>{const invoice=state.invoices[Number(el.dataset.gdInvoiceStop)];if(!invoice)return;invoice.stop_id=el.value==='__new__'?uuid():el.value;renderEditor();}));
    target.querySelectorAll('[data-gd-rule-group]').forEach((el)=>el.addEventListener('change',()=>{const group=ruleGroups()[Number(el.dataset.gdRuleGroup)];if(!group)return;const selected=el.value===''?null:Number(el.value);group.indices.forEach((i)=>{const rule=state.rules[i];if(['appointment','deadline'].includes(rule.kind)){rule.target_index=selected;rule.association_status=selected===null?'unresolved':'confirmed';}});renderEditor();}));
    target.querySelectorAll('[data-gd-rule-date]').forEach((el)=>el.addEventListener('input',()=>{const rule=state.rules[Number(el.dataset.gdRuleDate)];if(rule){rule.date=el.value;if(rule.kind==='appointment')rule.at_local=`${el.value}T${rule.time||(rule.at_local||'').slice(11,16)}`;}}));
    target.querySelectorAll('[data-gd-rule-time]').forEach((el)=>el.addEventListener('input',()=>{const rule=state.rules[Number(el.dataset.gdRuleTime)];if(rule){rule.time=el.value;if(rule.kind==='appointment')rule.at_local=`${rule.date||(rule.at_local||'').slice(0,10)}T${el.value}`;}}));
    target.querySelectorAll('[data-gd-context-review]').forEach((el)=>el.addEventListener('change',()=>{const rule=state.rules[Number(el.dataset.gdContextReview)];if(rule){rule.manual_resolution=el.value;rule.association_status=el.value==='ppe_only'?'not_applicable':'needs_review';renderEditor();}}));
    target.querySelector('#gdAddInvoice').addEventListener('click',()=>{state.invoices.push({id:uuid(),stop_id:uuid(),invoice_number:'',series:'',recipient:'',address:'',city:'',state:'',volumes:'',real_weight_kg:'',taxed_weight_kg:'',invoice_value:'',order_number:'',order_number_source:'unknown',service_minutes:settingValue('average_service_minutes'),confirmed:false});renderEditor();});
    target.querySelectorAll('[data-gd-remove-invoice]').forEach((el)=>el.addEventListener('click',()=>{if(state.invoices.length<=1){showEditorMessage('O manifesto precisa conter ao menos uma NF.','error');return;}const removed=Number(el.dataset.gdRemoveInvoice);state.invoices.splice(removed,1);state.rules.forEach((r)=>{if(r.target_index===removed){r.target_index=null;r.association_status='unresolved';}else if(Number.isInteger(r.target_index)&&r.target_index>removed)r.target_index--});renderEditor();}));
    target.querySelector('#gdInterpret').addEventListener('click',()=>{const obs=target.querySelector('[data-gd-field="original_observations"]').value;state.form.original_observations=obs;state.rules=core.parseOperationalNotes(obs).rules.map((r)=>({...r,association_status:r.association_status||'needs_review'}));renderEditor();});
    target.querySelector('#gdConfirmReview').addEventListener('click',confirmReview);
    target.querySelector('#gdSaveDraft').addEventListener('click',()=>saveDraft(false));
    target.querySelector('#gdCalculate').addEventListener('click',()=>saveDraft(true));
    const release=target.querySelector('#gdRelease');if(release)release.addEventListener('click',releaseManifest);
    if(state.route)renderRoute(state.route,state.routeId);
  };
  const renderInvoice = (invoice,index) => `<tr data-gd-invoice="${index}"><td><input aria-label="Número da NF" data-gd-invoice="${index}" data-gd-invoice-field="invoice_number" value="${esc(invoice.invoice_number||'')}" placeholder="NF *"></td><td><input aria-label="Destinatário" data-gd-invoice="${index}" data-gd-invoice-field="recipient" value="${esc(invoice.recipient||'')}" placeholder="Destinatário *"></td><td><input aria-label="Endereço completo" data-gd-invoice="${index}" data-gd-invoice-field="address" value="${esc(invoice.address||'')}" placeholder="Endereço *"></td><td><div class="gd-cityuf"><input aria-label="Cidade" data-gd-invoice="${index}" data-gd-invoice-field="city" value="${esc(invoice.city||'')}" placeholder="Cidade *"><input aria-label="UF" maxlength="2" data-gd-invoice="${index}" data-gd-invoice-field="state" value="${esc(invoice.state||'')}" placeholder="UF *"></div></td><td><input aria-label="Volumes" type="number" min="0" data-gd-invoice="${index}" data-gd-invoice-field="volumes" value="${esc(invoice.volumes??'')}" placeholder="—"></td><td><details data-gd-invoice-extra><summary>Peso, valores e pedido</summary><div class="gd-invoice-extra-fields"><label>Frete lido no PDF<input readonly value="${esc(invoice.freight_number||'')}"></label><label>Série<input data-gd-invoice="${index}" data-gd-invoice-field="series" value="${esc(invoice.series||'')}"></label><label>Peso real (kg)<input type="number" min="0" step="0.001" data-gd-invoice="${index}" data-gd-invoice-field="real_weight_kg" value="${esc(invoice.real_weight_kg??'')}"></label><label>Peso taxado (kg)<input type="number" min="0" step="0.001" data-gd-invoice="${index}" data-gd-invoice-field="taxed_weight_kg" value="${esc(invoice.taxed_weight_kg??'')}"></label><label>Valor fiscal da NF (R$)<input type="number" min="0" step="0.01" data-gd-invoice="${index}" data-gd-invoice-field="invoice_value" value="${esc(invoice.invoice_value??'')}"></label><label>Referência de pedido (somente documentada)<input data-gd-invoice="${index}" data-gd-invoice-field="order_number" value="${esc(invoice.order_number||'')}"></label><label>Fonte da referência<select data-gd-invoice="${index}" data-gd-invoice-field="order_number_source"><option value="unknown" ${invoice.order_number_source==='unknown'?'selected':''}>Desconhecida</option><option value="document_explicit" ${invoice.order_number_source==='document_explicit'?'selected':''}>Explícita no PDF</option><option value="admin_confirmed" ${invoice.order_number_source==='admin_confirmed'?'selected':''}>Confirmada pelo administrador</option></select></label><label>Atendimento desta entrega (min) *<input type="number" min="0" data-gd-invoice="${index}" data-gd-invoice-field="service_minutes" value="${esc(invoice.service_minutes??'')}"></label><button type="button" class="gd-smallbtn" data-gd-remove-invoice="${index}">Remover NF</button></div></details></td></tr>`;

  const showEditorMessage = (text, type='') => { const el=document.getElementById('gdEditorMessage'); if(el){el.className='gd-statusline '+(type==='error'?'gd-alert danger':type==='ok'?'gd-alert good':'');el.textContent=text;} };
  const confirmReview = () => {
    try {
      const f=state.form;
      if(!f||!String(f.manifest_number||'').trim()||!f.driver_id||!String(f.origin_address||'').trim()||!localToIso(f.departure_at)) throw new Error('Preencha manifesto, motorista, origem e horário de partida.');
      const selectedDriver=(legacy.motoristas||[]).find((item)=>item.user_id===f.driver_id&&item.ativo!==false);
      if(!selectedDriver) throw new Error('Selecione um motorista cadastrado e ativo antes da conferência.');
      f.driver_name=selectedDriver.nome||selectedDriver.email||selectedDriver.user_id;
      if(!String(f.vehicle_plate||'').trim()||!String(f.vehicle_type||'').trim()) throw new Error('Informe placa e tipo de veículo antes da conferência.');
      for(const key of ['max_shift_minutes','max_continuous_drive_minutes','break_minutes','safety_buffer_minutes']) if(f[key]===''||f[key]===null||f[key]===undefined||!Number.isInteger(Number(f[key]))||Number(f[key])<(key==='max_shift_minutes'?1:0)||Number(f[key])>1440) throw new Error('Preencha jornada, direção contínua, pausa e margem com minutos inteiros explícitos entre 0 e 1440 (jornada acima de zero). Consulte Configurações se necessário.');
      if(!state.invoices.length) throw new Error('Inclua ao menos uma entrega.');
      const duplicate=new Set();
      for(const invoice of state.invoices){
        if(!String(invoice.invoice_number||'').trim()||!String(invoice.recipient||'').trim()||!String(invoice.address||'').trim()||!String(invoice.city||'').trim()||String(invoice.state||'').trim().length!==2) throw new Error('Complete NF, destinatário, endereço e cidade/UF de cada entrega.');
        if(invoice.volumes!==''&&(!Number.isInteger(Number(invoice.volumes))||Number(invoice.volumes)<0)) throw new Error('Volumes deve ser um número inteiro zero ou maior.');
        if(invoice.service_minutes===''||invoice.service_minutes===null||invoice.service_minutes===undefined||!Number.isInteger(Number(invoice.service_minutes))||Number(invoice.service_minutes)<0||Number(invoice.service_minutes)>1440) throw new Error('Informe atendimento médio por entrega como minutos inteiros entre 0 e 1440, ou ajuste o tempo desta entrega em detalhes.');
        const key=`${invoice.invoice_number}|${invoice.series||''}`;if(duplicate.has(key))throw new Error('Há NFs repetidas no manifesto.');duplicate.add(key);
      }
      for(const group of ruleGroups()) for(const index of group.indices){
        const rule=state.rules[index];if(rule.required===false)continue;
        if(!rule.original_text&&!f.original_observations)throw new Error('Uma restrição está sem evidência original para conferência.');
        if(['appointment','deadline'].includes(rule.kind)){
          if(!Number.isInteger(rule.target_index)||!state.invoices[rule.target_index])throw new Error(`Selecione a NF comprovada para ${ruleLabel(rule.kind)}${group.reference?` do pedido ${group.reference}`:''}.`);
          const date=rule.date||(rule.at_local||'').slice(0,10),time=rule.time||(rule.at_local||'').slice(11,16);
          if(!date||!time)throw new Error(`${ruleLabel(rule.kind)} exige data e hora válidas.`);
          if(rule.kind==='appointment')rule.at_local=`${date}T${time}`;
          else {rule.date=date;rule.time=time;}
        }
      }
      for(const rule of state.rules){
        if(rule.required===false) continue;
        if(rule.kind==='vehicle_context_review'&&rule.manual_resolution!=='ppe_only') throw new Error('Resolva a ambiguidade de veículo/EPI antes de confirmar a conferência.');
        if(!['appointment','deadline','safety_equipment','vehicle_context_review'].includes(rule.kind)&&!['confirmed','matched_from_document','not_applicable'].includes(rule.association_status)) throw new Error(`A restrição “${ruleLabel(rule.kind)}” precisa de interpretação administrativa explícita; não será liberada automaticamente.`);
      }
      for(const rule of state.rules) if(rule.required!==false){
        if(rule.kind==='safety_equipment') rule.association_status='matched_from_document';
        else if(rule.kind==='vehicle_context_review') rule.association_status='not_applicable';
        else if(['appointment','deadline'].includes(rule.kind)) rule.association_status='confirmed';
      }
      state.invoices.forEach((invoice)=>{invoice.confirmed=true;});
      f.duty_confirmed=true;f.vehicle_confirmed=true;f.checklist_confirmed=true;f.review_confirmed=true;
      renderEditor().then(()=>showEditorMessage('Conferência concluída. Os indicadores obrigatórios serão salvos junto com o manifesto.','ok'));
    } catch(error) { showEditorMessage(error.message,'error'); }
  };
  const currentPayload = () => {
    const f=state.form;
    if(!f || !String(f.manifest_number||'').trim() || !f.driver_id || !String(f.origin_address||'').trim() || !localToIso(f.departure_at)) throw new Error('Informe número, motorista, origem e horário de partida.');
    if(!state.file && !f.source_sha256) throw new Error('O arquivo PDF original é obrigatório para salvar o primeiro rascunho.');
    if(!state.invoices.length || state.invoices.some((x)=>!String(x.invoice_number||'').trim() || !String(x.recipient||'').trim() || !String(x.address||'').trim() || !String(x.city||'').trim() || String(x.state||'').trim().length!==2 || x.service_minutes==='' || x.service_minutes===null || !x.confirmed)) throw new Error('Revise e confirme número, destinatário, endereço, cidade/UF e tempo de atendimento de todas as NFs.');
    const ids=new Set();
    const stopsById=new Map();
    state.invoices.forEach((x,i)=>{
      if(!x.id) x.id=uuid(); if(!x.stop_id) x.stop_id=uuid();
      if(ids.has(String(x.invoice_number)+'|'+String(x.series||''))) throw new Error('Há NFs repetidas no mesmo manifesto.');
      ids.add(String(x.invoice_number)+'|'+String(x.series||''));
      const existing=stopsById.get(x.stop_id);
      if(existing && [existing.address,existing.city,existing.state].join('|')!==[x.address,x.city,String(x.state).toUpperCase()].join('|')) throw new Error('As NFs vinculadas à mesma parada têm endereços diferentes. Separe as paradas antes de salvar.');
      if(existing && existing.service_minutes!==Number(x.service_minutes)) throw new Error('As NFs da mesma parada precisam compartilhar o mesmo tempo de atendimento; ajuste os valores antes de salvar.');
      if(!existing) stopsById.set(x.stop_id,{id:x.stop_id,sequence:stopsById.size+1,recipient:x.recipient,address:x.address,city:x.city,state:String(x.state).toUpperCase(),service_minutes:Number(x.service_minutes),window_start:null,window_end:null,deadline_at:null,rest_allowed:false,confirmed:x.confirmed,invoices:[]});
      stopsById.get(x.stop_id).invoices.push({id:x.id,invoice_number:x.invoice_number,series:x.series||'',access_key:x.access_key||null,recipient:x.recipient,address:x.address,city:x.city,state:String(x.state).toUpperCase(),volumes:numberOrNull(x.volumes),real_weight_kg:numberOrNull(x.real_weight_kg),taxed_weight_kg:numberOrNull(x.taxed_weight_kg),invoice_value:numberOrNull(x.invoice_value),order_number:x.order_number||null,order_number_source:x.order_number_source||'unknown'});
    });
    const invoices=state.invoices;
    const restrictions=state.rules.map((r,index)=>{
      let stopId=null,invoiceId=null,scope=r.scope||'manifesto',association=r.association_status||'needs_review';
      if(['appointment','deadline'].includes(r.kind)){
        const target=Number.isInteger(r.target_index)?r.target_index:null;
        if(target!==null && invoices[target]){
          invoiceId=invoices[target].id; association='confirmed';
          if(r.kind==='appointment') {scope='order'; const when=r.at_local||`${r.date||''}T${r.time||''}`; const iso=localToIso(when); if(!iso) throw new Error('Agendamento sem data/hora local válida.'); const stop=stopsById.get(invoices[target].stop_id); stop.window_start=iso; stop.window_end=iso; invoices[target].order_number=r.order_number||invoices[target].order_number||null; if(r.order_number && invoices[target].order_number_source==='unknown') invoices[target].order_number_source='admin_confirmed';}
          else {scope='all_except_order'; for(let i=0;i<invoices.length;i++) if(i!==target){const date=r.date||state.form.issue_date; const time=r.time; const iso=localToIso(`${date}T${time}`); if(!iso) throw new Error('Prazo das demais entregas sem data/hora confirmada.'); const stop=stopsById.get(invoices[i].stop_id); stop.deadline_at=iso;}}
        } else {scope='unresolved'; association='unresolved';}
      } else if(r.kind==='safety_equipment' && ['confirmed','matched_from_document'].includes(association)) association='matched_from_document';
      if(r.required && ['unresolved','needs_review'].includes(association)) association='unresolved';
      return {id:r.id||uuid(),stop_id:stopId,invoice_id:invoiceId,kind:r.kind||'other',scope,order_number:r.order_number||r.excluded_order_number||null,required:r.required!==false,association_status:association,original_text:r.original_text||state.form.original_observations,rule:{...r,scope,association_status:association,original_text:r.original_text||state.form.original_observations,target_index:r.target_index??null}};
    });
    return {id:f.id,manifest_number:String(f.manifest_number).trim(),issue_date:f.issue_date||null,driver_id:f.driver_id,driver_name:f.driver_name||null,vehicle_plate:f.vehicle_plate||null,vehicle_type:f.vehicle_type||null,freight_number:f.freight_number||null,origin_address:String(f.origin_address).trim(),departure_at:localToIso(f.departure_at),duty:{max_shift_minutes:numberOrNull(f.max_shift_minutes),max_continuous_drive_minutes:numberOrNull(f.max_continuous_drive_minutes),break_minutes:numberOrNull(f.break_minutes),safety_buffer_minutes:numberOrNull(f.safety_buffer_minutes)},duty_confirmed:!!f.duty_confirmed,vehicle_confirmed:!!f.vehicle_confirmed,checklist_confirmed:!!f.checklist_confirmed,review_confirmed:!!f.review_confirmed,original_observations:f.original_observations||'',totals:{invoice_count:invoices.length,volumes:numberOrNull(f.total_volumes),real_weight_kg:numberOrNull(f.real_weight_kg),taxed_weight_kg:numberOrNull(f.taxed_weight_kg),invoice_value:numberOrNull(f.total_invoice_value)},parsed_header:f.parsed_header||{},source_sha256:f.source_sha256||state.fileHash,source_pdf_path:f.source_pdf_path||`manifestos/${f.id}/${f.source_sha256||state.fileHash}.pdf`,stops:[...stopsById.values()],restrictions};
  };
  const saveDraft = async (calculate) => {
    const message=document.getElementById('gdEditorMessage'); if(message)message.textContent='';
    const previousSha=state.form?.source_sha256||'';
    const previousPath=state.form?.source_pdf_path||'';
    let uploadedThisAttempt=false;
    let draftSaved=false;
    try {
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
        payload.source_sha256=upload.sha256; payload.source_pdf_path=upload.path; state.form.source_sha256=upload.sha256; state.form.source_pdf_path=upload.path; state.fileHash=upload.sha256; uploadedThisAttempt=true;
      }
      showEditorMessage('Salvando rascunho e restrições…');
      const saved=await invoke({action:'create-draft',manifest:payload}); draftSaved=true; state.file=null; state.active=saved.id; state.form.id=saved.id; state.form.status=saved.status||'draft';
      if(calculate){
        showEditorMessage('Calculando previsões por matriz e geometria Google Routes…');
        const route=await invoke({action:'save-route',id:saved.id,sequence:state.sequence.length?state.sequence:undefined});
        state.route=route.route; state.routeId=route.route_id; state.form.status=route.status||'planned'; showEditorMessage('Rota calculada e salva para revisão; confirme margens e restrições antes de liberar.','ok');
        await renderEditor(); renderRoute(route.route,route.route_id);
      } else {
        showEditorMessage('Rascunho salvo. A importação permanece pendente até revisão e roteirização.','ok');
        await loadAdminData(); await renderEditor();
      }
    } catch (error) {
      if(uploadedThisAttempt&&!draftSaved){state.form.source_sha256=previousSha;state.form.source_pdf_path=previousPath;}
      showEditorMessage(error.message,'error');
    }
  };
  const renderRoute = (route, routeId) => {
    const container=document.getElementById('gdRouteResult'); if(!container||!route)return;
    const seq=route.sequence||[]; const arrivals=new Map((route.arrivals||[]).map((x)=>[x.stop_id,x]));
    const stopsById=new Map((state.invoices||[]).map((x)=>[x.stop_id,x]));
    const routeStops=state.activeDetail?.stops||[];
    const nameById=new Map(routeStops.map((s)=>[s.id,s.destinatario]));
    const sequenceHtml=seq.map((id,i)=>`<div class="gd-order-item"><b>${i+1}.</b><div class="gd-order-text"><b>${esc(nameById.get(id)||stopsById.get(id)?.recipient||id)}</b><small>${esc(fmt(arrivals.get(id)?.arrival_at))} · conclusão ${esc(fmt(arrivals.get(id)?.completion_at))}</small></div><button class="gd-smallbtn" data-gd-shift="${i}" data-dir="-1" ${i===0?'disabled':''}>↑</button><button class="gd-smallbtn" data-gd-shift="${i}" data-dir="1" ${i===seq.length-1?'disabled':''}>↓</button></div>`).join('');
    const canEditRoute=['draft','planned'].includes(state.form?.status);
    container.innerHTML=`<div class="gd-card"><h3>Resultado do cálculo</h3><div class="gd-stat"><div><span>Distância</span><b>${route.metrics?.distance_meters!=null?(Number(route.metrics.distance_meters)/1000).toFixed(1)+' km':'—'}</b></div><div><span>Conclusão estimada (margem aplicada por trecho)</span><b>${esc(fmt(route.metrics?.estimated_completion_at))}</b></div><div><span>Margem por trecho</span><b>${esc(state.form?.safety_buffer_minutes??'—')} min</b></div><div><span>Tráfego</span><b>${route.traffic_aware?'estimativa TRAFFIC_AWARE':'não considerado'}</b></div><div><span>Viabilidade (servidor)</span><b>${route.feasible?'Viável':'Bloqueada'}</b></div></div><p class="gd-muted">A estimativa do servidor considera a margem configurada em cada trecho. Previsões não garantem horário de chegada.</p>${route.metrics?.map_warning?`<div class="gd-alert">${esc(route.metrics.map_warning)}</div>`:''}${(route.metrics?.blockers||[]).map((x)=>`<div class="gd-alert danger">${esc(x)}</div>`).join('')}<div id="gdRouteMap" class="gd-map"></div><h3>Sequência atual</h3>${sequenceHtml}${canEditRoute?'<div class="gd-toolbar"><button class="btn ghost" id="gdRecalcOrder">Recalcular nesta sequência</button></div>':''}</div>`;
    container.querySelectorAll('[data-gd-shift]').forEach((button)=>button.addEventListener('click',()=>{
      const i=Number(button.dataset.gdShift), j=i+Number(button.dataset.dir); if(j<0||j>=seq.length)return;
      const changed=seq.slice(); [changed[i],changed[j]]=[changed[j],changed[i]]; state.sequence=changed;
      if(state.activeDetail) state.activeDetail.stops.sort((a,b)=>changed.indexOf(a.id)-changed.indexOf(b.id));
      saveDraft(true);
    }));
    const recalc=container.querySelector('#gdRecalcOrder'); if(recalc)recalc.addEventListener('click',()=>{state.sequence=seq.slice();saveDraft(true);});
    drawMap('gdRouteMap',route,state.activeDetail?.stops||[]);
  };
  const releaseManifest = async () => {
    if(!state.active || !state.routeId) { showEditorMessage('Calcule e revise uma rota viável antes de liberar.','error'); return; }
    if(!confirm('Liberar todas as NFs deste manifesto para o motorista selecionado? Esta ação cria entregas pendentes no fluxo existente.'))return;
    try { showEditorMessage('Validando restrições e liberando atomicamente…'); const result=await invoke({action:'release',id:state.active,route_id:state.routeId}); showEditorMessage(`${result.released_invoices} entregas liberadas. A baixa individual continua no fluxo atual.`,'ok'); await loadAdminData(); await loadManifest(state.active); }
    catch(error){showEditorMessage(error.message,'error');}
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
    if(legacy.perfil?.perfil!=='admin')return;
    showMessage('Atualizando lista de manifestos…');
    const data=await loadAllList(); state.manifests=data.manifests;state.pending=data.pending_changes;state.listTruncated=data.truncated;
    renderAdminList();renderPending();renderSummary();showMessage(data.truncated?'Lista parcial: limite de 5.000 registros atingido.':'Lista atualizada.');
  };
  const renderSummary = () => {
    const el=document.getElementById('gdSummary'); if(!el)return;
    const statuses=state.manifests.reduce((a,m)=>(a[m.status]=(a[m.status]||0)+1,a),{});
    el.innerHTML=`<div><span>Rascunhos</span><b>${statuses.draft||0}</b></div><div><span>Planejados</span><b>${statuses.planned||0}</b></div><div><span>Em andamento</span><b>${(statuses.released||0)+(statuses.in_progress||0)}</b></div><div><span>Concluídos</span><b>${statuses.completed||0}</b></div><div><span>Aprovação/alerta</span><b>${state.pending.length}</b></div>`;
  };
  const renderAdminList = () => {
    const el=document.getElementById('gdManifestList'); if(!el)return;
    if(!state.manifests.length){el.innerHTML='<div class="gd-empty">Nenhum manifesto importado.</div>';return;}
    el.innerHTML=state.manifests.map((m)=>`<button class="btn ghost" data-gd-open="${esc(m.id)}"><b>${esc(m.numero_manifesto)}</b> · ${esc(m.motorista_nome||'Motorista não selecionado')}<br><small>${esc(m.status)} · emissão ${esc(m.data_emissao||'—')} · ${esc(m.versao_rota||0)} versão(s)</small></button>`).join('');
    el.querySelectorAll('[data-gd-open]').forEach((b)=>b.addEventListener('click',()=>loadManifest(b.dataset.gdOpen).catch(showError)));
  };
  const renderPending = () => {
    const el=document.getElementById('gdPendingList'); if(!el)return;
    if(!state.pending.length){el.innerHTML='<div class="gd-empty">Sem solicitações pendentes ou alertas de risco.</div>';return;}
    el.innerHTML=state.pending.map((c)=>`<div class="gd-card"><b>${esc(c.status==='pending_approval'?'Aguardando aprovação':'Risco aplicado — revisar')}</b><p>Manifesto ${esc(state.manifests.find((m)=>m.id===c.manifesto_id)?.numero_manifesto||c.manifesto_id)} · motivo ${esc(c.motivo)} · impacto ${esc(c.impacto_sla)}</p><p class="gd-muted">${esc(c.motivo_detalhe||'')} · ${esc(fmt(c.criado_em))}</p>${c.status==='pending_approval'?`<div class="gd-actions"><button class="btn orange" data-gd-decision="${esc(c.id)}" data-approve="true">Revisar e aprovar</button><button class="btn danger" data-gd-decision="${esc(c.id)}" data-approve="false">Rejeitar</button></div>`:''}</div>`).join('');
    el.querySelectorAll('[data-gd-decision]').forEach((b)=>b.addEventListener('click',()=>decideChange(b.dataset.gdDecision,b.dataset.approve==='true')));
  };
  const loadManifest = async (id) => {
    showMessage('Carregando manifesto…');
    const data=await invoke({action:'get',id,include_pdf:true}); state.active=id;state.activeDetail=data;
    state.manifests=state.manifests.map((m)=>m.id===id?{...m,...data.manifest}:m);
    const stops=new Map((data.stops||[]).map((s)=>[s.id,s]));
    state.invoices=(data.invoices||[]).map((i)=>{const s=stops.get(i.parada_id)||{};return {id:i.id,stop_id:i.parada_id,invoice_number:i.numero_nf,series:i.serie,access_key:i.chave_acesso,recipient:i.destinatario,address:i.endereco,city:i.cidade,state:i.uf,volumes:i.volumes,real_weight_kg:i.peso_real_kg,taxed_weight_kg:i.peso_taxado_kg,invoice_value:i.valor_nota,freight_number:(data.manifest.cabecalho_extraido?.freight_numbers||[]).find((x)=>String(x.invoice_number)===String(i.numero_nf))?.freight_number||'',order_number:i.numero_pedido,order_number_source:i.origem_pedido,service_minutes:s.minutos_atendimento,confirmed:s.dados_confirmados,latitude:s.latitude,longitude:s.longitude,window_start:s.janela_inicio,window_end:s.janela_fim,deadline_at:s.prazo_ate,rest_allowed:s.parada_descanso_permitida,delivery_status:i.delivery_status};});
    state.rules=(data.restrictions||[]).map((r)=>({...r.regra,id:r.id,kind:r.tipo,scope:r.escopo,association_status:r.associacao_status,original_text:r.evidencia_original,required:r.obrigatoria,target_index:state.invoices.findIndex((i)=>i.id===r.manifesto_entrega_id)}));
    state.form={id:data.manifest.id,status:data.manifest.status,manifest_number:data.manifest.numero_manifesto,issue_date:data.manifest.data_emissao||'',driver_id:data.manifest.motorista_id||'',driver_name:data.manifest.motorista_nome||'',vehicle_plate:data.manifest.placa||'',vehicle_type:data.manifest.tipo_veiculo||'',freight_number:data.manifest.numero_frete||'',origin_address:data.manifest.endereco_origem||'',departure_at:isoToLocal(data.manifest.partida_em),max_shift_minutes:data.manifest.jornada?.max_shift_minutes??'',max_continuous_drive_minutes:data.manifest.jornada?.max_continuous_drive_minutes??'',break_minutes:data.manifest.jornada?.break_minutes??'',safety_buffer_minutes:data.manifest.cabecalho_extraido?.operational_settings?.safety_buffer_minutes??settingValue('safety_buffer_minutes'),duty_confirmed:data.manifest.jornada_confirmada,vehicle_confirmed:data.manifest.veiculo_confirmado,checklist_confirmed:data.manifest.checklist_confirmado,review_confirmed:data.manifest.revisao_administrativa,total_volumes:data.manifest.totais?.volumes??'',real_weight_kg:data.manifest.totais?.real_weight_kg??'',taxed_weight_kg:data.manifest.totais?.taxed_weight_kg??'',total_invoice_value:data.manifest.totais?.invoice_value??'',original_observations:data.manifest.observacoes_originais||'',parsed_header:data.manifest.cabecalho_extraido||{},source_sha256:data.manifest.hash_pdf,source_pdf_path:data.manifest.caminho_pdf,pdf_signed_url:data.manifest.pdf_signed_url};
    state.form.safety_buffer_minutes=data.manifest.jornada?.safety_buffer_minutes??data.manifest.cabecalho_extraido?.operational_settings?.safety_buffer_minutes??settingValue('safety_buffer_minutes');
    const activeRoute=(data.routes||[]).find((r)=>r.status==='active');state.route=activeRoute?{feasible:true,sequence:activeRoute.sequencia,arrivals:activeRoute.chegadas,geometry:activeRoute.metricas?.geometry,traffic_aware:activeRoute.trafego_considerado,metrics:activeRoute.metricas}:null;state.routeId=activeRoute?.id||null;state.sequence=state.route?.sequence||[];
    state.file=null;state.fileHash=''; await renderEditor(); if(state.route)renderRoute(state.route,state.routeId);showMessage(`Manifesto ${data.manifest.numero_manifesto} carregado.`);
  };
  const newManifest = async () => {
    if(legacy.perfil?.perfil!=='admin') throw new Error('Apenas administradores podem importar manifestos.');
    await loadOperationalSettings();
    if(!state.settingsLoaded) throw new Error('Confirme as configurações operacionais antes de importar.');
    const files=document.createElement('input'); files.type='file';files.accept='application/pdf,.pdf';files.onchange=async()=>{try{await parsePdf(files.files?.[0]);}catch(e){showError(e);}};files.click();
  };
  const openPageHandler = (id) => { document.querySelector('#app main')?.classList.toggle('gd-fullwidth',id==='manifestos'); if(id==='manifestos'&&legacy.perfil?.perfil==='admin')loadOperationalSettings().then(loadAdminData).catch(showError); if(id==='config'&&legacy.perfil?.perfil==='admin')loadOperationalSettings().catch(showError); if(id==='gdMonitor'&&legacy.perfil?.perfil==='admin')loadMonitoring().catch(showError); };

  // Driver manifest card state and reorder workflow.
  const refreshDriver = async () => {
    if(legacy.perfil?.perfil!=='motorista'||state.driverBusy)return;
    state.driverBusy=true;
    try{
      const listed=await loadAllList();
      const active=listed.manifests.filter((m)=>['released','in_progress','completed'].includes(m.status)).sort((a,b)=>Number(a.status==='completed')-Number(b.status==='completed')).slice(0,12);
      const details=await Promise.all(active.map((m)=>invoke({action:'get',id:m.id}).catch(()=>null)));
      state.driverManifests=details.filter(Boolean);
      renderDriverCards();
    }catch(error){console.warn('Manifestos do motorista:',error.message);}finally{state.driverBusy=false;}
  };
  const renderDriverCards = () => {
    const root=document.getElementById('driverHome'); if(!root||legacy.perfil?.perfil!=='motorista')return;
    root.querySelectorAll('.gd-manifestDriver').forEach((e)=>e.remove());
    if(!state.driverManifests.length)return;
    const html=state.driverManifests.map((d)=>{
      const manifest=d.manifest, active=(d.routes||[]).find((r)=>r.status==='active');
      const sequence=active?.sequencia||d.stops.map((s)=>s.id);
      const byStop=new Map(d.stops.map((s)=>[s.id,s]));
      const byInvoice=new Map(d.invoices.map((i)=>[i.id,i]));
      const ordered=sequence.flatMap((sid)=>d.invoices.filter((i)=>i.parada_id===sid).map((i)=>({invoice:i,stop:byStop.get(sid)})));
      const done=ordered.filter((x)=>x.invoice.delivery_status==='entregue').length;
      const next=ordered.find((x)=>x.invoice.delivery_status!=='entregue');
      const percent=ordered.length?Math.round(done/ordered.length*100):0;
      const routeArrival=new Map((active?.chegadas||[]).map((x)=>[x.stop_id,x]));
      const nextStop=next?.stop;const appointment=nextStop?.janela_inicio||nextStop?.janela_fim?`${fmt(nextStop.janela_inicio)}–${fmt(nextStop.janela_fim)}`:'Sem horário de recebimento cadastrado';const deadline=nextStop?.prazo_ate?fmt(nextStop.prazo_ate):'Sem prazo cadastrado';
      return `<div class="panel gd-manifestDriver"><h2>Manifesto ${esc(manifest.numero_manifesto)} · ${esc(manifest.status)}</h2><div class="gd-stat"><div><span>Total</span><b>${ordered.length}</b></div><div><span>Realizadas</span><b>${done}</b></div><div><span>Pendentes</span><b>${ordered.length-done}</b></div><div><span>Conclusão</span><b>${percent}%</b></div></div><div class="gd-progress"><span style="width:${percent}%"></span></div><p><b>Próxima entrega:</b> ${esc(next?.invoice.destinatario||'Todas concluídas')}</p>${next?`<p>NF ${esc(next.invoice.numero_nf)} · ${esc([next.invoice.cidade,next.invoice.uf].filter(Boolean).join('/'))}<br>${esc(next.invoice.endereco)}<br>Agendamento: ${esc(appointment)} · prazo: ${esc(deadline)}<br>Previsão de chegada: ${esc(fmt(routeArrival.get(next.stop?.id)?.arrival_at))}</p><button class="btn orange full" data-gd-start-delivery="${esc(next.invoice.entrega_id)}" data-gd-start-manifest="${esc(manifest.id)}">Iniciar próxima entrega</button>`:''}<details><summary>Sequência e observações</summary><div class="gd-list">${ordered.map((x,i)=>`<div class="gd-order-item"><b>${i+1}.</b><div class="gd-order-text"><b>${esc(x.invoice.destinatario)}</b><small>NF ${esc(x.invoice.numero_nf)} · ${esc(x.invoice.delivery_status||'pendente')} · ${esc(fmt(routeArrival.get(x.stop?.id)?.arrival_at))}</small></div></div>`).join('')}</div><div class="gd-observations">${esc(manifest.observacoes_originais||'Sem observações registradas.')}</div></details><div class="gd-toolbar">${manifest.status==='completed'?'':`<button class="btn ghost" data-gd-driver-reorder="${esc(manifest.id)}">Alterar sequência</button>`}<span class="gd-muted">Interaja somente após parar em local seguro. O navegador pode limitar GPS em segundo plano. Horários são estimativas da rota, não garantia de chegada.</span></div></div>`;
    }).join('');
    root.insertAdjacentHTML('beforeend',html);
    root.querySelectorAll('[data-gd-start-delivery]').forEach((b)=>b.addEventListener('click',async()=>{try{if(!b.dataset.gdStartDelivery||!b.dataset.gdStartManifest||!window.iniciarBaixa)return;await invoke({action:'start-manifest',id:b.dataset.gdStartManifest});await window.iniciarBaixa(b.dataset.gdStartDelivery);refreshDriver();}catch(error){showError(error);}}));
    root.querySelectorAll('[data-gd-driver-reorder]').forEach((b)=>b.addEventListener('click',()=>openReorder(b.dataset.gdDriverReorder)));
  };

  const install = () => {
    addStyles();addPage();addNavigation();
    document.getElementById('gdNew')?.addEventListener('click',()=>newManifest().catch(showError));
    document.getElementById('gdRefresh')?.addEventListener('click',()=>loadAdminData().catch(showError));
    document.getElementById('gdCloseReorder')?.addEventListener('click',closeReorder);
    const originalShow=window.show;
    if(typeof originalShow==='function')window.show=function(id,button){originalShow(id,button);openPageHandler(id);};
    const originalRender=window.renderEntregas;
    if(typeof originalRender==='function')window.renderEntregas=function(){originalRender();if(legacy.perfil?.perfil==='motorista'){renderDriverCards();refreshDriver();}};
    if(legacy.perfil?.perfil==='admin'){addNavigation();}
    if(legacy.perfil?.perfil==='motorista')refreshDriver();
  };
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',install,{once:true});else install();

  // Driver reorder modal.
  let reorderContext=null;
  const openReorder = async (manifestId) => {
    try{
      const detail=state.driverManifests.find((d)=>d.manifest.id===manifestId)||await invoke({action:'get',id:manifestId});
      const active=(detail.routes||[]).find((r)=>r.status==='active');
      const current=(active?.sequencia||detail.stops.map((s)=>s.id)).map(String);
      const completed=new Set(detail.invoices.filter((i)=>i.delivery_status==='entregue').map((i)=>i.parada_id));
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
  const loadMonitoring = async () => {
    if(legacy.perfil?.perfil!=='admin')return;
    const data=await loadAllList();state.manifests=data.manifests;state.pending=data.pending_changes;state.listTruncated=data.truncated;
    const active=state.manifests.filter((m)=>['planned','released','in_progress'].includes(m.status));
    const detailRows=active.slice(0,250);const details=await mapLimit(detailRows,8,(m)=>invoke({action:'get',id:m.id}).catch(()=>null));
    const valid=details.filter(Boolean);const detailsTruncated=active.length>detailRows.length;
    const completedManifests=state.manifests.filter((m)=>m.status==='completed').length;
    const completedInvoices=state.manifests.reduce((n,m)=>n+Number(m.entregas_concluidas||0),0);
    const pendingInvoices=state.manifests.reduce((n,m)=>n+Math.max(0,Number(m.entregas_total||0)-Number(m.entregas_concluidas||0)),0);
    const now=Date.now();let expiredForecasts=0,slaEvaluated=0,slaOnTime=0,slaRisk=0;
    for(const d of valid){
      const route=(d.routes||[]).find((r)=>r.status==='active');
      const arrivals=new Map((route?.chegadas||[]).map((x)=>[x.stop_id,x]));
      const stops=new Map((d.stops||[]).map((s)=>[s.id,s]));
      for(const invoice of d.invoices||[]){
        const stop=stops.get(invoice.parada_id);if(!stop)continue;
        const bounds=[stop.janela_fim,stop.prazo_ate].filter(Boolean).map(Date.parse).filter(Number.isFinite);
        if(!bounds.length)continue;
        const cutoff=Math.min(...bounds);const arrival=arrivals.get(stop.id);
        const completed=invoice.delivery_status==='entregue';
        const time=completed?Date.parse(invoice.delivery_completed_at||''):Date.parse(arrival?.completion_at||'');
        if(!Number.isFinite(time))continue;
        slaEvaluated++;if(time<=cutoff)slaOnTime++;else slaRisk++;
        if(!completed&&time<now)expiredForecasts++;
      }
    }
    document.getElementById('gdMonitorStats').innerHTML=`<div><span>Programados</span><b>${state.manifests.filter((m)=>m.status==='planned').length}</b></div><div><span>Em andamento</span><b>${state.manifests.filter((m)=>['released','in_progress'].includes(m.status)).length}</b></div><div><span>Concluídos</span><b>${completedManifests}</b></div><div><span>NFs realizadas/pendentes</span><b>${completedInvoices}/${pendingInvoices}</b></div><div><span>Previsão vencida*</span><b>${expiredForecasts}</b></div><div><span>SLA estimado no prazo*</span><b>${slaOnTime}/${slaEvaluated}</b></div><div><span>Risco estimado*</span><b>${slaRisk}</b></div><div><span>Alterações para revisar</span><b>${state.pending.length}</b></div>`;
    const list=document.getElementById('gdMonitorList');
    const detailedIds=new Set(valid.map((d)=>d.manifest.id));
    const detailCards=valid.map((d)=>{const route=(d.routes||[]).find((r)=>r.status==='active');const next=(route?.sequence||[]).find((sid)=>d.invoices.some((i)=>i.parada_id===sid&&i.delivery_status!=='entregue'));return `<div class="gd-card"><b>Manifesto ${esc(d.manifest.numero_manifesto)} · ${esc(d.manifest.status)}</b><p>${esc(d.manifest.motorista_nome||'')} · ${d.invoices.filter((i)=>i.delivery_status==='entregue').length}/${d.invoices.length} NFs concluídas</p><p>Próxima parada: ${esc(d.stops.find((s)=>s.id===next)?.destinatario||'—')} · versão ${esc(route?.versao||0)}</p><p>${d.changes.length} alterações · ${d.changes.filter((x)=>x.status==='pending_approval').length} pendentes de aprovação</p><span class="gd-tag ${route?.trafego_considerado?'ok':'warn'}">${route?.trafego_considerado?'estimativa com tráfego variável':'sem informação de tráfego'}</span><button class="btn ghost" data-gd-monitor-manifest="${esc(d.manifest.id)}">Ver mapa e detalhes</button></div>`;}).join('');
    const summaryCards=state.manifests.filter((m)=>!detailedIds.has(m.id)).map((m)=>`<div class="gd-card"><b>Manifesto ${esc(m.numero_manifesto)} · ${esc(m.status)}</b><p>${esc(m.motorista_nome||'')} · ${Number(m.entregas_concluidas||0)}/${Number(m.entregas_total||0)} NFs concluídas</p></div>`).join('');
    const monitorWarning=(state.listTruncated||detailsTruncated)?`<div class="gd-alert">${state.listTruncated?'Resumo limitado aos primeiros 5.000 registros. ':''}${detailsTruncated?'Mapa, previsões e cálculos detalhados carregados para até 250 manifestos ativos.':''}</div>`:'';
    list.innerHTML=`${monitorWarning}${detailCards}${summaryCards}`||'<div class="gd-empty">Sem manifestos.</div>';
    if(!state.manifests.length)list.innerHTML='<div class="gd-empty">Sem manifestos.</div>';
    list.querySelectorAll('[data-gd-monitor-manifest]').forEach((b)=>b.addEventListener('click',async()=>{const d=valid.find((x)=>x.manifest.id===b.dataset.gdMonitorManifest);if(!d)return;const route=(d.routes||[]).find((r)=>r.status==='active');const card=b.closest('.gd-card');if(!card)return;let gps='';const ids=d.invoices.map((i)=>i.entrega_id).filter(Boolean);if(ids.length){const {data:g}=await legacy.sb.from('global_rota_monitoramento').select('entrega_id,latitude,longitude,atualizado_em').in('entrega_id',ids);gps=g||[];}const target=document.getElementById('gdMonitorMap');target.dataset.manifestId=d.manifest.id;drawMap('gdMonitorMap',route?{sequence:route.sequencia,geometry:route.metricas?.geometry}:null,d.stops);gps.forEach((p)=>{const age=Date.now()-Date.parse(p.atualizado_em);if(Number.isFinite(Number(p.latitude))&&Number.isFinite(Number(p.longitude))){const marker=L.circleMarker([p.latitude,p.longitude],{radius:9,color:age<90000?'#167648':'#d97706',fillOpacity:.9}).addTo(state.monitorMap);marker.bindPopup(`${age<90000?'GPS recente':'GPS desatualizado'} · ${fmt(p.atualizado_em)}`);}});card.insertAdjacentHTML('beforeend',`<p>Última localização existente: ${gps.length?gps.map((x)=>fmt(x.atualizado_em)).join(', '):'nenhum ponto registrado para essas NFs'}. A posição pode estar desatualizada.</p>`);}));
  };

  // Expose only the safe UI hooks needed by the legacy app.
  window.GlobalDriverManifestos={renderDriverHome:()=>refreshDriver(),refresh:()=>legacy.perfil?.perfil==='admin'?loadAdminData():refreshDriver(),onShow:openPageHandler};
})();
