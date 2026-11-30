/* Recursos metrológicos derivados do manual EM0291-04. Sem acesso ao equipamento. */
(function (global) {
  'use strict';
  const C = global.TACore;
  const N = C.toNumber;
  const profiles = {
    'TA-25N': { min: -25, max: 140, axial: 0.05, radial: 0.01 },
    'TA-35N': { min: -35, max: 140, axial: 0.06, radial: 0.01 },
    'TA-50N': { min: -50, max: 140, axial: 0.07, radial: 0.02 }
  };
  function finite(value, label) {
    const number = N(value);
    if (!Number.isFinite(number)) throw new Error(label + ': informe um número finito.');
    return number;
  }
  function positive(value, label) {
    const n = finite(value, label);
    if (n <= 0) throw new Error(label + ' deve ser maior que zero.');
    return n;
  }
  function phase(value) {
    const s = C.normalizeText(value);
    if (/as_left|as left|asleft|final|apos ajuste/.test(s)) return 'as_left';
    if (/as_found|as found|asfound|preliminar|antes do ajuste/.test(s)) return 'as_found';
    return 'unspecified';
  }
  function temperature(value, from, to) {
    let n = finite(value, 'Temperatura');
    if (!['°C', '°F', 'K'].includes(from) || !['°C', '°F', 'K'].includes(to)) throw new Error('Unidade de temperatura desconhecida.');
    if (from === '°F') n = (n - 32) / 1.8;
    if (from === 'K') n -= 273.15;
    if (n < -273.15) throw new Error('Temperatura abaixo do zero absoluto.');
    return to === '°F' ? n * 1.8 + 32 : to === 'K' ? n + 273.15 : n;
  }
  function linear(value, a, b, c, d) {
    [value, a, b, c, d] = [value, a, b, c, d].map(x => finite(x, 'Escala'));
    if (!(b > a) || d === c) throw new Error('Escala inválida: entrada crescente e saída com amplitude não nula são obrigatórias.');
    const result = c + (value - a) * (d - c) / (b - a);
    if (!Number.isFinite(result)) throw new Error('Conversão fora dos limites numéricos.');
    return result;
  }
  function nativeExpected(point, session) {
    const m = session.measurement;
    if (point.expected !== '' && point.expected != null) return finite(point.expected, 'Esperado');
    if (m.mode === 'linear') return linear(point.ref, session.instrument.rangeMin, session.instrument.rangeMax, m.signalMin, m.signalMax);
    return m.mode === 'temperature' ? temperature(point.ref, session.instrument.unit, m.signalUnit) : finite(point.ref, 'Referência');
  }
  function prepare(point, session) {
    const m = session.measurement;
    const selectedUnit = m.mode === 'direct' ? session.instrument.unit : m.signalUnit;
    if (point.rawSignalUnit && point.rawSignalUnit !== selectedUnit) throw new Error('A leitura está em '+point.rawSignalUnit+'. Configure o modo e a unidade do sinal antes de analisar.');
    const ref = N(point.ref), measured = N(point.measured);
    if (!Number.isFinite(ref) || !Number.isFinite(measured)) return { ref: NaN, measured: NaN, expected: '' };
    const expected = nativeExpected(point, session);
    let actual = measured, target = expected;
    if (m.mode === 'linear') {
      const a = finite(m.signalMin, 'Sinal mínimo'), b = finite(m.signalMax, 'Sinal máximo');
      // A saída pode ser inversa; a transformação inversa conserva o sinal do erro.
      if (a === b) throw new Error('Sinal mínimo e máximo não podem ser iguais.');
      const lo = Math.min(a, b), hi = Math.max(a, b);
      const tlo = a < b ? session.instrument.rangeMin : session.instrument.rangeMax;
      const thi = a < b ? session.instrument.rangeMax : session.instrument.rangeMin;
      actual = linear(measured, lo, hi, tlo, thi);
      target = linear(expected, lo, hi, tlo, thi);
    } else if (m.mode === 'temperature') {
      actual = temperature(measured, m.signalUnit, session.instrument.unit);
      target = temperature(expected, m.signalUnit, session.instrument.unit);
    } else if (m.mode !== 'direct') throw new Error('Modo de medição desconhecido.');
    if (!Number.isFinite(actual - target)) throw new Error('Desvio fora dos limites numéricos.');
    return { ref: target, measured: actual, expected: target, rawReference: ref, rawMeasured: measured,
      rawExpected: expected, signalError: measured - expected, signalUnit: m.mode === 'direct' ? session.instrument.unit : m.signalUnit };
  }
  function validateStandard(s) {
    if (!['internal', 'external', 'external_std'].includes(s.reference)) throw new Error('Referência de controle inválida.');
    if (s.curve !== 'CVD') return;
    positive(s.r0, 'R0');
    ['a', 'b', 'c'].forEach(k => finite(s[k], 'Coeficiente CVD ' + k.toUpperCase()));
    if (!(finite(s.high, 'Limite superior') > finite(s.low, 'Limite inferior'))) throw new Error('Faixa do padrão inválida.');
    if (!String(s.certificate || '').trim()) throw new Error('Informe o certificado de origem dos coeficientes CVD.');
  }
  function warnings(session) {
    const out = [], p = profiles[session.setup.calibrator];
    if (p) session.points.forEach((point, i) => {
      const ref = N(point.ref);
      if (!Number.isFinite(ref)) return;
      let c; try { c = temperature(ref, session.instrument.unit, '°C'); } catch (_) { return; }
      if (c < p.min || c > p.max) out.push('Ponto ' + (i + 1) + ': fora da faixa nominal do ' + session.setup.calibrator + ' (' + p.min + ' a ' + p.max + ' °C; ambiente de referência 20 °C).');
      if (session.standard.low !== '' && session.standard.high !== '' && (c < N(session.standard.low) || c > N(session.standard.high))) out.push('Ponto ' + (i + 1) + ': fora da faixa cadastrada do padrão.');
    });
    if (session.setup.insert === 'spheres') out.push('Microesferas: as especificações usuais do bloco não se aplicam; justifique o método e a referência externa (manual, p. 35).');
    if (session.points.some(p => N(p.ref) < 0)) out.push('Temperaturas negativas: conferir sequência decrescente, gelo e secagem do insert (manual, p. 30).');
    if (Number.isFinite(C.toNumber(session.environment.ambientTemp)) && (C.toNumber(session.environment.ambientTemp) < 20 || C.toNumber(session.environment.ambientTemp) > 26)) out.push('Ambiente fora de 20–26 °C: revisar efeitos na exatidão das entradas (manual, p. 3).');
    if (session.input.kind === 'TC' && session.input.cjc === 'internal') out.push('Junta fria interna: avaliar a contribuição de compensação ao orçamento.');
    if (session.standard.dueDate && session.environment.date > session.standard.dueDate) out.push('A data do ensaio é posterior à próxima calibração cadastrada para o padrão.');
    if (session.setup.calibrator && session.standard.calibrationDate && session.environment.date < session.standard.calibrationDate) out.push('A calibração cadastrada do padrão é posterior à data do ensaio.');
    return [...new Set(out)];
  }
  function component(item, session) {
    if (!item.source || !item.evidence) throw new Error('Cada componente precisa de nome e origem/justificativa.');
    const value = finite(item.value, item.source);
    if (value < 0) throw new Error('Componente de incerteza negativo.');
    let u;
    if (item.distribution === 'standard') u = value;
    else if (item.distribution === 'expanded') u = value / positive(item.divisor, 'Fator k');
    else if (item.distribution === 'rectangular') u = value / Math.sqrt(3); // meia amplitude
    else if (item.distribution === 'resolution') u = value / Math.sqrt(12); // incremento
    else throw new Error('Distribuição desconhecida.');
    if (item.unit !== session.instrument.unit) {
      if (item.unit === session.measurement.signalUnit && session.measurement.mode === 'linear') u *= Math.abs((session.instrument.rangeMax - session.instrument.rangeMin) / (session.measurement.signalMax - session.measurement.signalMin));
      else if (['°C', '°F', 'K'].includes(item.unit) && ['°C', '°F', 'K'].includes(session.instrument.unit)) u *= item.unit === '°F' ? (session.instrument.unit === '°F' ? 1 : 1 / 1.8) : (session.instrument.unit === '°F' ? 1.8 : 1);
      else throw new Error('Unidade incompatível no componente ' + item.source);
    }
    if (!Number.isFinite(u)) throw new Error('Incerteza não finita.');
    return { source: item.source, detail: item.evidence + ' · ' + item.distribution + ' · valor ' + value + ' ' + item.unit,
      type: 'B', value, divisor: value && u ? value / u : 1, u };
  }
  function timestamp(value) {
    const s = String(value || '').trim();
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(s)) throw new Error('Data/hora deve ser ISO com fuso: 2026-11-13T10:00:00-03:00.');
    const date = s.slice(0, 10), day = Date.parse(date + 'T00:00:00Z');
    if (!Number.isFinite(day) || new Date(day).toISOString().slice(0, 10) !== date) throw new Error('Data impossível.');
    if (Number(s.slice(11,13))>23 || Number(s.slice(14,16))>59 || Number(s.slice(17,19))>59) throw new Error('Horário inválido.');
    const t = Date.parse(s);
    if (!Number.isFinite(t)) throw new Error('Horário inválido.');
    return t;
  }
  function loggerCSV(text, timeColumn, channels) {
    const lines = String(text).replace(/^\uFEFF/, '').trim().split(/\r?\n/);
    if (lines.length > 250001) throw new Error('Limite de 250.000 amostras excedido; nenhum dado foi salvo.');
    const delimiter = lines[0].includes(';') ? ';' : lines[0].includes('\t') ? '\t' : ',';
    const headers = lines.shift().split(delimiter).map(s => s.trim());
    if (!channels.length || channels.some(i => i === timeColumn || i < 0 || i >= headers.length)) throw new Error('Selecione canais diferentes da coluna de tempo.');
    const samples = lines.map((line, i) => {
      const cells = line.split(delimiter).map(s => s.trim());
      if (cells.length !== headers.length) throw new Error('Quantidade de colunas inválida na linha ' + (i + 2));
      return { time: timestamp(cells[timeColumn]), values: channels.map(c => finite(cells[c], 'Linha ' + (i + 2) + ', canal ' + headers[c])) };
    });
    if (!samples.length) throw new Error('Nenhuma amostra.');
    for (let i = 1; i < samples.length; i++) if (samples[i].time <= samples[i - 1].time) throw new Error('Timestamps devem ser únicos e crescentes; confira a linha ' + (i + 2));
    return { headers, channels: channels.map(c => headers[c]), samples };
  }
  function stability(samples, channel, seconds, maxRange, maxDrift, maxGap) {
    [seconds, maxGap] = [positive(seconds, 'Janela'), positive(maxGap, 'Intervalo máximo')];
    [maxRange, maxDrift].forEach(n => { if (!Number.isFinite(n) || n < 0) throw new Error('Limites de estabilidade inválidos.'); });
    if (samples.length < 2) return { verified: false, reason: 'Menos de duas amostras.' };
    const end = samples[samples.length - 1].time, start = end - seconds * 1000;
    let first = samples.findIndex(s => s.time >= start);
    if (first > 0 && samples[first].time > start) first--;
    const window = samples.slice(Math.max(0, first));
    const values = window.map(s => finite(s.values[channel], 'Canal'));
    const mean = values.reduce((a, b) => a + b, 0) / values.length;
    let min = Infinity, max = -Infinity, xx = 0, xy = 0, sx = 0, sy = 0, gap = 0;
    window.forEach((s, i) => { const x = (s.time - window[0].time) / 1000, y = values[i]; min = Math.min(min, y); max = Math.max(max, y); sx += x; sy += y; xx += x*x; xy += x*y; if (i) gap = Math.max(gap, (s.time - window[i-1].time)/1000); });
    const n = window.length, denominator = n * xx - sx * sx;
    const slope = denominator ? (n * xy - sx * sy) / denominator : null;
    const duration = (end - window[0].time) / 1000;
    const verified = duration >= seconds && gap <= maxGap && max - min <= maxRange && slope !== null && Math.abs(slope) <= maxDrift;
    return { verified, n, duration, min, max, range: max - min, mean, sigma: n > 1 ? Math.sqrt(values.reduce((a,v) => a+(v-mean)**2,0)/(n-1)) : null, slope, maxGap: gap,
      reason: verified ? 'Critérios atendidos na janela observada.' : 'Janela incompleta, lacunas ou limites excedidos.' };
  }
  function thermostat(cycles, cfg) {
    if (!Array.isArray(cycles) || !cycles.length) throw new Error('Informe as medições de abertura e fechamento do termostato.');
    const rows = cycles.map(c => ({ open: finite(c.open, 'Abertura'), close: finite(c.close, 'Fechamento'), hysteresis: Math.abs(N(c.open)-N(c.close)) }));
    const stats = key => { const v=rows.map(r=>r[key]), mean=v.reduce((a,b)=>a+b,0)/v.length; return {mean, min:Math.min(...v), max:Math.max(...v), s:v.length>1 ? Math.sqrt(v.reduce((a,b)=>a+(b-mean)**2,0)/(v.length-1)) : null}; };
    let conforms = null;
    if (rows.length >= 3 && cfg && cfg.target !== '' && cfg.tolerance !== '' && cfg.maxHysteresis !== '') {
      const target=finite(cfg.target,'Setpoint'), tol=finite(cfg.tolerance,'Tolerância'), maxH=finite(cfg.maxHysteresis,'Histerese máxima');
      if(tol<0 || maxH<0) throw new Error('Limites negativos.');
      conforms=rows.every(r=>Math.abs(r[cfg.event === 'close' ? 'close':'open']-target)<=tol && r.hysteresis<=maxH);
    }
    return {rows, opening:stats('open'), closing:stats('close'), hysteresis:stats('hysteresis'), conforms,
      reason:rows.length<3?'O manual recomenda no mínimo três pares de abertura e fechamento.':conforms===null?'Informe os critérios do procedimento para uma decisão.':'Critérios de setpoint e histerese aplicados a cada par de medições.'};
  }
  // Segmenta documentos por cabeçalhos e fase, mantendo página e linha física.
  function reportSections(pages) {
    const official = global.TAPresys && global.TAPresys.parsePDF(pages);
    if (official) return official.sections;
    const tags = new Set();
    pages.forEach(page => {
      for (const match of String(page.text).matchAll(/\bTAG\s*[:=]\s*([A-Za-z0-9_.\/-]+)/gi)) tags.add(match[1].toUpperCase());
    });
    if (tags.size > 1) throw new Error('O PDF contém TAGs diferentes. Separe o arquivo por tarefa para não misturar instrumentos.');
    const sections = []; let current = null, currentPhase = 'unspecified';
    pages.forEach(page => String(page.text).split(/\r?\n/).forEach((line, index) => {
      const ph = phase(line); if (ph !== 'unspecified') { if (ph !== currentPhase) current = null; currentPhase = ph; }
      const normalized = C.normalizeText(line);
      const isHeader = /referencia|ref corr|calibracao|ponto|gerado|setpoint/.test(normalized) && /obtido|medido|encontrado|indicado|media|leitura/.test(normalized);
      if (isHeader) {
        const parsed = C.parseTable(line);
        const pointColumn = parsed.headers.findIndex(h => /^ponto(?:\s|$)/.test(C.normalizeText(h)));
        if (parsed.mapping.ref < 0 && pointColumn >= 0) parsed.mapping.ref = pointColumn;
        if (parsed.mapping.ref < 0 && parsed.mapping.expected >= 0) parsed.mapping.ref = parsed.mapping.expected;
        if (parsed.mapping.ref < 0 || parsed.mapping.measured < 0) { current = null; return; }
        current = { phase:currentPhase, header:line, parsed, lines:[], sources:[] }; sections.push(current); return;
      }
      if (!current || !line.trim() || /^(pagina|page|total|resumo|data|assinatura|n de serie|nº)/.test(normalized)) return;
      // A numeric-leading row belongs to the active table. Errors are reported,
      // never silently discarded after recognizing a table header.
      if (/^\s*(?:[+−\-]?\d|OVER\b|UNDER\b|\?)/i.test(line)) { current.lines.push(line); current.sources.push({page:page.page,line:index+1}); }
    }));
    let count=0;
    const result=sections.filter(s=>s.lines.length).map(s=>{
      const recognizedUnits=/(^|[;\t ]+)([+−\-]?(?:\d+(?:[.,]\d+)?|[.,]\d+)(?:[eE][+\-]?\d+)?)\s*(°C|ºC|°F|K|mA|mV|Ω|%)(?=$|[;\t ]+)/g;
      const normalizedLines=s.lines.map(line=>line.replace(recognizedUnits, '$1$2'));
      const parsed=C.parseTable(s.header+'\n'+normalizedLines.join('\n'));
      const pointColumn=parsed.headers.findIndex(h=>/^ponto(?:\s|$)/.test(C.normalizeText(h)));
      if(parsed.mapping.ref<0 && pointColumn>=0) parsed.mapping.ref=pointColumn;
      if(parsed.mapping.ref<0 && parsed.mapping.expected>=0) parsed.mapping.ref=parsed.mapping.expected;
      if(pointColumn>=0 && !/referencia|gerado|setpoint/.test(C.normalizeText(s.header))) parsed.mapping.ref=pointColumn;
      const points=C.rowsToPoints(parsed,parsed.mapping);
      if(points.length!==s.sources.length) throw new Error('Uma linha da tabela não foi reconhecida. Confira a página '+s.sources[0].page+'.');
      points.forEach((p,i)=>{
        const delimiter=parsed.delimiter, rawCells=s.lines[i].trim().split(delimiter==='ws'?/\s{2,}/:delimiter);
        const measuredHeader=parsed.headers[parsed.mapping.measured] || '';
        const unitMatch=(String(rawCells[parsed.mapping.measured] || '')+' '+measuredHeader).match(/(?:^|\s|\()(mA|mV|°C|ºC|°F|K|Ω)(?=\s|\)|$)/);
        Object.assign(p,{phase:s.phase,rawSignalUnit:unitMatch?unitMatch[1].replace('ºC','°C'):null});
      }); count+=points.length;
      return {phase:s.phase,points};
    });
    if(count>1000) throw new Error('Relatório com mais de 1.000 pontos: divida o documento por tarefa, sem truncamento.');
    if(!result.length) throw new Error('Nenhuma tabela de resultados reconhecida. Exporte os resultados como CSV e importe o arquivo.');
    return result;
  }
  global.TAManual = { profiles, phase, temperature, linear, nativeExpected, prepare, validateStandard, warnings, component, timestamp, loggerCSV, stability, thermostat, reportSections };
})(window);
