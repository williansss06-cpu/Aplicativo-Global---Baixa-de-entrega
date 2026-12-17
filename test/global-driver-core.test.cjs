'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const core = require('../global-driver-core.js');

const sampleObservation = '123 KM - RL TEST-RL - RT TEST-RT - GPX - FIORINO - PEDIDO 9000001 ENTREGA DIA 15/02/27 AS 8HS - ENTREGAR AS DEMAIS ATÉ AS 10:00 - KIT EPI OBRIGATORIO PARA MOTO E AJUDANTE SEMPRE, BOTAS/LUVAS/EPIS.';

function edge(minutes, meters = minutes * 900) {
  return { duration_seconds: `${minutes * 60}s`, distance_meters: meters };
}

function makeMatrix(minutes) {
  return minutes.map((row) => row.map((value) => value === null ? null : edge(value)));
}

function routeInput(overrides = {}) {
  const stops = [
    { id: 'stop-a', address: 'Rua A, Rio de Janeiro/RJ', service_minutes: 15, window_start: '2027-02-15T08:00', window_end: '2027-02-15T08:00' },
    { id: 'stop-b', address: 'Rua B, Rio de Janeiro/RJ', service_minutes: 15, deadline_at: '2027-02-15T10:00' }
  ];
  const minutes = [
    [null, 15, 10],
    [15, null, 10],
    [10, 10, null]
  ];
  return {
    origin: { address: 'Depósito, Rio de Janeiro/RJ' },
    stops,
    matrix: makeMatrix(minutes),
    departureAt: '2027-02-15T07:30',
    duty: { confirmed_by_admin: true, max_shift_minutes: 240, max_continuous_drive_minutes: 0, break_minutes: 0, safety_buffer_minutes: 0 },
    restrictionsResolved: true,
    ...overrides
  };
}

test('observação de referência extrai pedido, agendamento, prazo, veículo e checklist sem reinterpretar códigos opacos', () => {
  const parsed = core.parseOperationalNotes(sampleObservation);
  assert.equal(parsed.order_number, '9000001');
  assert.equal(parsed.appointment_at_local, undefined);
  assert.equal(parsed.deadline_time, '10:00');
  assert.equal(parsed.vehicle_type, 'FIORINO');
  assert.match(parsed.original, /123 KM - RL TEST-RL - RT TEST-RT - GPX/);
  const appointment = parsed.rules.find((rule) => rule.kind === 'appointment');
  const deadline = parsed.rules.find((rule) => rule.kind === 'deadline');
  const equipment = parsed.rules.find((rule) => rule.kind === 'safety_equipment');
  assert.equal(appointment.association_status, 'not_applicable');
  assert.equal(appointment.scope, 'informational');
  assert.equal(appointment.required, false);
  assert.equal(appointment.at_local, undefined);
  assert.equal(appointment.order_number, undefined);
  assert.equal(appointment.invoice_number, undefined);
  assert.equal(deadline.scope, 'all_except_order');
  assert.equal(deadline.time, '10:00');
  assert.deepEqual(equipment.roles, ['motorista', 'ajudante']);
  assert.ok(equipment.items.includes('botas'));
  assert.ok(equipment.items.includes('luvas'));
  assert.equal(parsed.warnings.length, 0);
  assert.equal(parsed.rules.some((rule) => rule.kind === 'vehicle_context_review'), false);
  assert.equal(parsed.requires_admin_confirmation, true);
});

test('recupera itens EPI de regra persistida vazia usando somente a evidência original', () => {
  const legacyRule = { kind: 'safety_equipment', items: [], roles: ['motorista', 'ajudante'], original_text: sampleObservation };
  const restored = core.restoreSafetyEquipmentRule(legacyRule);
  assert.deepEqual(restored.items, ['kit EPI', 'botas', 'luvas', 'EPIs']);
  assert.equal(restored.original_text, sampleObservation);
  assert.deepEqual(core.restoreSafetyEquipmentRule({ kind: 'safety_equipment', items: [] }).items, []);
  assert.equal(core.restoreSafetyEquipmentRule({ kind: 'safety_equipment', items: [] }).original_text, null);
});

test('pedido só aponta para uma NF quando a referência documental é explícita e inequívoca', () => {
  const invoices = [
    { invoice_number: '1304547', order_number: '5208905', order_number_source: 'admin_confirmed' },
    { invoice_number: '237579', order_number: null, order_number_source: 'unknown' }
  ];
  assert.equal(core.findExplicitOrderInvoice('5208905', invoices), null);
  invoices[0].order_number_source = 'document_explicit';
  assert.deepEqual(core.findExplicitOrderInvoice('5208905', invoices), { invoice: invoices[0], index: 0 });
  assert.equal(core.findExplicitOrderInvoice('5208905', invoices, true), null);
  invoices[1].order_number = '5208906';
  invoices[1].order_number_source = 'document_explicit';
  assert.deepEqual(core.findExplicitOrderInvoice('5208905', invoices, true), { invoice: invoices[0], index: 0 });
  invoices.push({ invoice_number: 'another', order_number: '5208905', order_number_source: 'document_explicit' });
  assert.equal(core.findExplicitOrderInvoice('5208905', invoices), null);
  assert.equal(core.findExplicitOrderInvoice('5208905', invoices, true), null);
});

test('agendamento não recebe NF nem exige revisão; prazo explícito segue como restrição', () => {
  const parsed = core.parseOperationalNotes(sampleObservation);
  const rules = core.matchOrderRestrictions(parsed, [
    { invoice_number: '9001001' },
    { invoice_number: '9001002' }
  ]);
  const appointment = rules.find((rule) => rule.kind === 'appointment');
  const deadline = rules.find((rule) => rule.kind === 'deadline');
  assert.equal(appointment.association_status, 'not_applicable');
  assert.equal(appointment.target_index, null);
  assert.deepEqual(appointment.linked_invoice_numbers, []);
  assert.equal(appointment.requires_human_intervention, false);
  assert.equal(appointment.requires_admin_confirmation, false);
  assert.equal(deadline.association_status, 'unresolved');
  assert.equal(deadline.requires_admin_confirmation, true);
});

test('observação do Manifesto 57988 mantém agendamento informativo e prazo ainda sem associação', () => {
  const notes = '- 408 KM - RL 5083 - RT 14 - GP1 - FIORINO - PEDIDO 5208905 ENTREGA DIA 01/12/26 AS 8HS - ENTREGAR AS\nDEMAIS ATÉ AS 10:00 - KIT EPI OBRIGATORIO PARA MOTO E AJUDANTE SEMPRE, BOTAS/LUVAS/EPIS';
  const parsed = core.parseOperationalNotes(notes);
  const rules = core.matchOrderRestrictions(parsed, [
    { invoice_number: '1304547', order_number: null, order_number_source: 'unknown' },
    { invoice_number: '237579', order_number: null, order_number_source: 'unknown' }
  ]);
  const appointment = rules.find((rule) => rule.kind === 'appointment');
  const deadline = rules.find((rule) => rule.kind === 'deadline');
  assert.equal(parsed.appointment_at_local, undefined);
  assert.equal(deadline.date, '2026-12-01');
  assert.equal(deadline.time, '10:00');
  assert.equal(appointment.association_status, 'not_applicable');
  assert.equal(appointment.requires_human_intervention, false);
  assert.equal(appointment.requires_admin_confirmation, false);
  assert.equal(appointment.target_index, null);
  assert.equal(appointment.at_local, undefined);
  assert.equal(deadline.association_status, 'unresolved');
  assert.equal(deadline.requires_human_intervention, true);
  assert.match(deadline.association_reason, /Não foi encontrada uma correspondência documental única/);
  assert.doesNotMatch(deadline.association_reason, /conflitantes ou repetidas/);
});

test('extrai o número 57988 quando o título e o rótulo Nº ficam em linhas espaciais diferentes', () => {
  const lines = [
    { y: 841, text: 'MANIFESTO', items: [{ x: 1009, text: 'MANIFESTO' }] },
    { y: 835, text: 'Estrada Velha Guarulhos-São Miguel, 1971,', items: [{ x: 524, text: 'Estrada Velha Guarulhos-São Miguel, 1971,' }] },
    { y: 823, text: 'Jardim Arapongas', items: [{ x: 588, text: 'Jardim Arapongas' }] },
    { y: 817, text: 'Nº 57988', items: [{ x: 1022, text: 'Nº 57988' }] },
    { y: 810, text: 'CEP: 07210-250 - Guarulhos - SP', items: [{ x: 550, text: 'CEP: 07210-250 - Guarulhos - SP' }] }
  ];
  assert.equal(core.extractManifestHeader(lines).manifest_number, '57988');
});

test('não associa appointment à NF; mantém associação documental somente para prazo', () => {
  const parsed = core.parseOperationalNotes(sampleObservation);
  const rules = core.matchOrderRestrictions(parsed, [
    { invoice_number: '9001001', order_number: '9000001', order_number_source: 'document_explicit' },
    { invoice_number: '9001002', order_number: null, order_number_source: 'unknown' },
    { invoice_number: '9001003', order_number: null, order_number_source: 'unknown' }
  ]);
  const appointment = rules.find((rule) => rule.kind === 'appointment');
  const deadline = rules.find((rule) => rule.kind === 'deadline');
  assert.deepEqual(appointment.linked_invoice_numbers, []);
  assert.equal(appointment.target_index, null);
  assert.equal(appointment.association_status, 'not_applicable');
  assert.equal(appointment.requires_admin_confirmation, false);
  assert.deepEqual(deadline.linked_invoice_numbers, ['9001002', '9001003']);
  assert.equal(deadline.excluded_invoice_number, '9001001');
  assert.equal(deadline.requires_admin_confirmation, false);
  assert.equal(deadline.association_status, 'matched_from_document');
  assert.equal(deadline.target_index, 0);
});

test('número de NF citado na observação não cria vínculo operacional de agendamento', () => {
  const parsed = core.parseOperationalNotes('NF 9001002 ENTREGA DIA 15/02/27 AS 8HS');
  assert.equal(parsed.rules.find((rule) => rule.kind === 'appointment').invoice_number, undefined);
  const rules = core.matchOrderRestrictions(parsed, [
    { invoice_number: '9001001' },
    { invoice_number: '9001002' }
  ]);
  const appointment = rules.find((rule) => rule.kind === 'appointment');
  assert.equal(appointment.target_index, null);
  assert.equal(appointment.association_status, 'not_applicable');
  assert.deepEqual(appointment.linked_invoice_numbers, []);
  assert.equal(appointment.requires_admin_confirmation, false);
});

test('agendamento não se associa contextual ou automaticamente mesmo com NF única', () => {
  const parsed = core.parseOperationalNotes('ENTREGA DIA 15/02/27 AS 8HS');
  const single = core.matchOrderRestrictions(parsed, [{ invoice_number: '9001001' }]).find((rule) => rule.kind === 'appointment');
  const multiple = core.matchOrderRestrictions(parsed, [{ invoice_number: '9001001' }, { invoice_number: '9001002' }]).find((rule) => rule.kind === 'appointment');
  assert.equal(single.association_status, 'not_applicable');
  assert.equal(single.association_basis, null);
  assert.equal(single.target_index, null);
  assert.equal(multiple.association_status, 'not_applicable');
  assert.equal(multiple.target_index, null);
  assert.deepEqual(multiple.linked_invoice_numbers, []);
  assert.equal(multiple.requires_admin_confirmation, false);
});

test('prazo geral identificado é vinculado ao manifesto sem exigir associação a uma NF', () => {
  const parsed = core.parseOperationalNotes('ENTREGA DIA 18/02/27 AS 8H PRAZO LIMITE ATE 17H');
  const deadline = core.matchOrderRestrictions(parsed, [{ invoice_number: '9001001' }, { invoice_number: '9001002' }]).find((rule) => rule.kind === 'deadline');
  assert.equal(deadline.scope, 'manifesto');
  assert.equal(deadline.association_status, 'matched_from_document');
  assert.equal(deadline.association_basis, 'manifest_scope');
  assert.equal(deadline.target_index, null);
});

test('validador backend aceita apenas evidência documental que recompute para o mesmo alvo e escopo', () => {
  const evidence = sampleObservation;
  const deliveries = [
    { invoice_number: '9001001', order_number: '9000001', order_number_source: 'document_explicit' },
    { invoice_number: '9001002', order_number: null, order_number_source: 'unknown' }
  ];
  const appointment = core.matchOrderRestrictions(core.parseOperationalNotes(evidence), deliveries).find((rule) => rule.kind === 'appointment');
  const proof = { tipo: 'appointment', escopo: 'order', target_index: 0, associacao_status: appointment.association_status, association_source: appointment.association_source, association_basis: appointment.association_basis };
  assert.equal(core.documentRestrictionEvidenceMatches(proof, evidence, deliveries), false);
  assert.equal(core.documentRestrictionEvidenceMatches({ ...proof, target_index: 1 }, evidence, deliveries), false);
  assert.equal(core.documentRestrictionEvidenceMatches({ ...proof, association_basis: 'manual_admin_selection' }, evidence, deliveries), false);
  const ambiguous = [...deliveries, { invoice_number: '9001003', order_number: '9000001', order_number_source: 'document_explicit' }];
  assert.equal(core.documentRestrictionEvidenceMatches(proof, evidence, ambiguous), false);
  assert.equal(core.documentRestrictionEvidenceMatches({ ...proof, associacao_status: 'confirmed' }, evidence, deliveries), false);
});

test('validador backend aceita prazo geral somente em escopo manifesto e sem NF alvo', () => {
  const evidence = 'ENTREGA DIA 18/02/27 AS 8H PRAZO LIMITE ATE 17H';
  const deliveries = [{ invoice_number: '9001001' }, { invoice_number: '9001002' }];
  const deadline = core.matchOrderRestrictions(core.parseOperationalNotes(evidence), deliveries).find((rule) => rule.kind === 'deadline');
  const proof = { tipo: 'deadline', escopo: 'manifesto', target_index: null, associacao_status: deadline.association_status, association_source: deadline.association_source, association_basis: deadline.association_basis };
  assert.equal(core.documentRestrictionEvidenceMatches(proof, evidence, deliveries), true);
  assert.equal(core.documentRestrictionEvidenceMatches({ ...proof, escopo: 'all_except_order' }, evidence, deliveries), false);
  assert.equal(core.documentRestrictionEvidenceMatches({ ...proof, target_index: 0 }, evidence, deliveries), false);
});

test('ordem documental ambígua afeta prazo, mas não transforma appointment em gate administrativo', () => {
  const parsed = core.parseOperationalNotes(sampleObservation);
  const rules = core.matchOrderRestrictions(parsed, [
    { invoice_number: '9001001', order_number: '9000001', order_number_source: 'document_explicit' },
    { invoice_number: '9001002', order_number: '9000001', order_number_source: 'document_explicit' }
  ]);
  assert.equal(rules.find((rule) => rule.kind === 'appointment').association_status, 'not_applicable');
  assert.equal(rules.find((rule) => rule.kind === 'appointment').requires_admin_confirmation, false);
  assert.equal(rules.find((rule) => rule.kind === 'deadline').association_status, 'unresolved');
});

test('confirmação de pedido–NF só passa com evento de auditoria que corresponda integralmente ao registro', () => {
  const restriction = {
    id: 'restriction-1', tipo: 'appointment', escopo: 'order', referencia_pedido: '5208905',
    manifesto_entrega_id: 'invoice-row-1', associacao_status: 'confirmed',
    confirmada_por: 'admin-1', confirmada_em: '2026-12-01T11:00:00.000Z'
  };
  const event = {
    evento: 'restriction_association_confirmed', ator_id: 'admin-1', detalhes: {
      restriction_id: 'restriction-1', invoice_id: 'invoice-row-1', kind: 'appointment',
      scope: 'order', order_reference: '5208905', confirmed_at: '2026-12-01T11:00:00.000Z'
    }
  };
  assert.equal(core.restrictionAssociationAudited(restriction, [event]), true);
  assert.equal(core.restrictionAssociationAudited(restriction, []), false);
  assert.equal(core.restrictionAssociationAudited({ ...restriction, associacao_status: 'matched_from_document' }, [event]), false);
  assert.equal(core.restrictionAssociationAudited(restriction, [{ ...event, ator_id: 'different-admin' }]), false);
  assert.equal(core.restrictionAssociationAudited(restriction, [{ ...event, detalhes: { ...event.detalhes, restriction_id: 'other-restriction' } }]), false);
  assert.equal(core.restrictionAssociationAudited(restriction, [{ ...event, detalhes: { ...event.detalhes, invoice_id: 'other-invoice' } }]), false);
  assert.equal(core.restrictionAssociationAudited(restriction, [{ ...event, detalhes: { ...event.detalhes, kind: 'deadline' } }]), false);
  assert.equal(core.restrictionAssociationAudited(restriction, [{ ...event, detalhes: { ...event.detalhes, scope: 'manifesto' } }]), false);
  assert.equal(core.restrictionAssociationAudited(restriction, [{ ...event, detalhes: { ...event.detalhes, order_reference: 'another-order' } }]), false);
  assert.equal(core.restrictionAssociationAudited(restriction, [{ ...event, detalhes: { ...event.detalhes, confirmed_at: '2026-12-01T11:00:01.000Z' } }]), false);
  assert.equal(core.restrictionAssociationAudited({ ...restriction, confirmada_em: 'invalid' }, [event]), false);
});

test('formato de restrição deixa appointment informativo e preserva validação de prazo', () => {
  const appointment = {
    tipo: 'appointment', escopo: 'order', associacao_status: 'confirmed',
    manifesto_entrega_id: 'invoice-row-1', referencia_pedido: '5208905', obrigatoria: true
  };
  const deadline = {
    tipo: 'deadline', escopo: 'all_except_order', associacao_status: 'confirmed',
    manifesto_entrega_id: 'invoice-row-1', referencia_pedido: '5208905', obrigatoria: true
  };
  assert.equal(core.restrictionAssociationShapeValid(appointment), true);
  assert.equal(core.restrictionAssociationShapeValid(deadline), true);
  assert.equal(core.restrictionAssociationShapeValid({ ...appointment, escopo: 'manifesto' }), true);
  assert.equal(core.restrictionAssociationShapeValid({ ...appointment, escopo: 'unresolved' }), true);
  assert.equal(core.restrictionAssociationShapeValid({ ...appointment, associacao_status: 'matched_from_document' }), true);
  assert.equal(core.restrictionAssociationShapeValid({ ...appointment, manifesto_entrega_id: null }), true);
  assert.equal(core.restrictionAssociationShapeValid({ ...appointment, referencia_pedido: '  ' }), true);
  assert.equal(core.restrictionAssociationShapeValid({ ...deadline, escopo: 'order' }), false);
  assert.equal(core.restrictionAssociationShapeValid({ tipo: 'deadline', escopo: 'manifesto', associacao_status: 'matched_from_document', obrigatoria: true }), true);
  assert.equal(core.restrictionAssociationShapeValid({ tipo: 'safety_equipment', escopo: 'manifesto', obrigatoria: true }), true);
  assert.equal(core.restrictionAssociationShapeValid({ ...appointment, obrigatoria: false, escopo: 'unresolved' }), true);
  const confirmed = {
    ...appointment, id: 'restriction-1', confirmada_por: 'admin-1', confirmada_em: '2026-12-01T11:00:00.000Z'
  };
  const event = { evento: 'restriction_association_confirmed', ator_id: 'admin-1', detalhes: {
    restriction_id: 'restriction-1', invoice_id: 'invoice-row-1', kind: 'appointment',
    scope: 'order', order_reference: '5208905', confirmed_at: '2026-12-01T11:00:00.000Z'
  } };
  assert.equal(core.restrictionAssociationAudited(confirmed, [event]), true);
});

test('leitura espacial agrupa linhas por coordenada e mantém a ordem horizontal de colunas', () => {
  const rows = core.groupPdfTextItems([
    { str: 'NF 9001001', transform: [1, 0, 0, 1, 10, 100], width: 60 },
    { str: 'FISIA', transform: [1, 0, 0, 1, 120, 100], width: 40 },
    { str: 'Rua A', transform: [1, 0, 0, 1, 10, 80], width: 30 }
  ]);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].text, 'NF 9001001 FISIA');
  assert.ok(rows[0].items[0].x < rows[0].items[1].x);
});

test('extrai somente NFs precedidas por rótulo explícito', () => {
  assert.deepEqual(core.findExplicitInvoiceNumbers('MANIFESTO 77991; NF 9001001; NF Nº 9001002; 123 KM'), ['9001001', '9001002']);
});

test('endereço da parada no manifesto prevalece sobre o endereço individual da NF', () => {
  const invoice = { address: 'ENDEREÇO CADASTRAL DA NF', city: 'Santos', state: 'RJ' };
  const stop = { endereco: 'AVENIDA NOSSA SENHORA DO SABARÁ, 209 - GOODSTORAGE - VILA SOFIA', cidade: 'São Paulo', uf: 'sp' };
  assert.deepEqual(core.manifestRouteLocation(invoice, stop), {
    address: 'AVENIDA NOSSA SENHORA DO SABARÁ, 209 - GOODSTORAGE - VILA SOFIA', city: 'São Paulo', state: 'SP'
  });
  assert.deepEqual(core.manifestRouteLocation(invoice, { endereco: '', cidade: '', uf: '' }), { address: '', city: '', state: '' });
  assert.deepEqual(core.manifestRouteLocation(invoice, null), { address: 'ENDEREÇO CADASTRAL DA NF', city: 'Santos', state: 'RJ' });
});

test('gera links universais oficiais para Waze e Google Maps com destino por coordenadas válidas', () => {
  const waze = core.externalNavigationUrl('waze', 'Rua A, São Paulo/SP', [-23.55, -46.63]);
  const maps = core.externalNavigationUrl('google_maps', 'Rua A, São Paulo/SP', [-23.55, -46.63]);
  assert.equal(waze, 'https://waze.com/ul?ll=-23.55%2C-46.63&navigate=yes&utm_source=global_driver');
  assert.equal(maps, 'https://www.google.com/maps/dir/?api=1&destination=-23.55%2C-46.63&travelmode=driving');
});

test('links externos usam endereço quando coordenadas são inválidas ou 0,0', () => {
  const address = 'Rua A, 10, Guarulhos/SP';
  assert.equal(core.externalNavigationUrl('waze', address, [0, 0]), `https://waze.com/ul?q=${encodeURIComponent(address)}&navigate=yes&utm_source=global_driver`);
  assert.equal(core.externalNavigationUrl('google_maps', address, [91, 181]), `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(address)}&travelmode=driving`);
  assert.equal(core.externalNavigationUrl('waze', address, ['x', null]), `https://waze.com/ul?q=${encodeURIComponent(address)}&navigate=yes&utm_source=global_driver`);
});

test('links externos não são gerados sem destino nem para provedores desconhecidos', () => {
  assert.equal(core.externalNavigationUrl('waze', '', null), null);
  assert.equal(core.externalNavigationUrl('google_maps', '   ', [0, 0]), null);
  assert.equal(core.externalNavigationUrl('unknown', 'Rua A', [-23.5, -46.6]), null);
});

test('ao recarregar o manifesto, o editor usa a parada vinculada à NF como localização', () => {
  const editor = fs.readFileSync(path.join(__dirname, '..', 'global-driver-manifests.js'), 'utf8');
  assert.match(editor, /core\.manifestRouteLocation\(i,stops\.get\(i\.parada_id\)\)/);
  assert.match(editor, /address:location\.address,city:location\.city,state:location\.state/);
});

test('extrai campos por coluna, separa cidade/endereço e confere os totais impressos', () => {
  const row = (y, values) => ({ y, text: values.map(([, text]) => text).join(' '), items: values.map(([x, text]) => ({ x, text })) });
  const lines = [
    row(550, [[672.9, 'MANIFESTO']]),
    row(533, [[681.3, 'Nº'], [701.5, '55555']]),
    row(477, [[18, 'VEÍCULO'], [67.2, 'MOTORISTA'], [239.3, 'RG'], [321.3, 'TELEFONE'], [403.3, 'CELULAR'], [485.2, 'DATA'], [542.6, 'PREVISÃO PARTIDA']]),
    row(466, [[18, 'ABC1D23'], [67.2, 'MOTORISTA EXEMPLO'], [485.2, '30/11/2026']]),
    row(428, [[15, 'Tipo'], [63.6, 'Número'], [153.5, 'Data'], [243.3, 'Local'], [374.3, 'Endereço'], [505.4, 'Notas Fiscais'], [578.7, 'Volumes'], [620.5, 'Peso real'], [693.8, 'Peso taxado'], [767.2, 'Valor NF']]),
    row(415, [[15, 'Frete'], [63.6, '/700101'], [153.5, '30/11/2026'], [243.3, 'DESTINATÁRIO EXEMPLO UM'], [374.3, 'Rio de Janeiro - RJ'], [545, '1234501'], [606, '2'], [669.9, '10,00'], [739.5, '12,00'], [800.6, '100,00']]),
    row(405, [[243.3, 'COMPLEMENTO'], [374.3, 'RUA A, 10']]),
    row(373, [[15, 'Frete'], [63.6, '/700102'], [153.5, '30/11/2026'], [243.3, 'DESTINATÁRIO EXEMPLO DOIS'], [374.3, 'Rio de Janeiro - RJ'], [548.8, '1234502'], [609.9, '1'], [673.7, '4,00'], [747.2, '5,00'], [806.2, '50,00']]),
    row(363, [[374.3, 'RUA B, 20']]),
    row(340, [[53, '2'], [606, '3'], [669.8, '14,00'], [739.4, '17,00'], [800.4, '150,00']]),
    row(197, [[18, 'OBSERVAÇÕES OPERACIONAIS:'], [427.5, 'OBSERVAÇÕES FISCAIS:']]),
    row(186, [[18, '- FIORINO - PEDIDO 9000001 ENTREGA DIA 15/02/27 AS 8HS - ENTREGAR AS']]),
    row(176, [[18, 'DEMAIS ATÉ AS 10:00 - KIT EPI OBRIGATÓRIO PARA MOTO E AJUDANTE SEMPRE, BOTAS/LUVAS/EPIS']]),
  ];
  const header = core.extractManifestHeader(lines);
  assert.equal(header.manifest_number, '55555');
  assert.equal(header.issue_date, '2026-11-30');
  assert.equal(header.driver_name, 'MOTORISTA EXEMPLO');
  assert.equal(header.vehicle_plate, 'ABC1D23');
  assert.equal(header.invoices.length, 2);
  assert.equal(header.invoices[0].recipient, 'DESTINATÁRIO EXEMPLO UM COMPLEMENTO');
  assert.equal(header.invoices[0].address, 'RUA A, 10');
  assert.deepEqual([header.invoices[0].city, header.invoices[0].state], ['Rio de Janeiro', 'RJ']);
  assert.equal(header.invoices[1].address, 'RUA B, 20');
  assert.deepEqual(header.freight_numbers, [{ invoice_number: '1234501', freight_number: '700101' }, { invoice_number: '1234502', freight_number: '700102' }]);
  assert.deepEqual(header.totals, { invoice_count: 2, volumes: 3, real_weight_kg: 14, taxed_weight_kg: 17, invoice_value: 150 });
  assert.equal(header.totals_match, true);
  assert.equal(header.original_observations, '- FIORINO - PEDIDO 9000001 ENTREGA DIA 15/02/27 AS 8HS - ENTREGAR AS\nDEMAIS ATÉ AS 10:00 - KIT EPI OBRIGATÓRIO PARA MOTO E AJUDANTE SEMPRE, BOTAS/LUVAS/EPIS');
  const parsed = core.parseOperationalNotes(header.original_observations);
  assert.equal(parsed.appointment_at_local, undefined);
  assert.equal(parsed.rules.find((rule) => rule.kind === 'appointment').at_local, undefined);
  assert.equal(parsed.deadline_time, '10:00');
  assert.deepEqual(parsed.rules.find((rule) => rule.kind === 'safety_equipment').roles, ['motorista', 'ajudante']);
  assert.equal(parsed.rules.some((rule) => rule.kind === 'vehicle_context_review'), false);
  assert.equal(parsed.rules.find((rule) => rule.kind === 'appointment').association_status, 'not_applicable');
});

test('manifesto 58528 captura as sete NFs, inclusive números curtos, e concilia os totais', () => {
  const row = (y, values) => ({ y, text: values.map(([, text]) => text).join(' '), items: values.map(([x, text]) => ({ x, text })) });
  const lines = [
    row(428, [[15, 'Tipo'], [63.6, 'Número'], [153.5, 'Data'], [243.3, 'Local'], [374.3, 'Endereço'], [505.4, 'Notas Fiscais'], [578.7, 'Volumes'], [620.5, 'Peso real'], [693.8, 'Peso taxado'], [767.2, 'Valor NF']]),
    row(415, [[15, 'Frete'], [63.6, '/482033'], [153.5, '15/12/2026'], [243.3, 'FISIA COMERCIO DE PRODUTOS ESPORTIVOS'], [374.3, 'São Paulo - SP AVENIDA BRIG FARIA LIMA, 2232'], [545, '1305967'], [606, '1'], [669.9, '1,00'], [739.5, '1,00'], [800.6, '495,00']]),
    row(405, [[243.3, 'COMPLEMENTO'], [374.3, 'LOJA Y10 - JARDIM PAULISTANO']]),
    row(373, [[15, 'Frete'], [63.6, '/482020'], [153.5, '15/12/2026'], [243.3, 'MARIANA BARRETO MENDES'], [374.3, 'São Paulo - SP RUA PROFESSOR JOSE MIZIARA, 61'], [548.8, '238915'], [609.9, '1'], [673.7, '1,00'], [747.2, '1,00'], [806.2, '17,25']]),
    row(363, [[374.3, 'SANTA TERESINHA']]),
    row(340, [[15, 'Frete'], [63.6, '/482027'], [153.5, '15/12/2026'], [243.3, 'MARIANA BARRETO MENDES'], [374.3, 'São Paulo - SP RUA PROFESSOR JOSE MIZIARA, 61'], [548.8, '238916'], [609.9, '1'], [673.7, '1,00'], [747.2, '6,52'], [806.2, '116,99']]),
    row(330, [[374.3, 'SANTA TERESINHA']]),
    row(307, [[15, 'Frete'], [63.6, '/482055'], [153.5, '15/12/2026'], [243.3, 'AGORA COMUNICACAO ESTRATEGICA E RELACOES'], [374.3, 'São Paulo - SP RUA BRUXELAS, 188 - CONJ 06 E 07'], [548.8, '238917'], [609.9, '2'], [673.7, '1,00'], [747.2, '9,20'], [806.2, '827,00']]),
    row(274, [[15, 'Frete'], [63.6, '/482094'], [153.5, '15/12/2026'], [243.3, 'LETICIA STOCKER'], [374.3, 'Barueri - SP Rua Bonnard, 222 - Apto 601 - Alphaville Empresarial'], [560.4, '760'], [609.9, '1'], [673.7, '1,00'], [747.2, '1,00'], [806.2, '1,00']]),
    row(241, [[15, 'Frete'], [63.6, '/482051'], [153.5, '15/12/2026'], [243.3, 'Aliene S. Santos'], [374.3, 'Santana de Parnaiba - SP Alameda Terras Altas, 35 - APTO 102A - Tambore'], [560.4, '753'], [609.9, '1'], [673.7, '1,00'], [747.2, '1,00'], [806.2, '1,00']]),
    row(208, [[15, 'Frete'], [63.6, '/482071'], [153.5, '15/12/2026'], [243.3, 'TAISA GUIMARAES'], [374.3, 'Santana de Parnaiba - SP Alameda Chibaras, 316 - Residencial 10 - Alphaville'], [560.4, '759'], [609.9, '1'], [673.7, '1,00'], [747.2, '1,00'], [806.2, '1,00']]),
    row(175, [[53, '7'], [606, '8'], [669.8, '7,00'], [739.4, '20,72'], [800.4, '1.459,24']]),
    row(130, [[18, 'OBSERVACOES OPERACIONAIS:'], [427.5, 'OBSERVACOES FISCAIS:']]),
  ];
  const header = core.extractManifestHeader(lines);
  assert.deepEqual(header.invoices.map((invoice) => invoice.invoice_number), ['1305967', '238915', '238916', '238917', '760', '753', '759']);
  assert.equal(header.invoices.length, 7);
  assert.equal(header.printed_totals.invoice_count, 7);
  assert.equal(header.totals_match, true);
});

test('OCR de PDF escaneado extrai a NF como candidata e preserva observações para conferência', () => {
  const text = [
    'MUNDIAL LOGISTICA INTEGRADA LTDA MAN | FESTO',
    'N° 55555',
    'ISO4F48 MOTORISTA TESTE 12345678 11999999999',
    'Frete 7654321 14/12/2026 DESTINATARIO TESTE Itu - SP 9001234 2 12,50 15,25 100,00',
    'AVENIDA TESTE, 10 - JARDIM',
    'OLIVEIRA',
    'OBSERVAÇÕES OPERACIONAIS: OBSERVAÇÕES FISCAIS:',
    '- PEDIDO 9000001 ENTREGA DIA 15/12/26 AS 8HS - KIT EPI OBRIGATÓRIO',
    'https://example.invalid/manifest'
  ].join('\n');
  const header = core.extractOcrManifestHeader(text);
  assert.equal(header.manifest_number, '55555');
  assert.equal(header.issue_date, '2026-12-14');
  assert.equal(header.driver_name, 'MOTORISTA TESTE');
  assert.equal(header.vehicle_plate, 'ISO4F48');
  assert.equal(header.invoices.length, 1);
  assert.equal(header.invoices[0].invoice_number, '9001234');
  assert.equal(header.invoices[0].freight_number, '7654321');
  assert.equal(header.invoices[0].recipient, 'DESTINATARIO TESTE');
  assert.equal(header.invoices[0].address, 'AVENIDA TESTE, 10 - JARDIM OLIVEIRA');
  assert.deepEqual([header.invoices[0].city, header.invoices[0].state], ['Itu', 'SP']);
  assert.equal(header.invoices[0].volumes, 2);
  assert.deepEqual([header.invoices[0].real_weight_kg, header.invoices[0].taxed_weight_kg, header.invoices[0].invoice_value], [12.5, 15.25, 100]);
  assert.equal(header.invoices[0].confidence, 'ocr_candidate');
  assert.equal(header.invoices[0].needs_manual_confirmation, true);
  assert.match(header.original_observations, /PEDIDO 9000001/);
  assert.match(header.warnings.join(' '), /OCR/);
  assert.equal(header.totals_match, null);
});

test('converte horário local do negócio para UTC sem depender do fuso do computador', () => {
  assert.equal(core.businessEpoch('2027-02-15T08:00'), Date.parse('2027-02-15T11:00:00Z'));
});

test('gera uma sequência que atende o compromisso das 08h e conclui a outra parada até 10h', () => {
  const result = core.solveRoute(routeInput());
  assert.equal(result.feasible, true);
  assert.deepEqual(result.sequence, ['stop-b', 'stop-a']);
  assert.equal(result.arrivals[0].service_start_at, '2027-02-15T10:40:00.000Z');
  assert.equal(result.arrivals[1].completion_at, '2027-02-15T11:20:00.000Z');
});

test('margem explícita por trecho atrasa previsões sem criar janela de appointment ou alterar distância', () => {
  const input = routeInput({ sequence: ['stop-a', 'stop-b'] });
  const withoutBuffer = core.evaluateSequence(input);
  const withBuffer = core.evaluateSequence({
    ...input,
    duty: { ...input.duty, safety_buffer_minutes: 20 }
  });
  assert.equal(withoutBuffer.feasible, true);
  assert.equal(withBuffer.feasible, true);
  assert.deepEqual(withBuffer.violations, []);
  assert.equal(withBuffer.arrivals[0].arrival_at, '2027-02-15T11:05:00.000Z');
  assert.equal(withBuffer.arrivals[1].completion_at, '2027-02-15T12:05:00.000Z');
  assert.equal(withBuffer.distance_meters, withoutBuffer.distance_meters);
  assert.equal(withBuffer.legs[0].duration_seconds, withoutBuffer.legs[0].duration_seconds);
  assert.equal(withBuffer.legs[0].safety_buffer_seconds, 1200);
});

test('margem não conta como direção contínua efetiva no solver nem na sequência fixa', () => {
  const input = {
    origin: { address: 'Depósito, Rio de Janeiro/RJ' },
    stops: [{ id: 'only-stop', address: 'Rua A, Rio de Janeiro/RJ', service_minutes: 0 }],
    matrix: makeMatrix([[null, 10], [10, null]]),
    departureAt: '2027-02-15T07:30',
    duty: { confirmed_by_admin: true, max_shift_minutes: 60, max_continuous_drive_minutes: 10, break_minutes: 0, safety_buffer_minutes: 20 },
    restrictionsResolved: true
  };
  const solved = core.solveRoute(input);
  const evaluated = core.evaluateSequence({ ...input, sequence: ['only-stop'] });
  for (const result of [solved, evaluated]) {
    assert.equal(result.feasible, true);
    assert.equal(result.arrivals[0].arrival_at, '2027-02-15T11:00:00.000Z');
    assert.equal(result.legs[0].duration_seconds, 600);
    assert.equal(result.legs[0].safety_buffer_seconds, 1200);
  }
});

test('margem ausente permanece zero para manifestos antigos e valores explícitos inválidos bloqueiam', () => {
  const legacy = routeInput();
  delete legacy.duty.safety_buffer_minutes;
  assert.equal(core.solveRoute(legacy).feasible, true);
  for (const value of [-1, 1441, null, '5', Infinity]) {
    const invalid = routeInput({ duty: { ...routeInput().duty, safety_buffer_minutes: value } });
    const result = core.solveRoute(invalid);
    assert.equal(result.blocked, true, `deveria rejeitar safety_buffer_minutes=${String(value)}`);
    assert.ok(result.blockers.some((message) => message.includes('margem de segurança')));
  }
});

test('cópias do core no navegador e na função Edge são byte a byte idênticas', () => {
  const browserCore = fs.readFileSync(path.join(__dirname, '..', 'global-driver-core.js'));
  const edgeCore = fs.readFileSync(path.join(__dirname, '..', 'supabase', 'functions', 'global-manifestos', 'global-driver-core.js'));
  assert.deepEqual(edgeCore, browserCore);
});

test('bloqueia liberação quando uma associação obrigatória está pendente', () => {
  const result = core.solveRoute(routeInput({ restrictionsResolved: false }));
  assert.equal(result.feasible, false);
  assert.equal(result.blocked, true);
  assert.match(result.blockers.join(' '), /restrições operacionais obrigatórias pendentes/);
});

test('bloqueia rota sem jornada explicitamente confirmada e sem tempo de atendimento', () => {
  const input = routeInput({ duty: { max_shift_minutes: 240, max_continuous_drive_minutes: 0, break_minutes: 0, safety_buffer_minutes: 0 } });
  input.stops[0].service_minutes = undefined;
  const result = core.solveRoute(input);
  assert.equal(result.blocked, true);
  assert.ok(result.blockers.some((item) => item.includes('Confirme os limites de jornada')));
  assert.ok(result.blockers.some((item) => item.includes('tempo de atendimento')));
});

test('descanso só é inserido em parada marcada como local permitido', () => {
  const input = routeInput({
    stops: [
      { id: 'a', address: 'Rua A', service_minutes: 0, rest_allowed: true },
      { id: 'b', address: 'Rua B', service_minutes: 0 }
    ],
    matrix: makeMatrix([[null, 10, 10], [10, null, 10], [10, 10, null]]),
    duty: { confirmed_by_admin: true, max_shift_minutes: 120, max_continuous_drive_minutes: 15, break_minutes: 15, safety_buffer_minutes: 0 }
  });
  const result = core.solveRoute(input);
  assert.equal(result.feasible, true);
  assert.equal(result.pauses.length, 1);
  input.stops[0].rest_allowed = false;
  const blocked = core.solveRoute(input);
  assert.equal(blocked.feasible, false);
});

test('bloqueia trecho individual maior que a direção contínua máxima mesmo se a origem permitir descanso', () => {
  const input = routeInput({
    origin: { address: 'Depósito, Rio de Janeiro/RJ', rest_allowed: true },
    stops: [
      { id: 'a', address: 'Rua A', service_minutes: 0, rest_allowed: true },
      { id: 'b', address: 'Rua B', service_minutes: 0, rest_allowed: true }
    ],
    matrix: makeMatrix([[null, 60, 60], [60, null, 10], [60, 10, null]]),
    duty: { confirmed_by_admin: true, max_shift_minutes: 240, max_continuous_drive_minutes: 30, break_minutes: 30, safety_buffer_minutes: 0 }
  });
  assert.equal(core.solveRoute(input).feasible, false);
  const fixed = core.evaluateSequence({ ...input, sequence: ['a', 'b'] });
  assert.equal(fixed.feasible, false);
  assert.ok(fixed.violations.some((item) => item.kind === 'rest_not_available' && /trecho.*excede sozinho/i.test(item.message)));
});

test('ignora janela de appointment, mas mantém validação de arestas da rota escolhida', () => {
  const inverted = routeInput();
  inverted.stops[0].window_start = '2027-02-15T09:00';
  inverted.stops[0].window_end = '2027-02-15T08:00';
  assert.equal(core.solveRoute(inverted).feasible, true);
  const missingEdge = routeInput({ departureAt: '2027-02-15T07:00' });
  missingEdge.matrix[0][1] = null;
  const result = core.solveRoute(missingEdge);
  assert.equal(result.feasible, true);
  assert.deepEqual(result.sequence, ['stop-b', 'stop-a']);
});

test('parseia diagnóstico Google por trecho sem incluir endereços e mantém arestas ausentes explícitas', () => {
  const parsed = core.routeMatrixFromElements(2, [
    { originIndex: 0, destinationIndex: 1, status: { code: 0 }, condition: 'ROUTE_EXISTS', distanceMeters: 1250, duration: '120s' },
    { originIndex: 1, destinationIndex: 0, status: { code: 7 }, condition: 'ROUTE_NOT_FOUND' }
  ]);
  assert.equal(parsed.matrix[0][1].distance_meters, 1250);
  assert.equal(parsed.matrix[1][0], null);
  assert.equal(parsed.diagnostics.expected_pairs, 2);
  assert.equal(parsed.diagnostics.unavailable_pairs, 1);
  assert.equal(parsed.diagnostics.status_counts['0'], 1);
  assert.equal(parsed.diagnostics.status_counts['7'], 1);
  assert.deepEqual(parsed.diagnostics.unavailable_samples, [{ origin_index: 1, destination_index: 0 }]);
  assert.equal(JSON.stringify(parsed.diagnostics).includes('address'), false);
});

test('ordena provisionalmente por prazo e ordem original, sem usar appointment nem criar ETAs', () => {
  const sequence = core.provisionalSequence([
    { id: 'free', sequence: 1 },
    { id: 'late', sequence: 2, window_start: '2027-02-15T10:00' },
    { id: 'early', sequence: 3, window_start: '2027-02-15T08:00' },
    { id: 'deadline', sequence: 4, deadline_at: '2027-02-15T09:00' }
  ]);
  assert.deepEqual(sequence, ['deadline', 'free', 'late', 'early']);
  assert.equal(Object.hasOwn(sequence, 'arrivals'), false);
});

test('reordenação exige exatamente as mesmas paradas e mantém concluídas na posição original', () => {
  assert.equal(core.evaluateReorder(['done', 'a', 'b'], ['done', 'b', 'a'], ['done']).ok, true);
  const movedCompleted = core.evaluateReorder(['done', 'a', 'b'], ['a', 'done', 'b'], ['done']);
  assert.equal(movedCompleted.ok, false);
  const omitted = core.evaluateReorder(['a', 'b'], ['a'], []);
  assert.equal(omitted.ok, false);
});

test('avalia exatamente a sequência proposta sem aplicar janelas de appointment', () => {
  const input = routeInput();
  const safe = core.evaluateSequence({ ...input, sequence: ['stop-a', 'stop-b'] });
  assert.equal(safe.feasible, true);
  assert.deepEqual(safe.sequence, ['stop-a', 'stop-b']);
  const reordered = core.evaluateSequence({ ...input, sequence: ['stop-b', 'stop-a'] });
  assert.equal(reordered.feasible, true);
  assert.deepEqual(reordered.violations, []);
});

test('avaliação fixa mantém as entregas e não presume que uma matriz ausente seja segura', () => {
  const input = routeInput({ sequence: ['stop-a', 'stop-b'] });
  input.matrix[0][1] = null;
  const result = core.evaluateSequence(input);
  assert.equal(result.feasible, false);
  assert.equal(result.blocked, true);
  assert.match(result.blockers.join(' '), /matriz incompleta|Deslocamento indisponível/);
});

test('deduplica documentos somente por SHA-256 válido', () => {
  const hash = 'a'.repeat(64);
  assert.equal(core.duplicateByHash([{ source_sha256: hash }], hash.toUpperCase()), true);
  assert.equal(core.duplicateByHash([{ source_sha256: 'not-a-hash' }], 'not-a-hash'), false);
});

test('GPS para reordenação exige ciência de estacionamento, velocidade conhecida, precisão e atualização', () => {
  const now = Date.parse('2027-02-15T12:00:00.000Z');
  const location = { latitude: -22.9, longitude: -43.2, accuracy_m: 8, speed_mps: 0, captured_at: new Date(now - 1000).toISOString() };
  assert.equal(core.validateParkedLocation(location, true, now).ok, true);
  assert.equal(core.validateParkedLocation(location, false, now).status, 400);
  assert.equal(core.validateParkedLocation({ ...location, speed_mps: null }, true, now).ok, false);
  assert.equal(core.validateParkedLocation({ ...location, speed_mps: 0.6 }, true, now).ok, false);
  assert.equal(core.validateParkedLocation({ ...location, speed_mps: 2 }, true, now).ok, false);
  assert.equal(core.validateParkedLocation({ ...location, accuracy_m: 26 }, true, now).ok, false);
  assert.equal(core.validateParkedLocation({ ...location, accuracy_m: 101 }, true, now).ok, false);
  assert.equal(core.validateParkedLocation({ ...location, captured_at: new Date(now - 60000).toISOString() }, true, now).ok, false);
  assert.equal(core.validateParkedLocation({ ...location, captured_at: new Date(now + 1000).toISOString() }, true, now).ok, false);
});

test('rota fixa ignora appointment mas preserva a sequência explícita', () => {
  const input = routeInput({ sequence: ['stop-b', 'stop-a'] });
  const result = core.evaluateSequence(input);
  assert.equal(result.feasible, true);
  assert.deepEqual(result.violations, []);
  assert.deepEqual(result.sequence, ['stop-b', 'stop-a']);
});

test('prazo limite continua bloqueando sequências que não conseguem cumprir o SLA', () => {
  const input = routeInput({
    stops: [{ id: 'deadline-stop', address: 'Rua A, Rio de Janeiro/RJ', service_minutes: 0, deadline_at: '2027-02-15T07:00' }],
    matrix: makeMatrix([[null, 10], [10, null]])
  });
  const result = core.solveRoute(input);
  assert.equal(result.feasible, false);
  assert.match(result.blockers.join(' '), /Nenhuma sequência respeita simultaneamente.*prazos/);
});

test('monta uma viagem por paradas, conta NFs separadamente e remove entregas vinculadas do bloco avulso', () => {
  const detail = {
    manifest: { id: 'manifest-1', numero_manifesto: '58157', status: 'in_progress' },
    routes: [{ status: 'active', sequencia: ['stop-b', 'stop-a', 'stop-b'] }],
    stops: [
      { id: 'stop-a', sequencia: 1, destinatario: 'Alberto', endereco: 'Rua A' },
      { id: 'stop-b', sequencia: 2, destinatario: 'Bruno', endereco: 'Rua B' },
      { id: 'stop-c', sequencia: 3, destinatario: 'Carla', endereco: 'Rua C' }
    ],
    invoices: [
      { id: 'i1', entrega_id: 'd1', parada_id: 'stop-a', numero_nf: '237966', delivery_status: 'entregue' },
      { id: 'i2', entrega_id: 'd2', parada_id: 'stop-b', numero_nf: '237470', delivery_status: 'pendente' },
      { id: 'i3', entrega_id: 'd3', parada_id: 'stop-b', numero_nf: '237473', delivery_status: 'pendente' },
      { id: 'i3', entrega_id: 'd3', parada_id: 'stop-b', numero_nf: '237473', delivery_status: 'pendente' }
    ]
  };
  const view = core.buildDriverTripView([detail], [
    { id: 'd1', numero_nf: '237966' }, { id: 'd2', numero_nf: '237470' },
    { id: 'd3', numero_nf: '237473' }, { id: 'standalone', numero_nf: 'AVULSA' }
  ]);
  const trip = view.trips[0];
  assert.deepEqual(trip.stops.map((item) => item.stop.id), ['stop-b', 'stop-a', 'stop-c']);
  assert.deepEqual(trip.stops[0].invoices.map((invoice) => invoice.numero_nf), ['237470', '237473']);
  assert.equal(trip.totalInvoices, 3);
  assert.equal(trip.totalStops, 2);
  assert.equal(trip.completedInvoices, 1);
  assert.equal(trip.currentStop.stop.id, 'stop-b');
  assert.equal(trip.currentStopNumber, 1);
  assert.equal(trip.currentInvoice.entrega_id, 'd2');
  assert.equal(trip.progressPercent, 33);
  assert.deepEqual(view.standaloneDeliveries.map((delivery) => delivery.id), ['standalone']);
});

test('NF vinculada a manifesto concluído com tentativa malsucedida continua deduplicada como entrega avulsa', () => {
  const detail = {
    manifest: { id: 'manifest-completed', numero_manifesto: '58157', status: 'completed' },
    routes: [{ status: 'active', sequencia: ['stop-a'] }],
    stops: [{ id: 'stop-a', sequencia: 1 }],
    invoices: [
      { id: 'invoice-failed', entrega_id: 'delivery-failed', parada_id: 'stop-a', numero_nf: '237966', delivery_status: 'pendente', attempt_failed: true }
    ]
  };
  const view = core.buildDriverTripView([detail], [
    { id: 'delivery-failed', numero_nf: '237966' },
    { id: 'standalone', numero_nf: 'AVULSA' }
  ]);
  assert.equal(view.trips.length, 1);
  assert.equal(view.trips[0].currentInvoice, null);
  assert.deepEqual(view.standaloneDeliveries.map((delivery) => delivery.id), ['standalone']);
  assert.ok(view.linkedDeliveryIds.has('delivery-failed'));
});

test('múltiplas NFs vinculadas à mesma parada contam como uma parada e só avançam quando todas forem resolvidas', () => {
  const detail = {
    manifest: { id: 'manifest-2', numero_manifesto: '58157', status: 'in_progress' },
    routes: [{ status: 'active', sequencia: ['stop-bruno', 'stop-alberto'] }],
    stops: [
      { id: 'stop-bruno', sequencia: 1 },
      { id: 'stop-alberto', sequencia: 2 }
    ],
    invoices: [
      { id: 'i1', entrega_id: 'd1', parada_id: 'stop-bruno', numero_nf: '237470', delivery_status: 'entregue' },
      { id: 'i2', entrega_id: 'd2', parada_id: 'stop-bruno', numero_nf: '237473', delivery_status: 'pendente' },
      { id: 'i3', entrega_id: 'd3', parada_id: 'stop-alberto', numero_nf: '237966', delivery_status: 'pendente' }
    ]
  };
  const [trip] = core.buildDriverTripView([detail], []).trips;
  assert.equal(trip.totalInvoices, 3);
  assert.equal(trip.totalStops, 2);
  assert.equal(trip.currentStopNumber, 1);
  assert.equal(trip.currentInvoice.numero_nf, '237473');
});

test('agrupa automaticamente NFs com destinatário/endereço normalizados e tempo de atendimento compatível', () => {
  const invoices = [
    { invoice_number: '237470', recipient: 'Bruno Medeiros', address: 'Rua A, 100', city: 'Guarulhos', state: 'SP', service_minutes: 15 },
    { invoice_number: '237473', recipient: 'BRUNO  MEDEIROS', address: 'RUA A 100', city: 'Guarulhos', state: 'sp', service_minutes: 15 },
    { invoice_number: '237966', recipient: 'Alberto de Marchi Carvalho', address: 'Rua B, 4', city: 'Guarulhos', state: 'SP', service_minutes: 15 }
  ];
  assert.deepEqual(core.suggestCompatibleStopGroups(invoices, []).groups, [[0, 1]]);
});

test('appointment conflitante não impede agrupamento; instruções explícitas para separar continuam respeitadas', () => {
  const invoices = [
    { recipient: 'Bruno Medeiros', address: 'Rua A, 100', city: 'Guarulhos', state: 'SP', service_minutes: 15 },
    { recipient: 'Bruno Medeiros', address: 'Rua A, 100', city: 'Guarulhos', state: 'SP', service_minutes: 15 }
  ];
  const rule = (kind, target_index, time, scope = 'order') => ({ kind, target_index, scope, required: true, association_status: 'confirmed', date: '2027-02-15', time });
  const conflictingAppointments = [rule('appointment', 0, '08:00'), rule('appointment', 1, '09:00')];
  assert.deepEqual(core.suggestCompatibleStopGroups(invoices, conflictingAppointments).groups, [[0, 1]]);
  const incompatibleDeadline = [rule('appointment', 0, '08:00'), rule('deadline', 0, '07:00', 'all_except_order')];
  assert.deepEqual(core.suggestCompatibleStopGroups(invoices, incompatibleDeadline).groups, [[0, 1]]);
  assert.deepEqual(core.suggestCompatibleStopGroups(invoices, [{ ...rule('appointment', 0, '08:00'), original_text: 'RECEBIMENTO EM HORÁRIOS SEPARADOS' }]).groups, []);
  assert.deepEqual(core.suggestCompatibleStopGroups(invoices, [{ ...rule('appointment', 0, '08:00'), original_text: 'NÃO AGRUPAR' }]).groups, []);
});
