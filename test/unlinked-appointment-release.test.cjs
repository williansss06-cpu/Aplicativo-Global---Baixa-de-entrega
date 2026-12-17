const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const core = require(path.join(root, 'global-driver-core.js'));
const edgeCore = require(path.join(root, 'supabase/functions/global-manifestos/global-driver-core.js'));
const ui = fs.readFileSync(path.join(root, 'global-driver-manifests.js'), 'utf8');
const edge = fs.readFileSync(path.join(root, 'supabase/functions/global-manifestos/index.ts'), 'utf8');
const migration = fs.readFileSync(path.join(root, 'supabase/migrations/20261217015113_global_driver_provisional_appointment_release_admin_bypass.sql'), 'utf8');

const valid = {
  required: true,
  kind: 'appointment',
  scope: 'unresolved',
  association_status: 'unresolved',
  reference: '5214855',
  original_text: 'Pedido 5214855 — entregar dia 17/12/2026 às 08hs',
  at_local: '2026-12-17T08:00',
};

test('permite apenas agendamento obrigatório sem vínculo, com referência, texto original e horário válido', () => {
  assert.equal(core.isSafeUnlinkedAppointment(valid), true);
  assert.equal(edgeCore.isSafeUnlinkedAppointment(valid), true);
  const parsed = core.parseOperationalNotes(valid.original_text);
  const resolved = core.matchOrderRestrictions(parsed, [{ invoice_number: 'NF-1', order_number: '', order_number_source: 'unknown' }])[0];
  assert.equal(resolved.scope, 'unresolved');
  assert.equal(resolved.association_status, 'unresolved');
  assert.equal(resolved.target_index, null);
  assert.equal(resolved.requires_human_intervention, false);
  assert.equal(resolved.requires_admin_confirmation, false);
  assert.equal(core.isSafeUnlinkedAppointment({ ...valid, scope: resolved.scope, association_status: resolved.association_status,
    reference: resolved.order_number, original_text: resolved.original_text, at_local: resolved.at_local }), true);
  const edgeResolved = edgeCore.matchOrderRestrictions(parsed, [{ invoice_number: 'NF-1', order_number: '', order_number_source: 'unknown' }])[0];
  assert.equal(edgeResolved.requires_human_intervention, false);
  assert.equal(edgeResolved.requires_admin_confirmation, false);
});

test('continua bloqueando prazo, restrição não obrigatória, associação já vinculada ou status diferente', () => {
  assert.equal(core.isSafeUnlinkedAppointment({ ...valid, kind: 'deadline' }), false);
  assert.equal(edgeCore.isSafeUnlinkedAppointment({ ...valid, kind: 'deadline' }), false);
  assert.equal(core.isSafeUnlinkedAppointment({ ...valid, required: false }), false);
  assert.equal(core.isSafeUnlinkedAppointment({ ...valid, target_invoice_id: 'invoice-1' }), false);
  assert.equal(core.isSafeUnlinkedAppointment({ ...valid, association_status: 'confirmed' }), false);
  assert.equal(core.isSafeUnlinkedAppointment({ ...valid, scope: 'order' }), false);
});

test('continua bloqueando pedido sem evidência original ou com data/hora inválidas', () => {
  assert.equal(core.isSafeUnlinkedAppointment({ ...valid, original_text: 'Agendamento sem número de pedido' }), false);
  assert.equal(core.isSafeUnlinkedAppointment({ ...valid, reference: '' }), false);
  assert.equal(core.isSafeUnlinkedAppointment({ ...valid, at_local: '2026-02-31T08:00' }), false);
  assert.equal(core.isSafeUnlinkedAppointment({ ...valid, at_local: '2026-12-17T24:00' }), false);
  assert.equal(core.isSafeUnlinkedAppointment({ ...valid, at_local: '' }), false);
});

test('prazo e agendamento sem horário válido continuam exigindo tratamento', () => {
  const invoices = [
    { invoice_number: 'NF-1', order_number: '', order_number_source: 'unknown' },
    { invoice_number: 'NF-2', order_number: '', order_number_source: 'unknown' },
  ];
  const deadline = core.matchOrderRestrictions({ rules: [{ kind: 'deadline', scope: 'all_except_order', required: true,
    order_number: '5214855', original_text: 'Pedido 5214855 — prazo até 18/12/2026 às 18h', date: '2026-12-18', time: '18:00' }] }, invoices)[0];
  assert.equal(deadline.requires_human_intervention, true);
  assert.equal(deadline.requires_admin_confirmation, true);
  const appointment = core.matchOrderRestrictions({ rules: [{ ...valid, order_number: valid.reference, at_local: '', date: '', time: '' }] }, invoices)[0];
  assert.equal(core.isSafeUnlinkedAppointment({ ...valid, at_local: '' }), false);
  assert.equal(appointment.requires_human_intervention, true);
  assert.equal(appointment.requires_admin_confirmation, true);
});

test('interface e Edge Function não associam NF e exigem rota manual_review sem ETA', () => {
  assert.match(ui, /core\.isSafeUnlinkedAppointment\(/);
  assert.match(ui, /Orientação operacional \(sem NF vinculada\)/);
  assert.match(ui, /A associação à NF não é inequívoca\. Agendamento e observação do PDF permanecem como orientação operacional/);
  assert.match(ui, /&&related\.some\(\(rule\)=>!isGuidanceOnlyAppointment\(rule\)\)/);
  assert.match(ui, /nenhuma NF será vinculada automaticamente/i);
  assert.match(edge, /isSafeUnlinkedAppointment\(detailData, item\)/);
  assert.match(edge, /unresolved_appointment_release/);
  assert.match(edge, /estimated_completion_at: null/);
  assert.match(edge, /Não há ETA/);
  assert.match(ui, /unresolvedAppointment\?`<div class=\"gd-alert\">Agendamento do pedido/);
  assert.match(ui, /planned\.warning\|\|planned\.route\?\.metrics\?\.map_warning/);
});

test('ADMIN ativo ignora a matriz no frontend, Edge e gates SQL, sem bypass para perfis não-admin', () => {
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  assert.match(html, /function isActiveAdmin\(\)\{return perfil\?\.perfil==='admin'&&perfil\?\.ativo===true\}/);
  assert.match(html, /data\.perfil==='admin'\?new EffectivePermissionSet\(\)/);
  assert.ok(edge.includes('if (profile.perfil === "admin") {'));
  assert.ok(edge.includes('profile.permission_codes = [];'));
  assert.ok(edge.includes('if (profile?.perfil === "admin" && profile?.ativo === true) return;'));
  assert.match(migration, /u\.perfil = 'admin' AND u\.ativo = true/);
  assert.match(migration, /global_driver_user_has_permission/);
});

test('migration preserva bloqueio de demais pendências e valida marcador/contagem no planejamento e liberação', () => {
  assert.match(migration, /global_manifesto_provisional_appointment_count/);
  assert.match(migration, /v_restriction\.tipo = 'appointment'/);
  assert.match(migration, /v_restriction\.escopo = 'unresolved'/);
  assert.match(migration, /v_restriction\.associacao_status = 'unresolved'/);
  assert.match(migration, /v_restriction\.manifesto_entrega_id IS NULL/);
  assert.match(migration, /AND NOT \(p_rota->>'source' = 'manual_review'/);
  assert.match(migration, /Há restrição obrigatória pendente/);
  assert.match(migration, /REVOKE ALL ON FUNCTION public\.global_manifesto_provisional_appointment_count/);
  assert.match(migration, /coalesce\(v_restriction\.associacao_status,''\) NOT IN/);
  assert.match(migration, /coalesce\(v_restriction\.escopo,''\) <> 'manifesto'/);
});
