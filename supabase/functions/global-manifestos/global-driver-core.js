(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.GlobalDriverCore = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const fold = (value) => String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase();
  const clean = (value) => String(value || '').replace(/\s+/g, ' ').trim();
  function manifestRouteLocation(invoice, stop) {
    const manifestStop = stop && typeof stop === 'object' ? stop : null;
    const address = manifestStop ? (manifestStop.address ?? manifestStop.endereco) : (invoice?.address ?? invoice?.endereco);
    const city = manifestStop ? (manifestStop.city ?? manifestStop.cidade) : (invoice?.city ?? invoice?.cidade);
    const state = manifestStop ? (manifestStop.state ?? manifestStop.uf) : (invoice?.state ?? invoice?.uf);
    return { address: clean(address), city: clean(city), state: clean(state).toUpperCase() };
  }
  function externalNavigationUrl(provider, destination, coordinates) {
    const target = clean(destination);
    const point = Array.isArray(coordinates) && coordinates.length >= 2
      ? [Number(coordinates[0]), Number(coordinates[1])]
      : null;
    const validPoint = point && point.every(Number.isFinite)
      && point[0] >= -90 && point[0] <= 90 && point[1] >= -180 && point[1] <= 180
      && !(point[0] === 0 && point[1] === 0);
    if (provider === 'waze') {
      if (validPoint) return `https://waze.com/ul?ll=${encodeURIComponent(`${point[0]},${point[1]}`)}&navigate=yes&utm_source=global_driver`;
      return target ? `https://waze.com/ul?q=${encodeURIComponent(target)}&navigate=yes&utm_source=global_driver` : null;
    }
    if (provider === 'google_maps') {
      const query = validPoint ? `${point[0]},${point[1]}` : target;
      return query ? `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(query)}&travelmode=driving` : null;
    }
    return null;
  }
  const preserveLines = (value) => String(value || '').replace(/\r\n?/g, '\n').split('\n').map((line) => line.replace(/[\t ]+/g, ' ').trim()).join('\n').trim();
  const pad = (n) => String(n).padStart(2, '0');

  function businessEpoch(value) {
    if (typeof value !== 'string') return NaN;
    if (/(?:Z|[+-]\d{2}:?\d{2})$/i.test(value)) return Date.parse(value);
    const match = value.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/);
    if (!match) return Date.parse(value);
    const [year, month, day, hour, minute] = match.slice(1, 6).map(Number);
    const second = Number(match[6] || 0);
    const naiveUtc = Date.UTC(year, month - 1, day, hour, minute, second);
    try {
      const parts = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23'
      }).formatToParts(new Date(naiveUtc));
      const fields = Object.fromEntries(parts.filter((part) => part.type !== 'literal').map((part) => [part.type, Number(part.value)]));
      const representedUtc = Date.UTC(fields.year, fields.month - 1, fields.day, fields.hour, fields.minute, fields.second);
      return naiveUtc - (representedUtc - naiveUtc);
    } catch (_) {
      return NaN;
    }
  }

  function isSafeUnlinkedAppointment(input) {
    const item = input && typeof input === 'object' ? input : {};
    if (item.required !== true || item.kind !== 'appointment' || item.scope !== 'unresolved' ||
        item.association_status !== 'unresolved' || item.manifesto_entrega_id || item.target_invoice_id) return false;
    const reference = clean(item.reference);
    const evidence = clean(item.original_text);
    const atLocal = String(item.at_local || (item.date && item.time ? `${item.date}T${item.time}` : ''));
    const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(atLocal);
    if (!reference || !evidence || !evidence.toLocaleLowerCase('pt-BR').includes(reference.toLocaleLowerCase('pt-BR')) || !match) return false;
    const [year, month, day, hour, minute, second] = match.slice(1).map((part) => Number(part || 0));
    if (!validTime(hour, minute)) return false;
    const calendarDate = new Date(Date.UTC(year, month - 1, day));
    if (calendarDate.getUTCFullYear() !== year || calendarDate.getUTCMonth() !== month - 1 || calendarDate.getUTCDate() !== day) return false;
    return Number.isFinite(businessEpoch(atLocal)) && second >= 0 && second <= 59;
  }

  function validTime(hour, minute = 0) {
    if (!Number.isInteger(hour) || !Number.isInteger(minute) || hour < 0 || hour > 23 || minute < 0 || minute > 59) return null;
    return `${pad(hour)}:${pad(minute)}`;
  }

  function parseDateTime(day, month, year, hour, minute = 0) {
    const yy = Number(year);
    const yyyy = yy < 100 ? 2000 + yy : yy;
    const dd = Number(day), mm = Number(month);
    const time = validTime(Number(hour), Number(minute));
    if (!time) return null;
    const test = new Date(Date.UTC(yyyy, mm - 1, dd));
    if (test.getUTCFullYear() !== yyyy || test.getUTCMonth() !== mm - 1 || test.getUTCDate() !== dd) return null;
    return `${yyyy}-${pad(mm)}-${pad(dd)}T${time}`;
  }

  function parseOperationalNotes(raw) {
    const original = preserveLines(raw);
    const text = fold(clean(original));
    const warnings = [];
    const rules = [];
    const orderMatches = [...text.matchAll(/\bPEDIDO\s*(?:N(?:UMERO|º|°|O)?\s*)?[:#-]?\s*([A-Z0-9-]{3,30})\b/g)];
    const orderNumber = orderMatches.length === 1 ? orderMatches[0][1] : null;
    if (orderMatches.length > 1) warnings.push('Mais de um pedido foi detectado na observação; a associação precisa de revisão para evitar vínculo incorreto.');
    const invoiceMatches = [...text.matchAll(/\b(?:NF|NOTA\s+FISCAL)\s*(?:N(?:UMERO|º|°|O)?\s*)?[:#-]?\s*(\d{1,12})\b/g)];
    const invoiceNumbers = [...new Set(invoiceMatches.map((match) => match[1]))];
    const invoiceNumber = invoiceNumbers.length === 1 ? invoiceNumbers[0] : null;
    if (invoiceNumbers.length > 1) warnings.push('Mais de uma NF foi mencionada na observação; o compromisso precisa de revisão para evitar associação incorreta.');

    const appointment = text.match(/ENTREGA(?:R)?\s+(?:DIA\s+)?(\d{1,2})\/(\d{1,2})\/(\d{2,4})\s+AS\s+(\d{1,2})(?:\s*H(?:S|RS?)?|\s*:\s*(\d{2}))?/);
    let appointmentAt = null;
    if (appointment) {
      appointmentAt = parseDateTime(appointment[1], appointment[2], appointment[3], appointment[4], appointment[5] || 0);
      if (appointmentAt) {
        rules.push({ kind: 'appointment', scope: orderNumber || invoiceNumber ? 'order' : 'unresolved', order_number: orderNumber, invoice_number: invoiceNumber, at_local: appointmentAt, required: true, association_status: 'unresolved', original_text: original });
      } else warnings.push('A data ou hora do agendamento não pôde ser validada.');
    }

    const remainingMatch = text.match(/\bDEMAIS\b.{0,60}?\b(?:ATE|AS)\s+(?:AS\s+)?(\d{1,2})(?:\s*H(?:S|RS?)?|\s*:\s*(\d{2}))/);
    const generalDeadline = text.match(/\bPRAZO\s+(?:MAXIMO|LIMITE)(?:\s+ATE)?\s*(\d{1,2})(?:\s*H(?:S|RS?)?|\s*:\s*(\d{2}))/);
    const deadlineMatch = remainingMatch || generalDeadline;
    const isRemainingDeadline = !!remainingMatch;
    if (deadlineMatch && isRemainingDeadline) {
      const time = validTime(Number(deadlineMatch[1]), Number(deadlineMatch[2] || 0));
      const contextualDate = appointmentAt ? appointmentAt.slice(0, 10) : null;
      rules.push({ kind: 'deadline', scope: orderNumber || invoiceNumber ? 'all_except_order' : 'unresolved', excluded_order_number: orderNumber, invoice_number: invoiceNumber, date: contextualDate, date_basis: contextualDate ? 'same_manifest_context' : 'not_specified', time, required: true, association_status: 'unresolved', original_text: original });
      if (!contextualDate) warnings.push('O prazo das demais entregas não tem data explícita; informe a data antes de liberar.');
    } else if (deadlineMatch) {
      const date = appointmentAt ? appointmentAt.slice(0, 10) : null;
      const time = validTime(Number(deadlineMatch[1]), Number(deadlineMatch[2] || 0));
      rules.push({ kind: 'deadline', scope: 'manifesto', date, time, required: true, association_status: 'matched_from_document', association_source: 'document', association_basis: 'manifest_scope', original_text: original });
      if (!date) warnings.push('O prazo foi identificado, mas a data não consta nas observações; informe a data para que o roteirizador aplique o SLA.');
    }

    const vehicle = text.match(/\b(FIORINO|VAN|VUC|CAMINHAO|CAMINHÃO|CARRETA|MOTO|MOTOCICLETA)\b/);
    const explicitVehicle = vehicle ? vehicle[1] : null;
    const ppeWords = [];
    if (/\bKIT\s+EPI\b/.test(text)) ppeWords.push('kit EPI');
    if (/\bBOTAS?\b/.test(text)) ppeWords.push('botas');
    if (/\bLUVAS?\b/.test(text)) ppeWords.push('luvas');
    if (/\bEPIS?\b|\bEPI\b/.test(text)) ppeWords.push('EPIs');
    const ppeRequired = ppeWords.length > 0 && /\bOBRIGATORI[AO]S?\b|\bSEMPRE\b|\bNECESSARI[AO]S?\b/.test(text);
    if (ppeRequired) {
      rules.push({ kind: 'safety_equipment', scope: 'manifesto', required: true, roles: ['motorista', 'ajudante'], items: [...new Set(ppeWords)], association_status: 'confirmed', original_text: original });
    }
    const explicitMotorcycleConstraint = /\b(?:VEICULO|CIRCULACAO|CIRCULAR|ACESSO|RESTRICAO)\b.{0,40}\b(?:MOTO|MOTOCICLETA)\b|\b(?:MOTO|MOTOCICLETA)\b.{0,40}\b(?:PROIBID[AO]S?|NAO\s+PERMITID[AO]S?)\b/.test(text);
    if (explicitMotorcycleConstraint && explicitVehicle && explicitVehicle !== 'MOTO' && explicitVehicle !== 'MOTOCICLETA' && ppeRequired) {
      warnings.push('A observação menciona moto e também informa outro veículo; confirme o alcance do requisito de EPI para esta viagem.');
      rules.push({ kind: 'vehicle_context_review', scope: 'manifesto', required: true, association_status: 'needs_review', original_text: original });
    }
    const vehicleType = explicitVehicle && !['MOTO', 'MOTOCICLETA'].includes(explicitVehicle) ? explicitVehicle : null;
    const extra = text.match(/\b(?:FRETE|N(?:UMERO|º|°|O)?\s+DO\s+FRETE)\s*[:#-]?\s*([A-Z0-9-]{2,30})/);

    return {
      original,
      order_number: orderNumber,
      appointment_at_local: appointmentAt,
      deadline_time: deadlineMatch ? validTime(Number(deadlineMatch[1]), Number(deadlineMatch[2] || 0)) : null,
      vehicle_type: vehicleType,
      freight_number: extra ? extra[1] : null,
      rules,
      warnings,
      requires_human_intervention: rules.some((r) => ['unresolved', 'needs_review'].includes(r.association_status)) || rules.some((r) => ['appointment', 'deadline'].includes(r.kind) && !(r.at_local || r.date && r.time)),
      requires_admin_confirmation: rules.some((r) => ['unresolved', 'needs_review'].includes(r.association_status))
    };
  }

  function restoreSafetyEquipmentRule(rule, evidence = '') {
    const original = String(rule?.original_text || evidence || '');
    const existing = Array.isArray(rule?.items) ? rule.items.map(clean).filter(Boolean) : [];
    const extracted = existing.length
      ? existing
      : original
        ? (parseOperationalNotes(original).rules.find((item) => item.kind === 'safety_equipment')?.items || [])
        : [];
    return { ...rule, original_text: rule?.original_text || (original || null), items: [...new Set(extracted)] };
  }

  function findExplicitOrderInvoice(reference, invoices, requireAllExplicit = false) {
    const orderNumber = clean(reference);
    const entries = invoices || [];
    if (!orderNumber || requireAllExplicit && entries.some((invoice) => invoice?.order_number_source !== 'document_explicit' || !clean(invoice.order_number))) return null;
    const matches = entries.map((invoice, index) => ({ invoice, index }))
      .filter(({ invoice }) => invoice?.order_number_source === 'document_explicit' && clean(invoice.order_number) === orderNumber);
    return matches.length === 1 ? matches[0] : null;
  }

  function groupPdfTextItems(items, tolerance = 2.5) {
    const rows = [];
    for (const item of (items || [])) {
      if (!item || typeof item.str !== 'string' || !clean(item.str)) continue;
      const transform = item.transform || [];
      const x = Number(transform[4]), y = Number(transform[5]);
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
      let row = rows.find((candidate) => Math.abs(candidate.y - y) <= tolerance);
      if (!row) { row = { y, items: [] }; rows.push(row); }
      row.items.push({ x, text: item.str, width: Number(item.width) || 0 });
      row.y = (row.y * (row.items.length - 1) + y) / row.items.length;
    }
    return rows.sort((a, b) => b.y - a.y).map((row) => ({
      y: row.y,
      items: row.items.sort((a, b) => a.x - b.x),
      text: clean(row.items.sort((a, b) => a.x - b.x).map((x) => x.text).join(' '))
    }));
  }

  function findExplicitInvoiceNumbers(text) {
    const source = String(text || '');
    const matches = [...source.matchAll(/\b(?:NF(?:-?E)?|NOTA\s+FISCAL)\s*(?:N(?:[º°.]|UMERO)?\s*)?[:#-]?\s*(\d{4,12})\b/gi)];
    return [...new Set(matches.map((m) => m[1].replace(/^0+(?=\d)/, '')))];
  }

  const textOfLine = (line) => typeof line === 'string' ? line : String(line?.text || '');
  const itemsOfLine = (line) => Array.isArray(line?.items) ? line.items.filter((item) => Number.isFinite(Number(item.x)) && typeof item.text === 'string') : [];

  function parseBrazilianNumber(value) {
    const raw = String(value || '').replace(/[^\d,.-]/g, '');
    if (!raw) return null;
    const normalized = raw.includes(',') ? raw.replace(/\./g, '').replace(',', '.') : raw.replace(/\.(?=\d{3}(?:\D|$))/g, '');
    const parsed = Number(normalized);
    return Number.isFinite(parsed) ? parsed : null;
  }

  function findLabelX(items, pattern) {
    const found = items.find((item) => pattern.test(fold(item.text)));
    return found ? Number(found.x) : null;
  }

  function orderedBounds(anchors, key) {
    const ordered = Object.entries(anchors).filter(([, x]) => Number.isFinite(x)).sort((a, b) => a[1] - b[1]);
    const index = ordered.findIndex(([name]) => name === key);
    if (index < 0) return null;
    return [ordered[index][1] - 1, index + 1 < ordered.length ? ordered[index + 1][1] - 1 : Infinity];
  }

  function cellItems(line, anchors, key) {
    const bounds = orderedBounds(anchors, key);
    if (!bounds) return [];
    return itemsOfLine(line).filter((item) => Number(item.x) >= bounds[0] && Number(item.x) < bounds[1]);
  }

  function cellText(lines, startIndex, endIndex, anchors, key) {
    const parts = [];
    for (let i = startIndex; i <= endIndex; i++) {
      parts.push(...cellItems(lines[i], anchors, key).map((item) => clean(item.text)).filter(Boolean));
    }
    return clean(parts.join(' '));
  }

  function extractHeaderCellValue(lines, headerIndex, headerItems, labelPattern) {
    const x = findLabelX(headerItems, labelPattern);
    if (x === null) return '';
    const laterLabels = headerItems.map((item) => Number(item.x)).filter((value) => value > x + 1);
    const right = laterLabels.length ? Math.min(...laterLabels) - 1 : Infinity;
    for (let i = headerIndex + 1; i < Math.min(lines.length, headerIndex + 5); i++) {
      const value = itemsOfLine(lines[i]).filter((item) => Number(item.x) >= x - 1 && Number(item.x) < right).map((item) => clean(item.text)).filter(Boolean).join(' ');
      if (value) return clean(value);
    }
    return '';
  }

  function extractSpatialManifestTable(lines) {
    const headerIndex = lines.findIndex((line) => {
      const text = fold(textOfLine(line));
      return /\bNOTAS?\s+FISCAIS?\b/.test(text) && /\bVOLUMES?\b/.test(text) && /\bPESO\s+REAL\b/.test(text);
    });
    if (headerIndex < 0) return { invoices: [], freight_numbers: [], printed_totals: null };
    const headerItems = itemsOfLine(lines[headerIndex]);
    const anchors = {
      type: findLabelX(headerItems, /^TIPO$/),
      freight: findLabelX(headerItems, /^NUMERO$/),
      date: findLabelX(headerItems, /^DATA$/),
      recipient: findLabelX(headerItems, /^LOCAL$/),
      address: findLabelX(headerItems, /^ENDERECO$/),
      invoice: findLabelX(headerItems, /^NOTAS?\s+FISCAIS?$/),
      volumes: findLabelX(headerItems, /^VOLUMES?$/),
      real_weight: findLabelX(headerItems, /^PESO\s+REAL$/),
      taxed_weight: findLabelX(headerItems, /^PESO\s+TAXADO$/),
      invoice_value: findLabelX(headerItems, /^VALOR\s+NF$/),
    };
    if (['freight', 'date', 'recipient', 'address', 'invoice', 'volumes', 'real_weight', 'taxed_weight', 'invoice_value'].some((key) => !Number.isFinite(anchors[key]))) {
      return { invoices: [], freight_numbers: [], printed_totals: null };
    }
    const sectionEnd = lines.findIndex((line, index) => index > headerIndex && /\bOBSERVACOES\s+(?:OPERACIONAIS?|FISCAIS?)\b/.test(fold(textOfLine(line))));
    const tableEndIndex = sectionEnd >= 0 ? sectionEnd : lines.length;
    const starts = [];
    for (let i = headerIndex + 1; i < tableEndIndex; i++) {
      const explicit = cellItems(lines[i], anchors, 'invoice').map((item) => item.text.match(/\b\d{1,12}\b/)?.[0]).find(Boolean);
      if (explicit && !starts.some((start) => start.invoice_number === explicit)) starts.push({ index: i, invoice_number: explicit });
    }
    if (!starts.length) return { invoices: [], freight_numbers: [], printed_totals: null };
    const invoices = starts.map((start, index) => {
      const endIndex = Math.min(starts[index + 1]?.index ?? tableEndIndex, tableEndIndex) - 1;
      const recipient = cellText(lines, start.index, endIndex, anchors, 'recipient');
      const addressCell = cellText(lines, start.index, endIndex, anchors, 'address');
      const location = addressCell.match(/^([A-Za-zÀ-ÿ][A-Za-zÀ-ÿ .'-]*?)\s*[-,]\s*([A-Z]{2})(?:\s+|$)([\s\S]*)$/);
      const city = location ? clean(location[1]) : '';
      const state = location ? location[2].toUpperCase() : '';
      const address = clean(location ? location[3] : addressCell);
      const invoiceDate = cellText(lines, start.index, start.index, anchors, 'date');
      const freightNumber = cellText(lines, start.index, start.index, anchors, 'freight').replace(/^\/+/, '');
      const numberFromCell = cellItems(lines[start.index], anchors, 'invoice').map((item) => item.text.match(/\b\d{1,12}\b/)?.[0]).find(Boolean) || start.invoice_number;
      return {
        invoice_number: numberFromCell,
        recipient,
        address,
        city,
        state,
        volumes: parseBrazilianNumber(cellText(lines, start.index, start.index, anchors, 'volumes')),
        real_weight_kg: parseBrazilianNumber(cellText(lines, start.index, start.index, anchors, 'real_weight')),
        taxed_weight_kg: parseBrazilianNumber(cellText(lines, start.index, start.index, anchors, 'taxed_weight')),
        invoice_value: parseBrazilianNumber(cellText(lines, start.index, start.index, anchors, 'invoice_value')),
        freight_number: freightNumber || null,
        row_date: invoiceDate,
        confidence: 'column_aligned',
        needs_manual_confirmation: true,
      };
    });
    const afterLastInvoice = starts[starts.length - 1].index + 1;
    const totalsLine = lines.slice(afterLastInvoice, Math.min(afterLastInvoice + 10, tableEndIndex)).find((line) =>
      ['volumes', 'real_weight', 'taxed_weight', 'invoice_value'].every((key) => cellText([line], 0, 0, anchors, key))
    );
    let printed_totals = null;
    if (totalsLine) {
      const typeBounds = orderedBounds(anchors, 'type');
      const count = itemsOfLine(totalsLine).filter((item) => Number(item.x) >= typeBounds[0] && Number(item.x) < typeBounds[1]).map((item) => parseBrazilianNumber(item.text)).find((value) => value !== null);
      printed_totals = {
        invoice_count: count,
        volumes: parseBrazilianNumber(cellText([totalsLine], 0, 0, anchors, 'volumes')),
        real_weight_kg: parseBrazilianNumber(cellText([totalsLine], 0, 0, anchors, 'real_weight')),
        taxed_weight_kg: parseBrazilianNumber(cellText([totalsLine], 0, 0, anchors, 'taxed_weight')),
        invoice_value: parseBrazilianNumber(cellText([totalsLine], 0, 0, anchors, 'invoice_value')),
      };
    }
    const freight_numbers = invoices.filter((invoice) => invoice.freight_number).map((invoice) => ({ invoice_number: invoice.invoice_number, freight_number: invoice.freight_number }));
    return { invoices, freight_numbers, printed_totals };
  }

  function extractSpatialObservations(lines) {
    const index = lines.findIndex((line) => /\bOBSERVACOES\s+OPERACIONAIS\b/.test(fold(textOfLine(line))));
    if (index < 0) return '';
    const labelItems = itemsOfLine(lines[index]);
    const operational = labelItems.find((item) => /OBSERVACOES\s+OPERACIONAIS/.test(fold(item.text)));
    if (!operational) return '';
    const fiscal = labelItems.find((item) => Number(item.x) > Number(operational.x) && /OBSERVACOES\s+FISCAIS/.test(fold(item.text)));
    const rightBoundary = fiscal ? Number(fiscal.x) - 1 : Infinity;
    const result = [];
    for (let i = index; i < lines.length; i++) {
      const items = itemsOfLine(lines[i]);
      if (i > index && items.some((item) => Number(item.x) >= rightBoundary && /OBSERVACOES\s+FISCAIS/.test(fold(item.text)))) break;
      const pieces = items.filter((item) => Number(item.x) >= Number(operational.x) - 1 && Number(item.x) < rightBoundary).map((item) => clean(item.text)).filter(Boolean);
      if (i === index) {
        const heading = pieces.join(' ');
        const marker = 'OBSERVACOES OPERACIONAIS';
        const markerIndex = fold(heading).indexOf(marker);
        const tail = markerIndex >= 0 ? heading.slice(markerIndex + marker.length).replace(/^\s*:\s*/, '').trim() : heading;
        if (tail) result.push(tail);
      } else if (pieces.length) result.push(pieces.join(' '));
      if (Number.isFinite(Number(lines[index]?.y)) && Number.isFinite(Number(lines[i]?.y)) && Number(lines[index].y) - Number(lines[i].y) > 120) break;
    }
    return preserveLines(result.join('\n'));
  }

  function extractManifestHeader(lines) {
    const source = lines || [];
    const text = source.map(textOfLine).join('\n');
    const flat = clean(text);
    const header = { manifest_number: null, issue_date: null, driver_name: null, vehicle_plate: null, vehicle_type: null, freight_number: null, original_observations: '', invoices: [], warnings: [] };
    const number = flat.match(/\b(?:MANIFESTO|ROMANEIO)\s*(?:N(?:[º°.]|UMERO)?\s*)?[:#-]?\s*(\d{3,15})\b/i);
    if (number) header.manifest_number = number[1];
    if (!header.manifest_number) {
      const titleIndex = source.findIndex((line) => /\bMANIFESTO\b/.test(fold(textOfLine(line))));
      const titleItem = titleIndex >= 0 ? itemsOfLine(source[titleIndex]).find((item) => /\bMANIFESTO\b/.test(fold(item.text))) : null;
      const nearby = titleIndex >= 0 ? source.slice(titleIndex, titleIndex + 5).flatMap((line) => itemsOfLine(line).map((item) => ({ item, y: Number(line.y) }))) : [];
      const titleY = titleIndex >= 0 ? Number(source[titleIndex].y) : NaN;
      const candidate = nearby.find(({ item, y }) => Number(item.x) >= Number(titleItem?.x || 0) - 30 && Math.abs(y - titleY) <= 30 && (/^\d{3,15}$/.test(clean(item.text)) || /^N(?:[º°.]|UMERO)?\s*[:#-]?\s*\d{3,15}$/i.test(clean(item.text))));
      if (candidate) {
        const candidateText = clean(candidate.item.text);
        header.manifest_number = candidateText.match(/(?:^|\b)N(?:[º°.]|UMERO)?\s*[:#-]?\s*(\d{3,15})\b/i)?.[1] || candidateText;
      }
    }
    const driver = flat.match(/\b(?:MOTORISTA|CONDUTOR)\s*[:#-]\s*([^\n|]{3,100}?)(?=\s+(?:PLACA|VE[IÍ]CULO|FRETE|OBSERVA[CÇ][AÃ]O)|$)/i);
    if (driver) header.driver_name = clean(driver[1]);
    const plate = flat.match(/\b([A-Z]{3}[- ]?\d[A-Z0-9]\d{2}|[A-Z]{3}[- ]?\d{4})\b/i);
    if (plate) header.vehicle_plate = plate[1].replace(/[ -]/g, '').toUpperCase();
    const driverHeaderIndex = source.findIndex((line) => {
      const row = itemsOfLine(line);
      return findLabelX(row, /^VEICULO$/) !== null && findLabelX(row, /^MOTORISTA$/) !== null && findLabelX(row, /^DATA$/) !== null;
    });
    if (driverHeaderIndex >= 0) {
      const row = itemsOfLine(source[driverHeaderIndex]);
      const plateValue = extractHeaderCellValue(source, driverHeaderIndex, row, /^VEICULO$/).replace(/[ -]/g, '').toUpperCase();
      const driverValue = extractHeaderCellValue(source, driverHeaderIndex, row, /^MOTORISTA$/);
      const dateValue = extractHeaderCellValue(source, driverHeaderIndex, row, /^DATA$/);
      const dateParts = dateValue.match(/(\d{1,2})\/(\d{1,2})\/(\d{2,4})/);
      if (plateValue) header.vehicle_plate = plateValue;
      if (driverValue) header.driver_name = driverValue;
      if (dateParts) header.issue_date = parseDateTime(dateParts[1], dateParts[2], dateParts[3], 0)?.slice(0, 10) || null;
    }
    const date = flat.match(/\b(?:DATA\s+(?:DE\s+)?EMISS[AÃ]O|EMISS[AÃ]O|EMITIDO\s+EM)\s*[:#-]?\s*(\d{1,2})\/(\d{1,2})\/(\d{2,4})/i);
    if (!header.issue_date && date) header.issue_date = parseDateTime(date[1], date[2], date[3], 0)?.slice(0, 10) || null;
    header.original_observations = extractSpatialObservations(source);
    if (!header.original_observations) {
      const observations = text.match(/(?:OBSERVA[CÇ][OÕ]ES\s+OPERACIONAIS?|INFORMA[CÇ][OÕ]ES\s+ADICIONAIS)\s*[:#-]?\s*([\s\S]{1,2000}?)(?=\bOBSERVA[CÇ][OÕ]ES\s+FISCAIS?\b|$)/i);
      if (observations) header.original_observations = preserveLines(observations[1]);
    }
    const interpreted = parseOperationalNotes(header.original_observations);
    header.vehicle_type = interpreted.vehicle_type;
    header.freight_number = interpreted.freight_number;
    const spatialTable = extractSpatialManifestTable(source);
    header.invoices = spatialTable.invoices.length ? spatialTable.invoices : findExplicitInvoiceNumbers(text).map((invoiceNumber) => ({
      invoice_number: invoiceNumber,
      recipient: '', address: '', city: '', state: '', volumes: null, real_weight_kg: null, taxed_weight_kg: null, invoice_value: null,
      confidence: 'low', needs_manual_confirmation: true,
    }));
    header.freight_numbers = spatialTable.freight_numbers;
    if (!header.freight_number && spatialTable.freight_numbers.length === 1) header.freight_number = spatialTable.freight_numbers[0].freight_number;
    const printed = spatialTable.printed_totals;
    const sum = (key) => header.invoices.reduce((total, invoice) => total + (Number.isFinite(Number(invoice[key])) ? Number(invoice[key]) : 0), 0);
    header.printed_totals = printed;
    header.totals = {
      invoice_count: printed?.invoice_count ?? header.invoices.length,
      volumes: printed?.volumes ?? sum('volumes'),
      real_weight_kg: printed?.real_weight_kg ?? sum('real_weight_kg'),
      taxed_weight_kg: printed?.taxed_weight_kg ?? sum('taxed_weight_kg'),
      invoice_value: printed?.invoice_value ?? sum('invoice_value'),
    };
    if (printed) {
      const mismatches = [
        ['invoice_count', header.invoices.length],
        ['volumes', sum('volumes')],
        ['real_weight_kg', sum('real_weight_kg')],
        ['taxed_weight_kg', sum('taxed_weight_kg')],
        ['invoice_value', sum('invoice_value')],
      ].filter(([key, calculated]) => Number.isFinite(Number(printed[key])) && Math.abs(Number(printed[key]) - Number(calculated)) > 0.005);
      header.totals_match = mismatches.length === 0;
      if (mismatches.length) header.warnings.push('Os totais impressos não coincidem com a soma das linhas extraídas; confira o PDF antes de salvar.');
    } else header.totals_match = null;
    if (!header.manifest_number) header.warnings.push('Número do manifesto não identificado por rótulo explícito.');
    if (!header.invoices.length) header.warnings.push('Nenhuma NF foi identificada por rótulo explícito; inclua as entregas manualmente.');
    else header.warnings.push('Os campos extraídos são candidatos; destinatário, endereço, volumes, pesos, valores e totais ainda exigem conferência no PDF antes da programação.');
    return header;
  }

  function extractOcrManifestHeader(ocrText) {
    const raw = String(ocrText || '').replace(/\r/g, '');
    const sourceLines = raw.split('\n').map(clean).filter(Boolean);
    const header = extractManifestHeader(sourceLines);
    const titleNumber = raw.match(/MAN(?:IFESTO|[\s|]*FESTO)[\s\S]{0,220}?\bN(?:[º°.]|UMERO)?\s*[:#-]?\s*(\d{3,15})\b/i);
    if (titleNumber) header.manifest_number = titleNumber[1];
    if (header.manifest_number) header.warnings = header.warnings.filter((warning) => !/número do manifesto não identificado/i.test(warning));

    const dates = [...raw.matchAll(/\b(\d{1,2})\/(\d{1,2})\/(\d{4})\b/g)];
    if (!header.issue_date && dates.length) header.issue_date = parseDateTime(dates[0][1], dates[0][2], dates[0][3], 0)?.slice(0, 10) || null;

    const platePattern = /\b([A-Z]{3}[- ]?\d[A-Z0-9]\d{2}|[A-Z]{3}[- ]?\d{4})\b/i;
    for (const line of sourceLines) {
      const plate = line.match(platePattern);
      if (!plate) continue;
      header.vehicle_plate ||= plate[1].replace(/[ -]/g, '').toUpperCase();
      const driver = line.slice((plate.index || 0) + plate[0].length).match(/^\s+(.+?)\s+\d{7,11}\b/);
      if (driver) header.driver_name ||= clean(driver[1]);
    }

    const operationalIndex = sourceLines.findIndex((line) => /OBSERVA[CÇ][OÕ]ES\s+OPERACIONAIS?/i.test(line));
    if (operationalIndex >= 0) {
      const heading = sourceLines[operationalIndex];
      const sameLine = heading.replace(/^.*?OBSERVA[CÇ][OÕ]ES\s+OPERACIONAIS?\s*:?/i, '').replace(/OBSERVA[CÇ][OÕ]ES\s+FISCAIS?.*$/i, '').trim();
      const notes = sameLine ? [sameLine] : [];
      for (const line of sourceLines.slice(operationalIndex + 1, operationalIndex + 8)) {
        if (/https?:\/\//i.test(line) || /^\d{1,3}(?:\/\d{1,3})?$/.test(line)) break;
        if (/OBSERVA[CÇ][OÕ]ES\s+FISCAIS?/i.test(line)) continue;
        notes.push(line);
      }
      if (notes.length) header.original_observations = notes.join('\n');
    }

    const moneyPattern = /(?<![\d.,])(?:\d{1,3}(?:\.\d{3})+|\d+),\d{2}\b/g;
    const invoices = [];
    const freightNumbers = new Set();
    for (let lineIndex = 0; lineIndex < sourceLines.length; lineIndex++) {
      const line = sourceLines[lineIndex];
      const amounts = [...line.matchAll(moneyPattern)];
      if (amounts.length < 2) continue;
      const firstAmountIndex = amounts[0].index;
      const prefix = line.slice(0, firstAmountIndex);
      const withoutDates = prefix.replace(/\b\d{1,2}\/\d{1,2}\/\d{2,4}\b/g, ' ');
      const integerMatches = [...withoutDates.matchAll(/\b\d{4,12}\b/g)];
      if (!integerMatches.length) continue;
      const invoiceMatch = integerMatches[integerMatches.length - 1];
      const invoiceNumber = invoiceMatch[0].replace(/^0+(?=\d)/, '');
      if (!invoiceNumber || invoices.some((invoice) => invoice.invoice_number === invoiceNumber)) continue;

      const beforeInvoice = withoutDates.slice(0, invoiceMatch.index).replace(/^.*?\bFRETE\s+\d{4,12}\b/i, '').trim();
      const stateMatch = beforeInvoice.match(/^(.*?)(?:\s+)([A-ZÀ-ÿ][a-zà-ÿ]+(?:\s+[A-ZÀ-ÿ][a-zà-ÿ]+){0,2})\s*[-,]\s*([A-Z]{2})$/);
      const recipient = stateMatch ? clean(stateMatch[1]) : clean(beforeInvoice.replace(/\s+[-,]\s*[A-Z]{2}$/i, ''));
      const city = stateMatch ? clean(stateMatch[2]) : '';
      const state = stateMatch ? stateMatch[3].toUpperCase() : '';
      const afterInvoice = withoutDates.slice(invoiceMatch.index + invoiceMatch[0].length, firstAmountIndex);
      const volumeMatch = afterInvoice.match(/\b(\d{1,3})\b/);
      const parsedAmounts = amounts.map((match) => parseBrazilianNumber(match[0])).filter((value) => Number.isFinite(value));
      const freightMatch = line.match(/\bFRETE\s+(\d{4,12})\b/i);
      if (freightMatch) freightNumbers.add(freightMatch[1]);

      let address = '';
      for (let addressIndex = lineIndex + 1; addressIndex < Math.min(sourceLines.length, lineIndex + 4); addressIndex++) {
        const candidate = sourceLines[addressIndex];
        if (/OBSERVA[CÇ][OÕ]ES|https?:\/\//i.test(candidate)) break;
        if (/^(?:RUA|AVENIDA|AV\.?|ALAMEDA|RODOVIA|ESTRADA|TRAVESSA|PRA[CÇ]A|R\.)\b/i.test(candidate)) {
          const parts = [candidate];
          const continuation = sourceLines[addressIndex + 1] || '';
          if (/^[A-ZÀ-Ÿa-zà-ÿ][A-ZÀ-Ÿa-zà-ÿ .'-]{0,38}$/.test(continuation) && !/^(?:OBSERVA[CÇ][OÕ]ES|FRETE|TENDA|CLIENTE)\b/i.test(continuation)) parts.push(continuation);
          address = clean(parts.join(' '));
          break;
        }
      }

      invoices.push({
        invoice_number: invoiceNumber,
        recipient,
        address,
        city,
        state,
        volumes: volumeMatch ? Number(volumeMatch[1]) : null,
        real_weight_kg: parsedAmounts.length >= 3 ? parsedAmounts[0] : null,
        taxed_weight_kg: parsedAmounts.length >= 3 ? parsedAmounts[1] : null,
        invoice_value: parsedAmounts.length >= 3 ? parsedAmounts[parsedAmounts.length - 1] : null,
        freight_number: freightMatch?.[1] || null,
        confidence: 'ocr_candidate',
        needs_manual_confirmation: true,
      });
    }

    if (invoices.length) {
      header.invoices = invoices;
      header.freight_numbers = invoices.filter((invoice) => invoice.freight_number).map((invoice) => ({ invoice_number: invoice.invoice_number, freight_number: invoice.freight_number }));
      if (!header.freight_number && freightNumbers.size === 1) header.freight_number = [...freightNumbers][0];
      const sum = (key) => invoices.reduce((total, invoice) => total + (Number.isFinite(Number(invoice[key])) ? Number(invoice[key]) : 0), 0);
      header.printed_totals = null;
      header.totals_match = null;
      header.totals = { invoice_count: invoices.length, volumes: sum('volumes'), real_weight_kg: sum('real_weight_kg'), taxed_weight_kg: sum('taxed_weight_kg'), invoice_value: sum('invoice_value') };
      header.warnings = header.warnings.filter((warning) => !/n(?:enhuma|ão) nf foi identificada/i.test(warning));
      header.warnings.push('Dados candidatos reconhecidos por OCR. Confira NF, destinatário, endereço, cidade/UF, volumes, pesos, valor e observações no PDF antes de salvar.');
    }
    return header;
  }

  function matchOrderRestrictions(parsed, deliveries) {
    const entries = Array.isArray(deliveries) ? deliveries : [];
    const normalizeInvoice = (value) => clean(value).replace(/^0+/, '') || '0';
    return (parsed?.rules || []).map((rule) => {
      if (!['appointment', 'deadline'].includes(rule.kind)) return { ...rule };
      const reference = rule.order_number || rule.excluded_order_number || null;
      const invoiceReference = rule.invoice_number ? normalizeInvoice(rule.invoice_number) : null;
      const orderMatches = reference ? entries.map((item, index) => ({ item, index }))
        .filter(({ item }) => item?.order_number_source === 'document_explicit' && clean(item.order_number) === clean(reference)) : [];
      const invoiceMatches = invoiceReference ? entries.map((item, index) => ({ item, index }))
        .filter(({ item }) => normalizeInvoice(item?.invoice_number) === invoiceReference) : [];
      let match = null;
      let basis = '';
      if (orderMatches.length === 1) {
        match = orderMatches[0];
        basis = 'document_order';
      }
      if (invoiceMatches.length === 1) {
        const invoiceMatch = invoiceMatches[0];
        const documentedOrder = clean(invoiceMatch.item?.order_number);
        if (match && match.index !== invoiceMatch.index) match = null;
        else if (reference && invoiceMatch.item?.order_number_source === 'document_explicit' && documentedOrder !== clean(reference)) match = null;
        else {
          match = invoiceMatch;
          basis = reference && invoiceMatch.item?.order_number_source === 'document_explicit' ? 'document_order_and_invoice' : 'document_invoice_number';
        }
      }
      if (!reference && !invoiceReference && rule.kind === 'appointment' && entries.length === 1) {
        match = { item: entries[0], index: 0 };
        basis = 'single_invoice_manifest';
      }
      const conflictingReferences = (orderMatches.length === 1 && invoiceMatches.length === 1 && orderMatches[0].index !== invoiceMatches[0].index) ||
        Boolean(reference && invoiceMatches.length === 1 && invoiceMatches[0].item?.order_number_source === 'document_explicit' && clean(invoiceMatches[0].item?.order_number) !== clean(reference));
      const ambiguous = orderMatches.length > 1 || invoiceMatches.length > 1 || conflictingReferences;
      if (match && !ambiguous) {
        const scope = rule.kind === 'appointment' ? 'order' : 'all_except_order';
        const matchedInvoice = String(match.item.invoice_number || '');
        const linked = scope === 'all_except_order'
          ? entries.filter((_, index) => index !== match.index).map((item) => String(item.invoice_number || ''))
          : [matchedInvoice];
        return {
          ...rule,
          scope,
          target_index: match.index,
          matched_invoice_index: match.index,
          linked_invoice_numbers: linked,
          excluded_invoice_number: scope === 'all_except_order' ? matchedInvoice : null,
          association_status: 'matched_from_document',
          association_source: 'document',
          association_basis: basis,
          requires_human_intervention: false,
          requires_admin_confirmation: false
        };
      }
      if (rule.kind === 'deadline' && rule.scope === 'manifesto' && !reference && !invoiceReference) {
        return { ...rule, target_index: null, association_status: 'matched_from_document', association_source: 'document', association_basis: 'manifest_scope', requires_human_intervention: !(rule.date && rule.time), requires_admin_confirmation: false };
      }
      const reason = ambiguous ? 'A observação ou o PDF contém referências conflitantes ou repetidas.' : reference || invoiceReference ? 'Não foi encontrada uma correspondência documental única para o pedido ou a NF.' : 'A observação não identifica qual NF recebe o compromisso.';
      const unresolved = { ...rule, scope: rule.kind === 'deadline' && rule.scope === 'manifesto' ? 'manifesto' : 'unresolved', target_index: null, matched_invoice_index: null, linked_invoice_numbers: [], excluded_invoice_number: null, association_status: 'unresolved', association_source: null, association_basis: null, association_reason: reason };
      const guidanceOnly = rule.kind === 'appointment' && isSafeUnlinkedAppointment({ required: rule.required === true, kind: rule.kind,
        scope: unresolved.scope, association_status: unresolved.association_status, reference: reference || invoiceReference,
        original_text: rule.original_text, at_local: rule.at_local || (rule.date && rule.time ? `${rule.date}T${rule.time}` : '') });
      return { ...unresolved, requires_human_intervention: !guidanceOnly, requires_admin_confirmation: !guidanceOnly };
    });
  }

  const durationValue = (value) => {
    if (typeof value === 'number' && Number.isFinite(value) && value >= 0) return value;
    const match = String(value || '').match(/^(\d+(?:\.\d+)?)s$/);
    return match ? Number(match[1]) : null;
  };

  function routeMatrixFromElements(size, elements) {
    const n = Number(size);
    if (!Number.isInteger(n) || n < 2 || n > 25) throw new Error('Dimensão inválida para a matriz de rotas.');
    const matrix = Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j) => i === j ? { distance_meters: 0, duration_seconds: 0, static_duration_seconds: 0 } : null));
    const received = new Set(), statusCounts = {}, conditionCounts = {}, failures = [];
    let invalidIndexCount = 0;
    for (const item of Array.isArray(elements) ? elements : []) {
      const i = Number(item?.originIndex), j = Number(item?.destinationIndex);
      if (!Number.isInteger(i) || !Number.isInteger(j) || i < 0 || j < 0 || i >= n || j >= n || i === j) { invalidIndexCount++; continue; }
      const key = `${i}:${j}`;
      received.add(key);
      const rawCode = item?.status?.code;
      const code = rawCode !== null && rawCode !== undefined && rawCode !== '' && Number.isInteger(Number(rawCode)) ? Number(rawCode) : null;
      const condition = String(item?.condition || 'UNKNOWN').replace(/[^A-Z_]/g, '').slice(0, 40) || 'UNKNOWN';
      const statusKey = code === null ? 'missing' : String(code);
      statusCounts[statusKey] = (statusCounts[statusKey] || 0) + 1;
      conditionCounts[condition] = (conditionCounts[condition] || 0) + 1;
      const distance = Number(item?.distanceMeters);
      const duration = durationValue(item?.duration);
      if (code === 0 && condition === 'ROUTE_EXISTS' && item?.distanceMeters !== null && item?.distanceMeters !== undefined && Number.isFinite(distance) && distance >= 0 && duration !== null) {
        matrix[i][j] = { distance_meters: distance, duration_seconds: item.duration, static_duration_seconds: item.staticDuration || null };
      } else if (failures.length < 50) {
        failures.push({ origin_index: i, destination_index: j, status_code: code, condition, has_distance: item?.distanceMeters != null, has_duration: item?.duration != null });
      }
    }
    const missingPairs = [];
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) if (i !== j && !matrix[i][j]) missingPairs.push({ origin_index: i, destination_index: j });
    return {
      matrix,
      diagnostics: {
        expected_pairs: n * (n - 1), received_pairs: received.size, unavailable_pairs: missingPairs.length,
        invalid_index_count: invalidIndexCount, status_counts: statusCounts, condition_counts: conditionCounts,
        unavailable_samples: missingPairs.slice(0, 50), element_failures: failures
      }
    };
  }

  function provisionalSequence(stops) {
    const entries = (Array.isArray(stops) ? stops : []).map((stop, index) => {
      const validTime = (value) => {
        if (!value) return null;
        const epoch = businessEpoch(value);
        return Number.isFinite(epoch) ? epoch : null;
      };
      const appointment = validTime(stop.window_start) ?? validTime(stop.window_end);
      const deadline = validTime(stop.deadline_at);
      const constrainedAt = [appointment, deadline].filter((value) => value !== null).sort((a, b) => a - b)[0] ?? Infinity;
      const sourceOrder = Number(stop.sequence);
      return { stop, index, constrainedAt, appointmentRank: appointment === null ? 1 : 0, sourceOrder: Number.isFinite(sourceOrder) ? sourceOrder : index + 1 };
    });
    return entries.sort((a, b) => a.constrainedAt - b.constrainedAt || a.appointmentRank - b.appointmentRank || a.sourceOrder - b.sourceOrder || a.index - b.index)
      .map(({ stop }) => String(stop.id));
  }

  const MAX_SAFETY_BUFFER_MINUTES = 1440;
  function safetyBufferMinutes(duty) {
    if (!Object.prototype.hasOwnProperty.call(duty || {}, 'safety_buffer_minutes')) return 0;
    const value = duty.safety_buffer_minutes;
    return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= MAX_SAFETY_BUFFER_MINUTES ? value : null;
  }

  function solveRoute(input) {
    const { origin, stops, matrix, departureAt, duty, restrictionsResolved, nodeLimit = 150000 } = input || {};
    const deliveries = Array.isArray(stops) ? stops : [];
    const blockers = [];
    if (restrictionsResolved !== true) blockers.push('Existem restrições operacionais obrigatórias pendentes de confirmação.');
    if (!origin || (!String(origin.address || '').trim() && !origin.location)) blockers.push('Informe e confirme o ponto de saída do veículo.');
    if (!departureAt || !Number.isFinite(businessEpoch(departureAt))) blockers.push('Informe uma data e hora válidas para a saída (fuso America/Sao_Paulo).');
    if (!duty || duty.confirmed_by_admin !== true || !Number.isFinite(Number(duty.max_shift_minutes)) || Number(duty.max_shift_minutes) <= 0 || !Number.isFinite(Number(duty.max_continuous_drive_minutes)) || !Number.isFinite(Number(duty.break_minutes)) || Number(duty.max_continuous_drive_minutes) < 0 || Number(duty.break_minutes) < 0) blockers.push('Confirme os limites de jornada/descanso usados no planejamento; o sistema não adota limites legais presumidos.');
    if (duty && safetyBufferMinutes(duty) === null) blockers.push('Informe uma margem de segurança válida entre 0 e 1440 minutos.');
    if (!deliveries.length) blockers.push('Inclua ao menos uma parada.');
    if (deliveries.some((stop) => !String(stop.address || '').trim())) blockers.push('Todas as paradas precisam ter endereço completo confirmado.');
    if (deliveries.length > 24) blockers.push('A matriz de endereços não atende ao limite desta integração; divida o manifesto em rotas menores.');
    if (deliveries.some((stop) => !Number.isFinite(Number(stop.service_minutes)) || Number(stop.service_minutes) < 0)) blockers.push('Informe e confirme o tempo de atendimento de cada parada; o sistema não presume duração.');
    if (deliveries.some((stop) => stop.window_start && !Number.isFinite(businessEpoch(stop.window_start)) || stop.window_end && !Number.isFinite(businessEpoch(stop.window_end)) || stop.deadline_at && !Number.isFinite(businessEpoch(stop.deadline_at)))) blockers.push('Uma janela ou prazo contém data/hora inválida no fuso America/Sao_Paulo.');
    if (deliveries.some((stop) => stop.window_start && stop.window_end && businessEpoch(stop.window_start) > businessEpoch(stop.window_end))) blockers.push('Uma janela de recebimento termina antes de começar.');
    const n = deliveries.length + 1;
    if (!Array.isArray(matrix) || matrix.length !== n || matrix.some((row) => !Array.isArray(row) || row.length !== n)) blockers.push('A matriz de tempos/distâncias está incompleta.');
    if (blockers.length) return { feasible: false, blocked: true, blockers: [...new Set(blockers)], sequence: [], arrivals: [], source: 'google_routes_api' };

    const depart = businessEpoch(departureAt);
    const maxShiftMs = Number(duty.max_shift_minutes) * 60000;
    const maxContinuous = Number(duty.max_continuous_drive_minutes || 0);
    const breakMinutes = Number(duty.break_minutes || 0);
    const safetyBufferMs = safetyBufferMinutes(duty) * 60000;
    const nodesMax = Math.max(1000, Number(nodeLimit) || 150000);
    const used = new Array(deliveries.length).fill(false);
    let nodes = 0, best = null, exhausted = false;
    const initial = { at: depart, distance: 0, drive: 0, sequence: [], arrivals: [], legs: [], pauses: [] };

    const visit = (lastMatrixIndex, state) => {
      if (nodes++ >= nodesMax) { exhausted = true; return; }
      if (state.sequence.length === deliveries.length) {
        if (!best || state.at < best.at || (state.at === best.at && state.distance < best.distance)) best = state;
        return;
      }
      if (best && state.at > best.at) return;
      const candidates = deliveries.map((stop, i) => ({ stop, i })).filter(({ i }) => !used[i]).sort((a, b) => {
        const aa = a.stop.window_end ? businessEpoch(a.stop.window_end) : Infinity;
        const bb = b.stop.window_end ? businessEpoch(b.stop.window_end) : Infinity;
        return aa - bb || a.i - b.i;
      });
      for (const { stop, i } of candidates) {
        const nextMatrixIndex = i + 1;
        const edge = matrix[lastMatrixIndex]?.[nextMatrixIndex];
        const edgeDuration = edge ? durationValue(edge.duration_seconds) : null;
        const edgeDistance = edge ? Number(edge.distance_meters) : null;
        if (!edge || edgeDuration === null || !Number.isFinite(edgeDistance) || edgeDistance < 0) continue;
        const driveMs = edgeDuration * 1000;
        if (maxContinuous > 0 && driveMs > maxContinuous * 60000) continue;
        let at = state.at, driving = state.drive, pauses = state.pauses.slice();
        if (maxContinuous > 0 && driving + driveMs > maxContinuous * 60000) {
          const currentStop = state.sequence.length ? deliveries[state.sequence[state.sequence.length - 1]] : null;
          const allowed = state.sequence.length ? currentStop?.rest_allowed === true : origin.rest_allowed === true;
          if (!allowed || breakMinutes <= 0) continue;
          at += breakMinutes * 60000; pauses.push({ after_sequence_index: state.sequence.length - 1, minutes: breakMinutes }); driving = 0;
        }
        const arrived = at + driveMs + safetyBufferMs;
        const windowStart = stop.window_start ? businessEpoch(stop.window_start) : -Infinity;
        const windowEnd = stop.window_end ? businessEpoch(stop.window_end) : Infinity;
        const serviceStart = Math.max(arrived, windowStart);
        if (serviceStart > windowEnd) continue;
        const serviceMs = Math.max(0, Number(stop.service_minutes || 0)) * 60000;
        const completed = serviceStart + serviceMs;
        if (stop.deadline_at && completed > businessEpoch(stop.deadline_at)) continue;
        if (completed - depart > maxShiftMs) continue;
        used[i] = true;
        visit(nextMatrixIndex, {
          at: completed,
          distance: state.distance + edgeDistance,
          drive: driving + driveMs,
          sequence: state.sequence.concat(i),
          arrivals: state.arrivals.concat({ stop_id: stop.id, arrival_at: new Date(arrived).toISOString(), service_start_at: new Date(serviceStart).toISOString(), completion_at: new Date(completed).toISOString(), wait_minutes: Math.max(0, Math.round((serviceStart - arrived) / 60000)) }),
          legs: state.legs.concat({ from_index: lastMatrixIndex, to_index: nextMatrixIndex, distance_meters: edgeDistance, duration_seconds: driveMs / 1000, safety_buffer_seconds: safetyBufferMs / 1000 }),
          pauses
        });
        used[i] = false;
        if (exhausted && !best) return;
      }
    };
    visit(0, initial);
    if (!best) return { feasible: false, blocked: false, exhaustive: !exhausted, incomplete: exhausted, nodes_searched: nodes, blockers: [exhausted ? 'A busca atingiu o limite de cálculo sem comprovar uma sequência viável. Nenhuma rota foi liberada.' : 'Nenhuma sequência respeita simultaneamente as janelas, prazos e jornada informados.'], sequence: [], arrivals: [], source: 'google_routes_api' };
    return {
      feasible: true, blocked: false, exhaustive: !exhausted, optimality_guaranteed: !exhausted, nodes_searched: nodes,
      sequence: best.sequence.map((i) => deliveries[i].id), sequence_indices: best.sequence,
      arrivals: best.arrivals, legs: best.legs, pauses: best.pauses,
      distance_meters: best.distance, estimated_completion_at: new Date(best.at).toISOString(), source: 'google_routes_api'
    };
  }

  function evaluateSequence(input) {
    const { origin, stops, matrix, departureAt, duty, restrictionsResolved, sequence } = input || {};
    const deliveries = Array.isArray(stops) ? stops : [];
    const ids = Array.isArray(sequence) ? sequence.map(String) : [];
    const blockers = [];
    if (restrictionsResolved !== true) blockers.push('Existem restrições operacionais obrigatórias pendentes de confirmação.');
    if (!origin || (!String(origin.address || '').trim() && !origin.location)) blockers.push('Informe um ponto de saída confirmado.');
    if (!departureAt || !Number.isFinite(businessEpoch(departureAt))) blockers.push('Informe uma data e hora válidas para a saída (fuso America/Sao_Paulo).');
    if (!duty || duty.confirmed_by_admin !== true || !Number.isFinite(Number(duty.max_shift_minutes)) || Number(duty.max_shift_minutes) <= 0 || !Number.isFinite(Number(duty.max_continuous_drive_minutes)) || !Number.isFinite(Number(duty.break_minutes)) || Number(duty.max_continuous_drive_minutes) < 0 || Number(duty.break_minutes) < 0) blockers.push('Confirme os limites de jornada/descanso; o sistema não presume limites legais.');
    if (duty && safetyBufferMinutes(duty) === null) blockers.push('Informe uma margem de segurança válida entre 0 e 1440 minutos.');
    if (!deliveries.length || ids.length !== deliveries.length || new Set(ids).size !== ids.length || deliveries.some((stop) => !ids.includes(String(stop.id)))) blockers.push('A sequência proposta não contém exatamente todas as paradas, sem repetição.');
    if (deliveries.some((stop) => !String(stop.address || '').trim())) blockers.push('Todas as paradas precisam ter endereço completo confirmado.');
    if (deliveries.length > 24) blockers.push('A matriz ultrapassa o limite de 625 elementos desta integração.');
    if (deliveries.some((stop) => !Number.isFinite(Number(stop.service_minutes)) || Number(stop.service_minutes) < 0)) blockers.push('Informe e confirme o tempo de atendimento de cada parada.');
    if (deliveries.some((stop) => stop.window_start && !Number.isFinite(businessEpoch(stop.window_start)) || stop.window_end && !Number.isFinite(businessEpoch(stop.window_end)) || stop.deadline_at && !Number.isFinite(businessEpoch(stop.deadline_at)))) blockers.push('Uma janela ou prazo contém data/hora inválida no fuso America/Sao_Paulo.');
    if (deliveries.some((stop) => stop.window_start && stop.window_end && businessEpoch(stop.window_start) > businessEpoch(stop.window_end))) blockers.push('Uma janela de recebimento termina antes de começar.');
    const n = deliveries.length + 1;
    if (!Array.isArray(matrix) || matrix.length !== n || matrix.some((row) => !Array.isArray(row) || row.length !== n)) blockers.push('A matriz de tempos/distâncias está incompleta.');
    if (!blockers.length) {
      for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
        if (i === j) continue;
        const edge = matrix[i][j];
        if (!edge || !Number.isFinite(Number(edge.distance_meters)) || durationValue(edge.duration_seconds) === null) blockers.push(`Deslocamento indisponível entre os pontos ${i} e ${j}.`);
      }
    }
    if (blockers.length) return { feasible: false, blocked: true, blockers: [...new Set(blockers)], violations: [], sequence: ids, arrivals: [], source: 'google_routes_api' };

    const stopById = new Map(deliveries.map((stop) => [String(stop.id), stop]));
    const depart = businessEpoch(departureAt);
    const maxShiftMs = Number(duty.max_shift_minutes) * 60000;
    const maxContinuousMs = Number(duty.max_continuous_drive_minutes || 0) * 60000;
    const breakMinutes = Number(duty.break_minutes || 0);
    const safetyBufferMs = safetyBufferMinutes(duty) * 60000;
    const violations = [], arrivals = [], legs = [], pauses = [];
    let at = depart, distance = 0, continuousDriveMs = 0, previousIndex = 0, previousStop = null;
    for (const id of ids) {
      const stop = stopById.get(id), stopIndex = deliveries.findIndex((item) => String(item.id) === id) + 1;
      const edge = matrix[previousIndex][stopIndex];
      const driveMs = durationValue(edge.duration_seconds) * 1000;
      if (maxContinuousMs > 0 && driveMs > maxContinuousMs) {
        violations.push({ stop_id: id, kind: 'rest_not_available', message: `O trecho até ${id} excede sozinho o limite de direção contínua; inclua e confirme uma parada intermediária.` });
      } else if (maxContinuousMs > 0 && continuousDriveMs + driveMs > maxContinuousMs) {
        const restAllowed = previousStop ? previousStop.rest_allowed === true : origin.rest_allowed === true;
        if (!restAllowed || breakMinutes <= 0) violations.push({ stop_id: id, kind: 'rest_not_available', message: 'A pausa obrigatória não pode ocorrer no ponto atual.' });
        else { at += breakMinutes * 60000; pauses.push({ after_stop_id: previousStop?.id || null, minutes: breakMinutes }); continuousDriveMs = 0; }
      }
      const arrivalMs = at + driveMs + safetyBufferMs;
      const windowStart = stop.window_start ? businessEpoch(stop.window_start) : -Infinity;
      const windowEnd = stop.window_end ? businessEpoch(stop.window_end) : Infinity;
      const serviceStartMs = Math.max(arrivalMs, windowStart);
      if (serviceStartMs > windowEnd) violations.push({ stop_id: id, kind: 'appointment_missed', message: `A janela obrigatória de ${id} será perdida.` });
      const completionMs = serviceStartMs + Number(stop.service_minutes || 0) * 60000;
      if (stop.deadline_at && completionMs > businessEpoch(stop.deadline_at)) violations.push({ stop_id: id, kind: 'deadline_missed', message: `O prazo da parada ${id} será ultrapassado.` });
      if (completionMs - depart > maxShiftMs) violations.push({ stop_id: id, kind: 'shift_exceeded', message: `A jornada confirmada será ultrapassada na parada ${id}.` });
      arrivals.push({ stop_id: id, arrival_at: new Date(arrivalMs).toISOString(), service_start_at: new Date(serviceStartMs).toISOString(), completion_at: new Date(completionMs).toISOString(), wait_minutes: Math.max(0, Math.round((serviceStartMs - arrivalMs) / 60000)) });
      legs.push({ from_index: previousIndex, to_index: stopIndex, distance_meters: Number(edge.distance_meters), duration_seconds: driveMs / 1000, safety_buffer_seconds: safetyBufferMs / 1000 });
      distance += Number(edge.distance_meters);
      at = completionMs;
      continuousDriveMs += driveMs;
      previousIndex = stopIndex;
      previousStop = stop;
    }
    return {
      feasible: violations.length === 0, blocked: false, violations, blockers: violations.map((item) => item.message),
      sequence: ids, arrivals, legs, pauses, distance_meters: distance,
      estimated_completion_at: new Date(at).toISOString(), source: 'google_routes_api'
    };
  }

  function evaluateReorder(original, proposed, completedIds = []) {
    const current = Array.isArray(original) ? original.map(String) : [];
    const next = Array.isArray(proposed) ? proposed.map(String) : [];
    const completed = new Set((completedIds || []).map(String));
    if (new Set(next).size !== next.length || next.length !== current.length || current.some((id) => !next.includes(id))) return { ok: false, reason: 'A nova sequência precisa conter exatamente as mesmas paradas, sem repetição.' };
    for (const id of completed) {
      if (!current.includes(id) || next.indexOf(id) !== current.indexOf(id)) return { ok: false, reason: 'Entrega concluída não pode ser movida.' };
    }
    return { ok: true, changed: current.some((id, i) => next[i] !== id), original: current, proposed: next };
  }

  function validateParkedLocation(location, parkedConfirmed, now = Date.now()) {
    if (parkedConfirmed !== true) return { ok: false, status: 400, reason: 'Confirme que o veículo está estacionado.' };
    if (!location || typeof location.speed_mps !== 'number' || !Number.isFinite(location.speed_mps) || location.speed_mps < 0 || location.speed_mps > 0.5) {
      return { ok: false, status: 409, reason: 'O GPS não confirmou velocidade zero ou indicou que o veículo pode estar em movimento.' };
    }
    const latitude = location.latitude, longitude = location.longitude, accuracy = location.accuracy_m;
    const captured = Date.parse(location.captured_at || '');
    if (typeof latitude !== 'number' || !Number.isFinite(latitude) || latitude < -90 || latitude > 90 ||
        typeof longitude !== 'number' || !Number.isFinite(longitude) || longitude < -180 || longitude > 180 ||
        typeof accuracy !== 'number' || !Number.isFinite(accuracy) || accuracy < 0 || accuracy > 25 ||
        !Number.isFinite(captured) || captured > now || now - captured >= 60000) {
      return { ok: false, status: 409, reason: 'A posição GPS precisa estar atualizada e ter precisão de até 25 metros.' };
    }
    return { ok: true, location: { latitude, longitude, accuracy_m: accuracy, captured_at: new Date(captured).toISOString(), speed_mps: location.speed_mps } };
  }

  function duplicateByHash(entries, sha256) {
    const hash = String(sha256 || '').toLowerCase();
    return /^[a-f0-9]{64}$/.test(hash) && (entries || []).some((entry) => String(entry.source_sha256 || '').toLowerCase() === hash);
  }

  const destinationIdentity = (value) => fold(clean(value)).replace(/[^A-Z0-9]/g, '');
  const NOT_GROUPABLE = /\bNAO\s+(?:ACEIT(?:A|AR)\s+)?(?:AGRUPAR|CONSOLIDAR)\b|\b(?:ENTREGA|RECEBIMENTO|HORARIOS?)\b.{0,35}\bSEPARAD[AO]S?\b|\bUMA\s+NF\s+(?:POR|A CADA)\s+VEZ\b/;

  function invoiceConstraint(invoice, index, rules) {
    let start = invoice?.window_start ? businessEpoch(String(invoice.window_start)) : -Infinity;
    let end = invoice?.window_end ? businessEpoch(String(invoice.window_end)) : Infinity;
    let deadline = invoice?.deadline_at ? businessEpoch(String(invoice.deadline_at)) : Infinity;
    if ((!Number.isFinite(start) && start !== -Infinity) || (!Number.isFinite(end) && end !== Infinity) || (!Number.isFinite(deadline) && deadline !== Infinity)) return null;
    for (const rule of rules || []) {
      if (rule?.required === false || rule?.obrigatoria === false) continue;
      const target = Number.isInteger(rule?.target_index) ? rule.target_index : Number.isInteger(rule?.targetIndex) ? rule.targetIndex : null;
      const scope = String(rule?.scope || rule?.escopo || '');
      const kind = String(rule?.kind || rule?.tipo || '');
      const association = String(rule?.association_status || rule?.associacao_status || '');
      if (['appointment', 'deadline'].includes(kind) && !['confirmed', 'matched_from_document'].includes(association)) return null;
      if (['appointment', 'deadline'].includes(kind) && target === null && scope !== 'manifesto') return null;
      if (kind === 'appointment' && target === index) {
        const local = rule.at_local || (rule.date && rule.time ? `${rule.date}T${rule.time}` : null);
        const epoch = typeof local === 'string' ? businessEpoch(local) : NaN;
        if (!Number.isFinite(epoch)) return null;
        start = Math.max(start, epoch); end = Math.min(end, epoch);
      }
      if (kind === 'deadline') {
        const applies = scope === 'manifesto' || scope === 'all_except_order' && target !== null && index !== target || scope === 'order' && target === index;
        if (!applies) continue;
        const local = rule.at_local || (rule.date && rule.time ? `${rule.date}T${rule.time}` : null);
        const epoch = typeof local === 'string' ? businessEpoch(local) : NaN;
        if (!Number.isFinite(epoch)) return null;
        deadline = Math.min(deadline, epoch);
      }
    }
    return { start, end, deadline };
  }

  function stopPairCompatibility(first, second, firstIndex, secondIndex, invoices, rules) {
    const identity = (invoice) => [invoice?.recipient, invoice?.address, invoice?.city, invoice?.state].map(destinationIdentity);
    const a = identity(first), b = identity(second);
    if (a.some((part) => !part) || b.some((part) => !part) || a.some((part, index) => part !== b[index])) return { compatible: false, reason: 'destinatário ou endereço não coincide' };
    const serviceA = first?.service_minutes, serviceB = second?.service_minutes;
    const hasServiceA = serviceA !== null && serviceA !== undefined && serviceA !== '';
    const hasServiceB = serviceB !== null && serviceB !== undefined && serviceB !== '';
    if (!hasServiceA || !hasServiceB || Number(serviceA) !== Number(serviceB)) return { compatible: false, reason: 'tempo de atendimento desconhecido ou diferente' };
    const receivingA = destinationIdentity(first?.receiving_conditions || first?.receiving_condition || first?.delivery_conditions || '');
    const receivingB = destinationIdentity(second?.receiving_conditions || second?.receiving_condition || second?.delivery_conditions || '');
    if (receivingA !== receivingB) return { compatible: false, reason: 'condições de recebimento diferentes ou incompletas' };
    const evidence = (rules || []).map((rule) => fold(rule?.original_text || rule?.evidence || rule?.evidencia_original || '')).join(' ');
    if (NOT_GROUPABLE.test(evidence)) return { compatible: false, reason: 'observação exige entregas separadas' };
    const constraintsA = invoiceConstraint(first, firstIndex, rules);
    const constraintsB = invoiceConstraint(second, secondIndex, rules);
    if (!constraintsA || !constraintsB) return { compatible: false, reason: 'vínculo ou horário obrigatório ainda não está confirmado' };
    const start = Math.max(constraintsA.start, constraintsB.start);
    const end = Math.min(constraintsA.end, constraintsB.end);
    const deadline = Math.min(constraintsA.deadline, constraintsB.deadline);
    if (start > end || start > deadline) return { compatible: false, reason: 'agendamentos ou prazos não têm janela comum' };
    return { compatible: true, reason: '' };
  }

  function suggestCompatibleStopGroups(invoices, rules) {
    const entries = Array.isArray(invoices) ? invoices : [];
    const buckets = new Map();
    entries.forEach((invoice, index) => {
      const key = [invoice?.recipient, invoice?.address, invoice?.city, invoice?.state].map(destinationIdentity).join('|');
      if (key === '|||') return;
      if (!buckets.has(key)) buckets.set(key, []);
      buckets.get(key).push(index);
    });
    const groups = [];
    const skipped = [];
    for (const indices of buckets.values()) {
      if (indices.length < 2) continue;
      const clusters = [];
      for (const index of indices) {
        const invoice = entries[index];
        const compatibleCluster = clusters.find((cluster) => cluster.every((otherIndex) => stopPairCompatibility(invoice, entries[otherIndex], index, otherIndex, entries, rules).compatible));
        if (compatibleCluster) compatibleCluster.push(index);
        else {
          if (clusters.length) {
            const reason = stopPairCompatibility(invoice, entries[indices[0]], index, indices[0], entries, rules).reason;
            if (reason) skipped.push({ indices: [indices[0], index], reason });
          }
          clusters.push([index]);
        }
      }
      clusters.filter((cluster) => cluster.length > 1).forEach((cluster) => groups.push(cluster));
    }
    return { groups, skipped };
  }

  function invoiceResolved(invoice) {
    return invoice?.attempt_failed === true || ['entregue', 'insucesso', 'failed'].includes(String(invoice?.delivery_status || '').toLowerCase());
  }

  function invoiceDelivered(invoice) {
    return String(invoice?.delivery_status || '').toLowerCase() === 'entregue';
  }

  function buildDriverTripView(manifestDetails, individualDeliveries) {
    const linkedDeliveryIds = new Set();
    const trips = (manifestDetails || []).filter((detail) => detail?.manifest?.id).map((detail) => {
      const invoices = Array.isArray(detail.invoices) ? detail.invoices : [];
      const stops = Array.isArray(detail.stops) ? detail.stops : [];
      const stopById = new Map(stops.map((stop) => [String(stop.id), stop]));
      const invoiceIds = new Set();
      const invoicesByStop = new Map();
      invoices.forEach((invoice) => {
        if (invoice.entrega_id) linkedDeliveryIds.add(String(invoice.entrega_id));
        const invoiceId = String(invoice.id || `${invoice.parada_id}:${invoice.numero_nf || ''}`);
        if (invoiceIds.has(invoiceId)) return;
        invoiceIds.add(invoiceId);
        const stopId = String(invoice.parada_id || '');
        if (!invoicesByStop.has(stopId)) invoicesByStop.set(stopId, []);
        invoicesByStop.get(stopId).push(invoice);
      });

      const route = (detail.routes || []).find((candidate) => candidate.status === 'active');
      const routeSequence = Array.isArray(route?.sequencia) ? route.sequencia : [];
      const stopIds = [];
      const seenStops = new Set();
      for (const item of routeSequence) {
        const id = String(item && typeof item === 'object' ? item.id || item.stop_id || '' : item || '');
        if (id && stopById.has(id) && !seenStops.has(id)) {
          seenStops.add(id);
          stopIds.push(id);
        }
      }
      stops.slice().sort((a, b) => Number(a.sequencia || 0) - Number(b.sequencia || 0)).forEach((stop) => {
        const id = String(stop.id);
        if (!seenStops.has(id)) {
          seenStops.add(id);
          stopIds.push(id);
        }
      });

      const orderedStops = stopIds.map((id) => ({
        stop: stopById.get(id),
        invoices: invoicesByStop.get(id) || []
      }));
      const deliveryStops = orderedStops.filter((entry) => entry.invoices.length > 0);
      const orderedInvoices = orderedStops.flatMap((entry) => entry.invoices.map((invoice) => ({ invoice, stop: entry.stop })));
      const completedInvoices = orderedInvoices.filter(({ invoice }) => invoiceDelivered(invoice)).length;
      const currentStopIndex = deliveryStops.findIndex((entry) => entry.invoices.some((invoice) => !invoiceResolved(invoice)));
      const currentStop = currentStopIndex >= 0 ? deliveryStops[currentStopIndex] : null;
      const currentInvoice = currentStop?.invoices.find((invoice) => !invoiceResolved(invoice)) || null;
      const completedStops = deliveryStops.filter((entry) => entry.invoices.every(invoiceResolved)).length;
      return {
        detail,
        manifest: detail.manifest,
        route,
        stops: orderedStops,
        invoices: orderedInvoices,
        totalInvoices: orderedInvoices.length,
        totalStops: deliveryStops.length,
        completedInvoices,
        completedStops,
        progressPercent: orderedInvoices.length ? Math.round(completedInvoices / orderedInvoices.length * 100) : 0,
        currentStopIndex,
        currentStopNumber: currentStopIndex >= 0 ? currentStopIndex + 1 : deliveryStops.length,
        currentStop,
        currentInvoice
      };
    });
    const standaloneDeliveries = (individualDeliveries || []).filter((delivery) => !linkedDeliveryIds.has(String(delivery.id)));
    return { trips, standaloneDeliveries, linkedDeliveryIds };
  }

  function restrictionAssociationAudited(restriction, entries) {
    if (!restriction || restriction.associacao_status !== 'confirmed' || !restriction.id || !restriction.manifesto_entrega_id || !restriction.confirmada_por || !restriction.confirmada_em) return false;
    const confirmedAt = Date.parse(restriction.confirmada_em);
    if (!Number.isFinite(confirmedAt)) return false;
    return (entries || []).some((entry) => {
      const details = entry?.detalhes && typeof entry.detalhes === 'object' && !Array.isArray(entry.detalhes) ? entry.detalhes : {};
      return entry?.evento === 'restriction_association_confirmed' &&
        String(entry.ator_id) === String(restriction.confirmada_por) &&
        String(details.restriction_id) === String(restriction.id) &&
        String(details.invoice_id) === String(restriction.manifesto_entrega_id) &&
        String(details.kind) === String(restriction.tipo) &&
        String(details.scope) === String(restriction.escopo) &&
        String(details.order_reference || '') === String(restriction.referencia_pedido || '') &&
        Date.parse(details.confirmed_at || '') === confirmedAt;
    });
  }

  function restrictionAssociationShapeValid(restriction) {
    if (!restriction || restriction.obrigatoria !== true) return true;
    const scope = String(restriction.escopo || '');
    if (restriction.tipo === 'appointment') {
      return scope === 'order' && ['confirmed', 'matched_from_document'].includes(restriction.associacao_status) &&
        Boolean(restriction.manifesto_entrega_id);
    }
    if (restriction.tipo === 'deadline') {
      if (scope === 'manifesto') return restriction.associacao_status === 'matched_from_document' && !restriction.manifesto_entrega_id;
      return scope === 'all_except_order' && ['confirmed', 'matched_from_document'].includes(restriction.associacao_status) &&
        Boolean(restriction.manifesto_entrega_id);
    }
    return scope === 'manifesto';
  }

  function documentRestrictionEvidenceMatches(restriction, evidence, deliveries) {
    if (!restriction || restriction.associacao_status !== 'matched_from_document' || restriction.association_source !== 'document') return false;
    const allowedBases = new Set(['document_order', 'document_invoice_number', 'document_order_and_invoice', 'single_invoice_manifest', 'manifest_scope']);
    if (!allowedBases.has(String(restriction.association_basis || '')) || !String(evidence || '').trim()) return false;
    const candidates = matchOrderRestrictions(parseOperationalNotes(evidence), deliveries);
    return candidates.some((candidate) => candidate.kind === restriction.tipo &&
      candidate.association_status === 'matched_from_document' &&
      candidate.association_source === 'document' &&
      candidate.association_basis === restriction.association_basis &&
      candidate.scope === restriction.escopo &&
      (restriction.target_index === null || restriction.target_index === undefined
        ? candidate.target_index === null
        : candidate.target_index === restriction.target_index));
  }

  return Object.freeze({ fold, clean, manifestRouteLocation, externalNavigationUrl, businessEpoch, isSafeUnlinkedAppointment, parseOperationalNotes, restoreSafetyEquipmentRule, findExplicitOrderInvoice, groupPdfTextItems, findExplicitInvoiceNumbers, extractManifestHeader, extractOcrManifestHeader, matchOrderRestrictions, durationValue, routeMatrixFromElements, provisionalSequence, solveRoute, evaluateSequence, evaluateReorder, validateParkedLocation, duplicateByHash, suggestCompatibleStopGroups, buildDriverTripView, restrictionAssociationAudited, restrictionAssociationShapeValid, documentRestrictionEvidenceMatches });
});
