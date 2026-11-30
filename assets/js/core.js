/*
 * TA-25N LAB — núcleo de dados, cálculo metrológico e importação.
 * Sem dependências externas. Exposto em window.TACore.
 */
(function (global) {
  'use strict';

  const VERSION = '2.1.0';
  const STORAGE_KEY = 'ta25n.lab.session.v1';
  const ARCHIVE_KEY = 'ta25n.lab.archive.v2';
  const MAX_POINTS = 1000;

  const TYPE_LABELS = {
    transmissor: 'Transmissor de temperatura',
    rtd: 'Sensor RTD / Pt100',
    termopar: 'Termopar',
    indicador: 'Indicador / termômetro',
    termostato: 'Termostato / termochave',
    outro: 'Outro instrumento'
  };

  const TOLERANCE_LABELS = {
    percent_fs: '% do span (legado)',
    percent_span: '% do span',
    percent_full_scale: '% do fundo de escala informado',
    percent_reading: '% da leitura',
    absolute: 'Valor absoluto'
  };

  const RULE_LABELS = {
    simple: 'Aceitação simples (|E| ≤ T)',
    guard_band: 'Faixa de guarda (|E| ≤ T − U)',
    shared_risk: 'Risco compartilhado (|E| ≤ T, U declarada)'
  };

  const DIRECTION_LABELS = { up: 'Subida', down: 'Descida' };

  const HEADER_PATTERNS = {
    direction: [/sentido/, /direcao/, /direction/, /\bup\b/, /\bdown\b/ ],
    time: [/hora/, /horario/, /\btime\b/, /timestamp/, /\bdata\b/, /\bdate\b/],
    stability: [/estabilidade/, /stability/, /\bstab\b/],
    expected: [/esperado/, /expected/],
    error: [/^erro\b/, /\berror\b/, /desvio/, /deviation/],
    measured: [
      /media/, /indicado/, /indicacao/, /medido/, /medicao/, /obtido/,
      /encontrado/, /valor lido/, /leitura do instrumento/, /measured/,
      /reading/, /\buut\b/, /output/
    ],
    ref: [
      /ref\s*corr/, /referencia corrigida/, /valor convencional/, /referencia/,
      /\breference\b/, /valor de referencia/, /true value/, /padrao/,
      /\bstandard\b/, /setpoint/, /gerado/, /generated/, /nominal/, /calibracao/
    ],
    unit: [/unidade/, /\bunit\b/, /°c/, /ºc/]
  };

  /* Prioridade de reconhecimento de cabeçalhos. A referência corrigida e a
     média das leituras têm preferência nos relatórios do TA-25N, evitando que
     colunas como “Leitura 1” ou “Calibração” sejam confundidas com o valor
     convencional do padrão. */
  const HEADER_PRIORITY = {
    ref: [
      [/ref\s*corr|referencia corrigida|valor convencional/, 100],
      [/^ref(erencia)?\b|referencia|reference/, 90],
      [/valor de referencia|true value/, 86],
      [/calibracao|calibration|setpoint|gerado|generated|nominal/, 62],
      [/padrao|standard/, 50]
    ],
    measured: [
      [/\bmedia\b|media das leituras|indicacao|encontrado|valor encontrado/, 100],
      [/valor lido|medido|medicao|obtido|indicado|measured|reading|output|\buut\b/, 84],
      [/leitura\s*\d?/, 42]
    ],
    direction: [[/sentido|direcao|direction|subida|descida|\bup\b|\bdown\b/, 80]],
    time: [[/hora|horario|\btime\b|timestamp|\bdata\b|\bdate\b/, 70]],
    stability: [[/estabilidade|stability|\bstab\b/, 70]],
    expected: [[/esperado|expected/, 70]],
    error: [[/^erro\b|\berror\b|desvio|deviation/, 70]],
    unit: [[/unidade|\bunit\b|°c|ºc/, 40]]
  };

  /* ------------------------------------------------------------------ */
  /* Utilidades                                                          */
  /* ------------------------------------------------------------------ */

  function uid(prefix) {
    return (prefix || 'id') + '-' + Date.now().toString(36) + '-' +
      Math.random().toString(36).slice(2, 7);
  }

  function pad2(n) { return String(n).padStart(2, '0'); }

  function isoDate(d) {
    const dt = d || new Date();
    return dt.getFullYear() + '-' + pad2(dt.getMonth() + 1) + '-' + pad2(dt.getDate());
  }

  function nowISO() { return new Date().toISOString(); }

  function clone(value) {
    return value == null ? value : JSON.parse(JSON.stringify(value));
  }

  function isObject(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
  }

  function mergeDeep(base, over) {
    if (Array.isArray(base)) {
      return Array.isArray(over) ? clone(over) : clone(base);
    }
    if (isObject(base) && isObject(over)) {
      const out = {};
      Object.keys(base).forEach(function (key) {
        out[key] = mergeDeep(base[key], over[key]);
      });
      Object.keys(over).forEach(function (key) {
        if (!(key in out)) out[key] = clone(over[key]);
      });
      return out;
    }
    return over === undefined ? clone(base) : clone(over);
  }

  function toNumber(value) {
    if (typeof value === 'number') return Number.isFinite(value) ? value : NaN;
    if (value == null) return NaN;
    let s = String(value).trim();
    if (!s) return NaN;
    s = s.replace(/−/g, '-');
    // Validate the entire token before normalizing recognized separators.
    const match = /^([+-]?)([^eE]+)([eE][+-]?\d+)?$/.exec(s);
    if (!match) return NaN;
    let mantissa = match[2];
    if (/^\d{1,3}(?:\.\d{3})+,\d+$/.test(mantissa)) {
      mantissa = mantissa.replace(/\./g, '').replace(',', '.');
    } else if (/^\d{1,3}(?:,\d{3})+\.\d+$/.test(mantissa)) {
      mantissa = mantissa.replace(/,/g, '');
    } else if (/^(?:\d+(?:[.,]\d+)?|[.,]\d+)$/.test(mantissa)) {
      mantissa = mantissa.replace(',', '.');
    } else return NaN;
    s = match[1] + mantissa + (match[3] || '');
    const n = Number(s);
    return Number.isFinite(n) ? n : NaN;
  }

  /* Decodifica os bytes antes de interpretar cabeçalhos e valores do CSV. */
  function decodeTextBuffer(buffer) {
    const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
    const utf32 = bytes.length >= 4 && (
      (bytes[0] === 0xff && bytes[1] === 0xfe && bytes[2] === 0 && bytes[3] === 0) ||
      (bytes[0] === 0 && bytes[1] === 0 && bytes[2] === 0xfe && bytes[3] === 0xff)
    );
    if (utf32) throw new Error('Arquivo UTF-32 não suportado. Exporte novamente como CSV UTF-8.');
    let encoding = 'utf-8';
    let text;
    if (bytes[0] === 0xff && bytes[1] === 0xfe) encoding = 'utf-16le';
    else if (bytes[0] === 0xfe && bytes[1] === 0xff) encoding = 'utf-16be';
    try {
      text = new TextDecoder(encoding, { fatal: true }).decode(bytes);
    } catch (error) {
      // A BOM identifica a codificação; não reinterpretar UTF-16/UTF-8
      // explicitamente identificados quando os bytes estão malformados.
      const utf8BOM = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;
      if (encoding !== 'utf-8' || utf8BOM) throw new Error('Codificação inválida no arquivo. Exporte novamente como CSV UTF-8.');
      encoding = 'windows-1252';
      text = new TextDecoder(encoding, { fatal: true }).decode(bytes);
    }
    text = text.replace(/^\uFEFF/, '');
    if (text.includes('\u0000')) throw new Error('Arquivo binário ou UTF-16 sem identificação. Salve novamente como CSV UTF-8.');
    if (text.includes('\uFFFD')) throw new Error('O arquivo já contém caracteres perdidos (�). Exporte novamente a partir do arquivo original como CSV UTF-8.');
    return { text: text, encoding: encoding };
  }

  async function readTextFile(file) {
    return decodeTextBuffer(await file.arrayBuffer()).text;
  }

  function isNumericLike(value) {
    if (typeof value === 'number') return Number.isFinite(value);
    if (value == null) return false;
    const s = String(value).trim();
    if (!s || !/\d/.test(s)) return false;
    return Number.isFinite(toNumber(s));
  }

  function round(value, digits) {
    if (!Number.isFinite(value)) return value;
    const f = Math.pow(10, digits == null ? 4 : digits);
    return Math.round((value + Number.EPSILON) * f) / f;
  }

  function fmt(value, digits, unit) {
    if (value == null || !Number.isFinite(Number(value))) return '—';
    const d = digits == null ? 2 : digits;
    const text = new Intl.NumberFormat('pt-BR', {
      minimumFractionDigits: d,
      maximumFractionDigits: d
    }).format(Number(value));
    return unit ? text + ' ' + unit : text;
  }

  function fmtSigned(value, digits, unit) {
    if (value == null || !Number.isFinite(Number(value))) return '—';
    const text = fmt(value, digits, unit);
    return Number(value) > 0 ? '+' + text : text;
  }

  function fmtPercent(value, digits) {
    return fmt(value, digits == null ? 1 : digits) + '%';
  }

  function formatDate(iso) {
    if (!iso) return '—';
    const m = String(iso).match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (!m) return String(iso);
    return m[3] + '/' + m[2] + '/' + m[1];
  }

  function formatDateTime(iso) {
    if (!iso) return '—';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return String(iso);
    return d.toLocaleString('pt-BR', {
      day: '2-digit', month: '2-digit', year: 'numeric',
      hour: '2-digit', minute: '2-digit'
    });
  }

  function escapeHTML(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function normalizeText(value) {
    return String(value == null ? '' : value)
      .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .toLowerCase().replace(/[^a-z0-9°º]+/g, ' ').trim();
  }

  function getPath(obj, path) {
    return path.split('.').reduce(function (acc, key) {
      return acc == null ? undefined : acc[key];
    }, obj);
  }

  function setPath(obj, path, value) {
    const keys = path.split('.');
    let cur = obj;
    for (let i = 0; i < keys.length - 1; i += 1) {
      if (!isObject(cur[keys[i]])) cur[keys[i]] = {};
      cur = cur[keys[i]];
    }
    cur[keys[keys.length - 1]] = value;
  }

  /* ------------------------------------------------------------------ */
  /* Modelo                                                              */
  /* ------------------------------------------------------------------ */

  function defaultSession() {
    return {
      version: VERSION,
      id: 'ENS-' + Date.now().toString(36).toUpperCase(),
      createdAt: nowISO(),
      updatedAt: nowISO(),
      lab: {
        name: 'Laboratório de Metrologia',
        logo: null,
        footer: ''
      },
      instrument: {
        tag: '',
        description: '',
        serial: '',
        model: 'TA-25N',
        manufacturer: 'Presys',
        type: 'transmissor',
        rangeMin: 0,
        rangeMax: 150,
        unit: '°C',
        location: '',
        sector: ''
      },
      origin: {
        equipment: 'Presys TA-25N',
        model: 'TA-25N',
        serial: '',
        firmware: '',
        report: ''
      },
      standard: {
        id: '',
        certificate: '',
        uncertainty: 0.05,
        k: 2,
        reference: 'external', curve: 'table', r0: '', a: '', b: '', c: '', low: '', high: '', calibrationDate: '', dueDate: ''
      },
      environment: {
        date: '',
        technician: '',
        certificate: '',
        procedure: '',
        ambientTemp: 23,
        humidity: 50,
        notes: ''
      },
      task: { id: '', selectedPhase: 'auto', uncertaintyStatus: 'declared', createdDate: '', inputRange: '', outputRange: '', sensor: '', stabilizationSeconds: '', scanny: '', pdf: '', v: '' },
      measurement: { mode: 'direct', signalUnit: '°C', signalMin: 4, signalMax: 20 },
      setup: { calibrator: 'TA-25N', insert: 'standard', insertId: '', immersion: '', fit: '', justification: '' },
      input: { kind: 'RTD', subtype: 'Pt-100', wires: 4, scale: 'ITS-90', cjc: 'internal', cjcValue: '' },
      audit: [],
      thermostat: { cycles: [], target: '', tolerance: '', maxHysteresis: '', event: 'open' },
      tolerance: { mode: 'percent_span', value: 0.5, fullScale: '' },
      decision: { rule: 'simple' },
      uncertainty: {
        resolution: 0.01,
        repeatability: 0,
        stability: 0.02,
        useAutoRepeatability: true,
        components: []
      },
      points: [],
      meta: {
        demo: false,
        source: '',
        importedAt: '',
        file: null
      }
    };
  }

  function normalizeSession(raw) {
    const session = mergeDeep(defaultSession(), raw || {});
    if (!raw || !raw.setup || !raw.setup.calibrator) {
      const model = String(session.origin.model || session.origin.equipment || '').match(/TA-(?:25|35|50)N/i);
      session.setup.calibrator = model ? model[0].toUpperCase() : 'other';
    }
    if (!session.id) session.id = 'ENS-' + Date.now().toString(36).toUpperCase();
    if (!session.createdAt) session.createdAt = nowISO();
    session.updatedAt = session.updatedAt || nowISO();
    session.version = VERSION;
    if (Array.isArray(session.points) && session.points.length > MAX_POINTS) {
      throw new Error('Limite de ' + MAX_POINTS + ' pontos excedido. Divida o arquivo; nenhum ponto foi importado.');
    }
    session.points = (Array.isArray(session.points) ? session.points : [])
      .map(function (p, index) {
        const point = mergeDeep({
          id: 'p-' + index,
          ref: '',
          measured: '',
          expected: '',
          direction: 'up',
          time: '',
          stability: '',
          note: '', phase: 'unspecified'
        }, p || {});
        // Compatibilidade: aceitar registros antigos sem expor os campos removidos.
        delete point.cycle; delete point.repetition; delete point.source;
        if (!point.id) point.id = 'p-' + index;
        if (!['unspecified', 'as_found', 'as_left'].includes(point.phase)) throw new Error('Fase inválida no ponto ' + (index + 1));
        point.direction = normalizeDirection(point.direction) || 'up';
        return point;
      });
    if (!session.instrument.description) {
      session.instrument.description = TYPE_LABELS[session.instrument.type] || '';
    }
    if (!session.instrument.sector) {
      session.instrument.sector = session.instrument.location || '';
    }
    session.meta = mergeDeep({
      demo: false,
      source: '',
      importedAt: '',
      file: null
    }, session.meta || {});
    return session;
  }

  /* ------------------------------------------------------------------ */
  /* Metrologia                                                          */
  /* ------------------------------------------------------------------ */

  function normalizeDirection(value) {
    const s = normalizeText(value);
    if (/desc|down|retorno|invers|↓/.test(s)) return 'down';
    if (/sub|up|asc|cres|↑/.test(s)) return 'up';
    return null;
  }

  function spanOf(session) {
    const a = toNumber(session.instrument.rangeMin);
    const b = toNumber(session.instrument.rangeMax);
    if (!Number.isFinite(a) || !Number.isFinite(b)) return NaN;
    return b > a ? b - a : NaN;
  }

  function toleranceFor(ref, session) {
    const value = toNumber(session.tolerance.value);
    if (!Number.isFinite(value) || value < 0) return NaN;
    switch (session.tolerance.mode) {
      case 'absolute':
        return value;
      case 'percent_reading':
        return Math.abs(toNumber(ref)) * value / 100;
      case 'percent_full_scale': {
        const fs = toNumber(session.tolerance.fullScale);
        return Number.isFinite(fs) && fs > 0 ? fs * value / 100 : NaN;
      }
      case 'percent_span':
      case 'percent_fs':
      default:
        return spanOf(session) * value / 100;
    }
  }

  function decisionPass(error, tolerance, expandedU, rule) {
    if (!Number.isFinite(tolerance) || tolerance < 0 || !Number.isFinite(error)) return null;
    const e = Math.abs(error);
    if (rule === 'guard_band') {
      if (!Number.isFinite(expandedU) || expandedU < 0 || expandedU > tolerance) return null;
      return e <= tolerance - expandedU;
    }
    if (rule !== 'simple' && rule !== 'shared_risk') return null;
    return e <= tolerance + 1e-12 * Math.max(1, e, tolerance);
  }

  function linearRegression(points) {
    const arr = points.filter(function (p) {
      return Number.isFinite(p.ref) && Number.isFinite(p.measured);
    });
    if (arr.length < 2) return null;
    const n = arr.length;
    let sx = 0, sy = 0, sxx = 0, sxy = 0, syy = 0;
    arr.forEach(function (p) {
      sx += p.ref; sy += p.measured;
      sxx += p.ref * p.ref; sxy += p.ref * p.measured;
      syy += p.measured * p.measured;
    });
    const xbar = sx / n;
    const ybar = sy / n;
    const denom = sxx - n * xbar * xbar;
    if (Math.abs(denom) < 1e-12) return null;
    const a = (sxy - n * xbar * ybar) / denom;
    const b = ybar - a * xbar;
    let ssRes = 0, ssTot = 0;
    arr.forEach(function (p) {
      const fit = a * p.ref + b;
      ssRes += Math.pow(p.measured - fit, 2);
      ssTot += Math.pow(p.measured - ybar, 2);
    });
    if (syy === 0) ssTot = 0;
    return {
      n: n,
      slope: a,
      intercept: b,
      r2: ssTot > 0 ? 1 - ssRes / ssTot : 1,
      residualStd: n > 2 ? Math.sqrt(ssRes / (n - 2)) : null
    };
  }

  function hysteresis(points) {
    const groups = new Map();
    points.forEach(function (p) {
      if (!Number.isFinite(p.ref) || !Number.isFinite(p.measured)) return;
      const key = p.ref.toFixed(3);
      if (!groups.has(key)) groups.set(key, { ref: p.ref, up: [], down: [] });
      const g = groups.get(key);
      (p.direction === 'down' ? g.down : g.up).push(p.measured);
    });
    let max = null;
    let refAtMax = null;
    let pairs = 0;
    groups.forEach(function (g) {
      if (g.up.length && g.down.length) {
        const up = g.up.reduce(function (a, b) { return a + b; }, 0) / g.up.length;
        const down = g.down.reduce(function (a, b) { return a + b; }, 0) / g.down.length;
        const diff = Math.abs(up - down);
        pairs += 1;
        if (max == null || diff > max) { max = diff; refAtMax = g.ref; }
      }
    });
    return { max: max, ref: refAtMax, pairs: pairs };
  }

  function repeatability(points) {
    const groups = new Map();
    points.forEach(function (p) {
      if (!Number.isFinite(p.ref) || !Number.isFinite(p.measured)) return;
      const key = p.ref.toFixed(3) + '|' + p.direction;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(p.measured);
    });
    let ss = 0;
    let dof = 0;
    let groupsUsed = 0;
    groups.forEach(function (values) {
      if (values.length < 2) return;
      const mean = values.reduce(function (a, b) { return a + b; }, 0) / values.length;
      values.forEach(function (v) { ss += Math.pow(v - mean, 2); });
      dof += values.length - 1;
      groupsUsed += 1;
    });
    return {
      s: dof > 0 ? Math.sqrt(ss / dof) : null,
      dof: dof,
      groups: groupsUsed
    };
  }

  function nonNegative(value) {
    const n = toNumber(value);
    return n >= 0 ? n : NaN;
  }
  function positive(value) {
    const n = toNumber(value);
    return n > 0 ? n : NaN;
  }

  function uncertaintyBudget(session, evaluatedPoints) {
    const s = session;
    const uStd = nonNegative(s.standard.uncertainty) / positive(s.standard.k);
    const resolution = nonNegative(s.uncertainty.resolution);
    const stability = nonNegative(s.uncertainty.stability);
    const manualRep = nonNegative(s.uncertainty.repeatability);
    const points = evaluatedPoints || s.points.map(function (p) {
      return {
        ref: toNumber(p.ref),
        measured: toNumber(p.measured),
        direction: p.direction || 'up'
      };
    });
    const rep = repeatability(points);
    const hys = hysteresis(points);
    const autoRep = s.uncertainty.useAutoRepeatability && rep.s != null ? rep.s : manualRep;

    const items = [
      {
        source: 'Padrão de referência',
        detail: 'U = ' + fmt(Number(s.standard.uncertainty), 3) + ' (k = ' + (Number(s.standard.k) || 2) + ')',
        type: 'B',
        value: Math.max(uStd, 0),
        divisor: 1
      },
      {
        source: 'Resolução do instrumento',
        detail: fmt(resolution, 3) + ' · retangular',
        type: 'B',
        value: resolution,
        divisor: Math.sqrt(12)
      },
      {
        source: 'Repetitividade',
        detail: rep.s != null ? fmt(rep.s, 3) + ' · ' + rep.groups + ' grupo(s)' : 'estimativa informada',
        type: 'A',
        value: Math.max(autoRep, 0),
        divisor: 1
      },
      {
        source: 'Histerese',
        detail: hys.max != null ? fmt(hys.max, 3) + ' · meia-faixa retangular' : 'sem pares subida/descida',
        type: 'B',
        value: Math.max(hys.max || 0, 0),
        divisor: 2 * Math.sqrt(3)
      },
      {
        source: 'Estabilidade do bloco',
        detail: fmt(stability, 3) + ' · retangular',
        type: 'B',
        value: stability,
        divisor: Math.sqrt(3)
      }
    ].map(function (item) {
      const u = item.value / item.divisor;
      return {
        source: item.source,
        detail: item.detail,
        type: item.type,
        value: item.value,
        divisor: item.divisor,
        u: u
      };
    });

    if (global.TAManual) (s.uncertainty.components || []).forEach(function (item) {
      items.push(global.TAManual.component(item, s));
    });
    const uc = Math.sqrt(items.reduce(function (acc, item) { return acc + item.u * item.u; }, 0));
    items.forEach(function (item) {
      item.contribution = uc > 0 ? (item.u * item.u) / (uc * uc) * 100 : 0;
    });
    const k = positive(s.decision.k == null ? 2 : s.decision.k);
    return {
      items: items,
      uc: uc,
      k: k,
      U: k * uc,
      repeatability: rep,
      hysteresis: hys
    };
  }

  function evaluate(rawSession, phaseOnly) {
    const originalSession = normalizeSession(rawSession);
    const session = clone(originalSession);
    const M = global.TAManual;
    const phases = Array.from(new Set(session.points.map(function (p) { return p.phase || 'unspecified'; })));
    let selectedPhase = session.task.selectedPhase;
    if (selectedPhase === 'auto') selectedPhase = phases.includes('as_left') ? 'as_left' : phases.includes('as_found') ? 'as_found' : 'unspecified';
    session.points = session.points.filter(function (p) { return (p.phase || 'unspecified') === selectedPhase; });
    const sourcePoints = clone(session.points);
    if (M) session.points = session.points.map(function (p) { return Object.assign({}, p, M.prepare(p, session)); });
    const preliminary = session.points.map(function (p, index) {
      const ref = toNumber(p.ref);
      const measured = toNumber(p.measured);
      return {
        id: p.id,
        index: index,
        ref: ref,
        measured: measured,
        direction: p.direction || 'up'
      };
    });
    const budget = uncertaintyBudget(session, preliminary);
    if (session.task.uncertaintyStatus === 'unknown') { budget.U = null; budget.uc = null; }
    const unit = session.instrument.unit || '°C';

    const points = session.points.map(function (p, index) {
      const ref = toNumber(p.ref);
      const measured = toNumber(p.measured);
      const expected = toNumber(p.expected);
      const valid = Number.isFinite(ref) && Number.isFinite(measured);
      const error = valid ? measured - ref : null;
      const hasPointTolerance = p.pointTolerance !== '' && p.pointTolerance != null;
      const tolerance = hasPointTolerance ? toNumber(p.pointTolerance) : toleranceFor(Number.isFinite(ref) ? ref : 0, session);
      if (hasPointTolerance && (!Number.isFinite(tolerance) || tolerance < 0)) throw new Error('Critério de aceitação inválido no ponto ' + (index + 1));
      const ratio = valid && tolerance > 0 ? Math.abs(error) / tolerance : null;
      const within = valid && Number.isFinite(tolerance) && tolerance >= 0 ? Math.abs(error) <= tolerance + 1e-12 * Math.max(1, Math.abs(error), tolerance) : null;
      const conforms = valid ? decisionPass(error, tolerance, budget.U, session.decision.rule) : null;
      const risk = within === true && conforms === false;
      let status = 'na';
      if (conforms === true) status = 'pass';
      else if (conforms === false) status = within ? 'warn' : 'fail';
      return {
        id: p.id,
        index: index,
        ref: ref,
        measured: measured,
        expected: Number.isFinite(expected) ? expected : null,
        direction: p.direction || 'up',
        time: p.time || '',
        stability: toNumber(p.stability),
        note: p.note || '',
        nominal: p.nominal, originalError: p.originalError, pointTolerance: p.pointTolerance,
        originalErrorPercent: p.originalErrorPercent, originalStatus: p.originalStatus,
        valid: valid,
        error: error,
        tolerance: tolerance,
        ratio: ratio,
        within: within,
        conforms: conforms,
        risk: risk,
        status: status
      };
    });

    const validPoints = points.filter(function (p) { return p.valid; });
    const n = validPoints.length;
    const sumAbs = validPoints.reduce(function (a, p) { return a + Math.abs(p.error); }, 0);
    const sumSq = validPoints.reduce(function (a, p) { return a + p.error * p.error; }, 0);
    const mean = validPoints.reduce(function (a, p) { return a + p.error; }, 0) / (n || 1);
    let maxPoint = null;
    let maxRatioPoint = null;
    validPoints.forEach(function (p) {
      if (!maxPoint || Math.abs(p.error) > Math.abs(maxPoint.error)) maxPoint = p;
      if (p.ratio != null && (!maxRatioPoint || p.ratio > maxRatioPoint.ratio)) maxRatioPoint = p;
    });

    const passCount = points.filter(function (p) { return p.status === 'pass'; }).length;
    const failCount = points.filter(function (p) { return p.status === 'fail'; }).length;
    const warnCount = points.filter(function (p) { return p.status === 'warn'; }).length;
    const naCount = points.filter(function (p) { return p.status === 'na'; }).length;
    let conformity = 'inconclusivo';
    if (n > 0) {
      if (failCount > 0) conformity = 'nao_conforme';
      else if (naCount > 0) conformity = 'inconclusivo';
      else if (warnCount > 0) conformity = 'conforme_atencao';
      else conformity = 'conforme';
    }

    const regression = linearRegression(validPoints);
    const rep = repeatability(points);
    const hys = hysteresis(points);
    const toleranceValues = points.filter(function (p) { return p.valid; }).map(function (p) { return p.tolerance; });
    const maxTolerance = toleranceValues.length ? Math.max.apply(null, toleranceValues) : 0;

    const result = {
      session: originalSession,
      points: points,
      budget: budget,
      regression: regression,
      repeatability: rep,
      hysteresis: hys,
      summary: {
        n: n,
        up: validPoints.filter(function (p) { return p.direction === 'up'; }).length,
        down: validPoints.filter(function (p) { return p.direction === 'down'; }).length,
        meanError: n ? mean : null,
        meanAbsError: n ? sumAbs / n : null,
        rmse: n ? Math.sqrt(sumSq / n) : null,
        maxError: maxPoint ? maxPoint.error : null,
        maxErrorRef: maxPoint ? maxPoint.ref : null,
        maxErrorPoint: maxPoint,
        maxRatio: maxRatioPoint ? maxRatioPoint.ratio : null,
        maxRatioRef: maxRatioPoint ? maxRatioPoint.ref : null,
        maxTolerance: maxTolerance,
        passCount: passCount,
        failCount: failCount,
        warnCount: warnCount,
        naCount: naCount,
        conformity: conformity
      }
    };
    result.selectedPhase = selectedPhase;
    result.phaseResults = {};
    result.warnings = M ? M.warnings(originalSession) : [];
    result.warnings.push(...(originalSession.task.importWarnings || []));
    if (session.task.uncertaintyStatus === 'unknown') result.warnings.push('Incerteza não informada: U não declarada. Conformidade simples sem incorporar incerteza.');
    if (M) result.points.forEach(function (point, i) {
      const prepared = session.points[i], source = sourcePoints[i];
      point.reference = prepared.rawReference;
      point.rawMeasured = prepared.rawMeasured;
      point.rawExpected = prepared.rawExpected;
      point.signalError = prepared.signalError;
      point.signalUnit = prepared.signalUnit;
      point.phase = source.phase;
      if (source.originalStatus && point.conforms != null && (source.originalStatus === 'PASS') !== point.conforms) result.warnings.push('Ponto ' + (i + 1) + ': resultado calculado difere do resultado original ' + source.originalStatus + '. Confira alterações e a regra de decisão.');
      if (originalSession.task.importFormat && Math.abs(toNumber(source.originalError) - point.signalError) > 0.005 + 1e-10) result.warnings.push('Ponto ' + (i + 1) + ': erro calculado difere do erro original.');
    });
    if (!phaseOnly) phases.forEach(function (phase) {
      const copy = clone(originalSession); copy.task.selectedPhase = phase;
      result.phaseResults[phase] = evaluate(copy, true).summary;
    });
    return result;
  }

  /* ------------------------------------------------------------------ */
  /* Importação de tabelas                                               */
  /* ------------------------------------------------------------------ */

  function splitLine(line, delimiter) {
    if (delimiter === 'ws') {
      const trimmed = line.trim();
      let cells = trimmed.split(/\t+|\s{2,}/);
      if (cells.length < 2) cells = trimmed.split(/\s+/);
      return cells.map(function (c) { return c.trim(); });
    }
    const out = [];
    let cur = '';
    let quoted = false;
    for (let i = 0; i < line.length; i += 1) {
      const ch = line[i];
      if (ch === '"') {
        if (quoted && line[i + 1] === '"') { cur += '"'; i += 1; }
        else quoted = !quoted;
      } else if (ch === delimiter && !quoted) {
        out.push(cur.trim()); cur = '';
      } else {
        cur += ch;
      }
    }
    out.push(cur.trim());
    return out;
  }

  function detectDelimiter(lines) {
    const sample = lines.slice(0, 30);
    const tabLines = sample.filter(function (l) { return l.indexOf('\t') > -1; }).length;
    if (tabLines >= Math.max(1, sample.length * 0.25)) return '\t';

    const semiLines = sample.filter(function (l) { return l.indexOf(';') > -1; }).length;
    if (semiLines >= Math.max(1, sample.length * 0.25)) return ';';

    const multiSpace = sample.filter(function (l) { return /\S {2,}\S/.test(l); }).length;
    if (multiSpace >= Math.max(1, sample.length * 0.25)) return 'ws';

    const commaCount = sample.reduce(function (a, l) { return a + (l.match(/,/g) || []).length; }, 0);
    const decimalCommas = (sample.join('\n').match(/,\d{1,3}(?=\s|$|[;\]]|\|)/g) || []).length;
    if (commaCount >= 2 && decimalCommas < commaCount * 0.5) return ',';

    return 'ws';
  }

  function headerMatchScore(text, field) {
    const groups = HEADER_PRIORITY[field] || [];
    let best = 0;
    groups.forEach(function (group) {
      if (group[0].test(text)) best = Math.max(best, group[1]);
    });
    return best;
  }

  function looksLikeHeader(row) {
    const cells = row.filter(function (c) { return String(c).trim() !== ''; });
    if (!cells.length) return false;
    const hasLetters = cells.some(function (c) { return /[A-Za-zÀ-ÿ]/.test(c); });
    if (!hasLetters) return false;
    const numeric = cells.filter(isNumericLike).length;
    const mapping = guessMapping(cells);
    const recognized = ['ref', 'measured', 'direction', 'error', 'time', 'expected', 'stability']
      .filter(function (field) { return mapping[field] >= 0; }).length;
    if (numeric === 0 && cells.length >= 2) return recognized >= 1 || cells.some(function (c) {
      return /[A-Za-zÀ-ÿ]{3,}/.test(c);
    });
    return recognized >= 2;
  }

  function guessMapping(headers) {
    const mapping = {
      ref: -1, measured: -1, expected: -1, error: -1,
      direction: -1, time: -1, stability: -1, unit: -1
    };
    mapping.nominal = headers.findIndex(h => /^(calibracao|nominal|setpoint)(\b|$)/.test(normalizeText(h)));
    mapping.pointTolerance = headers.findIndex(h => /crit.*aceit|tolerancia/.test(normalizeText(h)));
    mapping.originalError = headers.findIndex(h => /^erro original$/.test(normalizeText(h)));
    mapping.originalErrorPercent = headers.findIndex(h => /^erro original/.test(normalizeText(h)) && /%/.test(h));
    mapping.originalStatus = headers.findIndex(h => /^resultado original$/.test(normalizeText(h)));
    const used = new Set();
    ['direction', 'time', 'stability', 'expected', 'error', 'ref', 'measured', 'unit']
      .forEach(function (field) {
        let bestIndex = -1;
        let bestScore = 0;
        for (let i = 0; i < headers.length; i += 1) {
          if (used.has(i)) continue;
          const text = normalizeText(headers[i]);
          const score = headerMatchScore(text, field);
          if (score > bestScore) {
            bestScore = score;
            bestIndex = i;
          }
        }
        if (bestIndex >= 0) {
          mapping[field] = bestIndex;
          used.add(bestIndex);
        }
      });
    return mapping;
  }

  function findHeaderRow(matrix) {
    const limit = Math.min(matrix.length - 1, 40);
    let best = -1;
    let bestScore = 0;
    for (let i = 0; i < limit; i += 1) {
      const row = matrix[i];
      const mapping = guessMapping(row);
      if (mapping.ref < 0 || mapping.measured < 0) continue;
      let score = 5;
      ['direction', 'error', 'time', 'expected', 'stability'].forEach(function (field) {
        if (mapping[field] >= 0) score += 1;
      });
      if (row.filter(isNumericLike).length === 0) score += 2;
      if (score > bestScore) {
        bestScore = score;
        best = i;
      }
    }
    return best;
  }

  function numericColumnCandidates(rows, mapping) {
    const cols = [];
    const height = Math.max(rows.length, 1);
    const count = rows.reduce(function (max, row) { return Math.max(max, row.length); }, 0);
    for (let i = 0; i < count; i += 1) {
      const hits = rows.filter(function (row) { return isNumericLike(row[i]); }).length;
      if (hits >= Math.max(1, height * 0.6)) cols.push(i);
    }
    return cols.filter(function (i) {
      return i !== mapping.error && i !== mapping.direction && i !== mapping.time;
    });
  }

  function isSequentialIndex(rows, col) {
    if (rows.length < 3) return false;
    return rows.every(function (row, index) {
      const n = toNumber(row[col]);
      return Number.isInteger(n) && n === index + 1;
    });
  }

  function detectUnit(text, headers) {
    const haystack = String(text || '') + ' ' + (headers || []).join(' ');
    if (/°\s*F|º\s*F|fahrenheit/i.test(haystack)) return '°F';
    if (/°\s*C|º\s*C|celsius/i.test(haystack)) return '°C';
    if (/\bkelvin\b|\bK\b/.test(haystack)) return 'K';
    return '°C';
  }

  function brDateToISO(value) {
    if (!value) return '';
    const text = String(value).trim();
    let m = text.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (m) return m[1] + '-' + m[2] + '-' + m[3];
    m = text.match(/(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{2,4})/);
    if (!m) return '';
    let year = Number(m[3]);
    if (year < 100) year += year >= 70 ? 1900 : 2000;
    return String(year) + '-' + pad2(Number(m[2])) + '-' + pad2(Number(m[1]));
  }

  /* Extrai metadados comuns dos relatórios impressos do TA-25N. O retorno é
     sempre parcial: a tela de conferência permite corrigir/completar. */
  function extractMetadata(text) {
    const source = String(text == null ? '' : text).replace(/\r/g, '');
    const flat = source.replace(/\u00a0/g, ' ');
    const field = function (patterns) {
      for (let i = 0; i < patterns.length; i += 1) {
        const m = flat.match(patterns[i]);
        if (!m) continue;
        let value = String(m[1] || '').replace(/\s+/g, ' ').trim();
        value = value.split(/\s{3,}/)[0];
        value = value.replace(/\s+(?:N[ÚU]MERO|MODELO|FABRICANTE|FAIXA|SETOR|LOCALIZA|PROCEDIMENTO|DATA|TAG|S[ÉE]RIE)\b.*$/i, '').trim();
        value = value.replace(/[|;]+$/g, '').trim();
        if (value) return value;
      }
      return '';
    };

    const tag = field([
      /\bTAG\s*(?:DO\s+INSTRUMENTO)?\s*[:\-]\s*([^\n\t|]+)/i,
      /\bIDENTIFICA[ÇC][ÃA]O\s*[:\-]\s*([^\n\t|]+)/i
    ]);
    const serial = field([
      /\bN[ÚU]MERO\s+DE\s+S[ÉE]RIE\s*[:\-]\s*([^\n\t|]+)/i,
      /\bN[ºO°]\s*DE\s*S[ÉE]RIE\s*[:\-]\s*([^\n\t|]+)/i,
      /\bS[ÉE]RIE\s*[:\-]\s*([^\n\t|]+)/i,
      /\bS\/N\s*[:\-]\s*([^\n\t|]+)/i
    ]);
    const model = field([
      /\bMODELO\s*(?:DO\s+INSTRUMENTO)?\s*[:\-]\s*([^\n\t|]+)/i
    ]);
    const manufacturer = field([
      /\bFABRICANTE\s*[:\-]\s*([^\n\t|]+)/i
    ]);
    const sector = field([
      /\bSETOR\s*(?:DE\s+INSTALA[ÇC][ÃA]O)?\s*[:\-]\s*([^\n\t|]+)/i,
      /\bLOCALIZA[ÇC][ÃA]O\s*[:\-]\s*([^\n\t|]+)/i,
      /\bLOCAL\s*(?:DE\s+INSTALA[ÇC][ÃA]O)?\s*[:\-]\s*([^\n\t|]+)/i
    ]);
    const technician = field([
      /calibra[çc][ãa]o\s+final\s+realizada\s+por\s*[:\-]?\s*([^\n\t|]+)/i,
      /calibra[çc][ãa]o\s+realizada\s+por\s*[:\-]?\s*([^\n\t|]+)/i,
      /(?:respons[áa]vel|t[ée]cnico)\s*(?:pela\s+an[áa]lise)?\s*[:\-]\s*([^\n\t|]+)/i
    ]);
    const procedure = field([
      /\bPROCEDIMENTO\s*(?:UTILIZADO|DE\s+CALIBRA[ÇC][ÃA]O)?\s*[:\-]\s*([^\n\t|]+)/i
    ]);
    const certificate = field([
      /CERTIFICADO\s+DE\s+CALIBRA[ÇC][ÃA]O\s+N[ÚU]MERO\s*[:\-]?\s*([A-Za-z0-9._\-\/]+)/i,
      /\bRELAT[ÓO]RIO\s*(?:N[ºO°]|N[ÚU]MERO)?\s*[:\-]\s*([^\n\t|]+)/i
    ]);

    let date = '';
    const datePatterns = [
      /\bDATA\s+DE\s+CALIBRA[ÇC][ÃA]O\s*[:\-]?\s*(\d{1,2}[\/.\-]\d{1,2}[\/.\-]\d{2,4})/i,
      /\bDATA\s+DA\s+AFERI[ÇC][ÃA]O\s*[:\-]?\s*(\d{1,2}[\/.\-]\d{1,2}[\/.\-]\d{2,4})/i,
      /\bDATA\s*[:\-]?\s*(\d{1,2}[\/.\-]\d{1,2}[\/.\-]\d{2,4})/i
    ];
    for (let i = 0; i < datePatterns.length; i += 1) {
      const m = flat.match(datePatterns[i]);
      if (m) { date = brDateToISO(m[1]); if (date) break; }
    }

    let rangeMin = NaN;
    let rangeMax = NaN;
    const range = flat.match(/(?:FAIXA\s+(?:DE\s+)?(?:ENTRADA|SA[ÍI]DA|CALIBRADA)|RANGE|SPAN)[^\n]{0,40}?(-?\d+(?:[.,]\d+)?)\s*(?:\.\.\.|a|to|até|-)\s*(-?\d+(?:[.,]\d+)?)\s*(?:°\s*[CF]|º\s*[CF])?/i);
    if (range) {
      rangeMin = toNumber(range[1]);
      rangeMax = toNumber(range[2]);
    }

    let tolerance = null;
    const tol = flat.match(/(?:ERRO\s+M[ÁA]XIMO|TOLER[ÂA]NCIA(?:\s+M[ÁA]XIMA)?|MAX(?:IMUM)?\s+ERROR)[^\n\d\-+]{0,30}([+\-]?\d+(?:[.,]\d+)?)\s*(%|°\s*C|º\s*C)?/i);
    if (tol) {
      const value = toNumber(tol[1]);
      if (Number.isFinite(value)) {
        const unit = String(tol[2] || '').toUpperCase();
        tolerance = {
          mode: unit.indexOf('%') >= 0 ? 'percent_fs' : 'absolute',
          value: value
        };
      }
    }

    return {
      task: {
        uncertaintyStatus: /INCERTEZA\s*:\s*N[ÃA]O INFORMADA/i.test(flat) ? 'unknown' : 'declared',
        createdDate: brDateToISO(field([/CRIADA EM\s*:\s*([^\n]+)/i])),
        inputRange: field([/FAIXA DE ENTRADA\s*:\s*([^\n]+)/i]),
        outputRange: field([/FAIXA DE SA[ÍI]DA\s*:\s*([^\n]+)/i]),
        sensor: field([/SENSOR\s*:\s*([^\n]+)/i]) || (/RTD FOUR/i.test(flat) ? 'RTD FOUR' : ''),
        stabilizationSeconds: field([/TEMPO DE ESTABILIZA[ÇC][ÃA]O\s*:\s*(\d+)/i]),
        scanny: field([/Scanny\s*:?\s*([YN])/i]), pdf: field([/PDF\s*:\s*([YN])/i]), v: field([/^V\s*:\s*([YN])/im])
      },
      tag: tag,
      serial: serial,
      model: model,
      manufacturer: manufacturer,
      sector: sector,
      technician: technician,
      procedure: procedure,
      certificate: certificate,
      date: date,
      rangeMin: Number.isFinite(rangeMin) ? rangeMin : null,
      rangeMax: Number.isFinite(rangeMax) ? rangeMax : null,
      tolerance: tolerance
    };
  }

  function parseTable(text) {
    let source = String(text == null ? '' : text).replace(/\r\n?/g, '\n');
    source = source.split('\n').filter(function (line) {
      return !/^\s*sep\s*=/i.test(line);
    }).join('\n');

    const rawLines = source.split('\n')
      .map(function (l) { return l.replace(/\u00a0/g, ' ').trimEnd(); })
      .filter(function (l) { return l.trim() !== ''; });

    if (!rawLines.length) {
      return {
        headers: [], rows: [], mapping: guessMapping([]), delimiter: 'ws',
        unit: '°C', hasHeader: false, source: source
      };
    }

    const delimiter = detectDelimiter(rawLines);
    let matrix = rawLines.map(function (line) { return splitLine(line, delimiter); });
    const maxCols = matrix.reduce(function (m, row) { return Math.max(m, row.length); }, 0);
    matrix = matrix.map(function (row) {
      const copy = row.slice();
      while (copy.length < maxCols) copy.push('');
      return copy;
    }).filter(function (row) {
      return row.some(function (c) { return String(c).trim() !== ''; });
    });

    const headerIndex = findHeaderRow(matrix);
    let hasHeader = false;
    let headerRow = -1;
    if (headerIndex >= 0) {
      hasHeader = true;
      headerRow = headerIndex;
    } else if (matrix.length && looksLikeHeader(matrix[0])) {
      hasHeader = true;
      headerRow = 0;
    }

    const headers = hasHeader
      ? matrix[headerRow].map(function (h, i) { return String(h).trim() || ('Coluna ' + (i + 1)); })
      : matrix[0].map(function (_, i) { return 'Coluna ' + (i + 1); });
    let rows = hasHeader ? matrix.slice(headerRow + 1) : matrix;

    const summaryStart = rows.findIndex(row => normalizeText(row[0]) === 'resumo');
    if (summaryStart >= 0) rows = rows.slice(0, summaryStart);
    rows = rows.filter(function (row) {
      const numeric = row.filter(isNumericLike).length;
      if (row.length < 2 || numeric === 0) return false;
      const joined = normalizeText(row.join(' '));
      if (/^(pagina|page|total|media|resumo|observacao|conclusao|data de emissao)\b/.test(joined)) return false;
      return true;
    });
    if (rows.length > MAX_POINTS) throw new Error('Limite de ' + MAX_POINTS + ' linhas excedido. Divida o arquivo; nenhuma linha foi importada.');

    const mapping = guessMapping(headers);
    mapping.phase = headers.findIndex(function (h) { return /^(fase|phase|etapa)$/.test(normalizeText(h)); });
    const candidates = numericColumnCandidates(rows, mapping);
    const usable = candidates.slice();
    if (usable.length && isSequentialIndex(rows, usable[0])) usable.shift();

    if (mapping.ref < 0 && usable.length) mapping.ref = usable.shift();
    if (mapping.measured < 0 && usable.length) mapping.measured = usable.shift();
    if (mapping.error < 0 && usable.length) mapping.error = usable.shift();

    return {
      headers: headers,
      rows: rows,
      mapping: mapping,
      delimiter: delimiter,
      unit: detectUnit(source, headers),
      hasHeader: hasHeader,
      source: source
    };
  }

  function cell(row, index) {
    if (index == null || index < 0) return '';
    return row[index] == null ? '' : row[index];
  }

  function rowsToPoints(parsed, mapping, defaultDirection) {
    const map = mapping || parsed.mapping || {};
    const points = [];
    (parsed.rows || []).forEach(function (row, rowIndex) {
      const ref = toNumber(cell(row, map.ref));
      const measured = toNumber(cell(row, map.measured));
      if (!Number.isFinite(ref) || !Number.isFinite(measured)) throw new Error('Referência ou leitura inválida na linha ' + (points.length + 1) + '.');

      let direction = map.direction >= 0 ? normalizeDirection(cell(row, map.direction)) : null;
      if (!direction) {
        for (let i = 0; i < row.length; i += 1) {
          direction = normalizeDirection(row[i]);
          if (direction) break;
        }
      }
      if (!direction) direction = defaultDirection || 'up';

      const expected = map.expected >= 0 ? toNumber(cell(row, map.expected)) : NaN;
      const stability = map.stability >= 0 ? toNumber(cell(row, map.stability)) : NaN;
      const time = map.time >= 0 ? String(cell(row, map.time)).trim() : '';

      const metadataMap = parsed.mapping || {};
      const phaseColumn = map.phase == null ? metadataMap.phase : map.phase;
      const phaseRaw = cell(row, phaseColumn);
      const phaseValue = global.TAManual ? global.TAManual.phase(phaseRaw) : 'unspecified';
      if (phaseRaw && phaseValue === 'unspecified' && !/^(unspecified|nao informada)$/i.test(normalizeText(phaseRaw))) throw new Error('Fase desconhecida na linha ' + (rowIndex + 1));
      points.push({
        phase: phaseValue,
        id: uid('p'),
        ref: ref,
        nominal: cell(row, map.nominal == null ? metadataMap.nominal : map.nominal),
        originalError: cell(row, metadataMap.originalError >= 0 ? metadataMap.originalError : map.error),
        pointTolerance: cell(row, map.pointTolerance == null ? metadataMap.pointTolerance : map.pointTolerance),
        originalErrorPercent: cell(row, metadataMap.originalErrorPercent), originalStatus: cell(row, metadataMap.originalStatus),
        measured: measured,
        expected: Number.isFinite(expected) ? expected : '',
        direction: direction,
        time: time,
        stability: Number.isFinite(stability) ? round(stability, 4) : '',
        note: ''
      });
    });
    if (points.length > MAX_POINTS) throw new Error('Limite de ' + MAX_POINTS + ' pontos excedido.');
    return points;
  }

  /* ------------------------------------------------------------------ */
  /* Exportação                                                          */
  /* ------------------------------------------------------------------ */

  function csvEscape(value) {
    const s = String(value == null ? '' : value);
    if (/[;"\n\r]/.test(s)) return '"' + s.replace(/"/g, '""') + '"';
    return s;
  }

  function sessionToCSV(rawSession) {
    const raw = normalizeSession(rawSession);
    const m = evaluate(raw);
    m.points = Array.from(new Set(raw.points.map(p => p.phase))).flatMap(phase => {
      const copy = clone(raw); copy.task.selectedPhase = phase; return evaluate(copy).points;
    });
    const unit = m.session.instrument.unit || '°C';
    const sep = ';';
    const lines = [];
    lines.push('Formato: intercâmbio TA-25N LAB; não é CSV nativo Presys');
    [['INCERTEZA',raw.task.uncertaintyStatus === 'unknown' ? 'NÃO INFORMADA' : 'Declarada'],['TAG',raw.instrument.tag],['NÚMERO DE SÉRIE',raw.instrument.serial],['CRIADA EM',raw.task.createdDate],['DATA DE CALIBRAÇÃO',raw.environment.date],['FAIXA DE ENTRADA',raw.task.inputRange],['FAIXA DE SAÍDA',raw.task.outputRange],['SENSOR',raw.task.sensor],['TEMPO DE ESTABILIZAÇÃO',raw.task.stabilizationSeconds],['Scanny',raw.task.scanny],['PDF',raw.task.pdf],['V',raw.task.v]].forEach(([k,v]) => {if(v !== '' && v != null) lines.push(k+': '+v);});
    lines.push([
      'Ponto', 'Sentido', 'Referencia (' + unit + ')', 'Indicado (' + unit + ')',
      'Esperado (' + unit + ')', 'Desvio (' + unit + ')', 'Tolerancia (' + unit + ')',
      'Incerteza U (' + unit + ')', 'Desvio/Tolerancia (%)', 'Status', 'Hora', 'Observacao', 'Fase', 'Sinal medido', 'Sinal esperado', 'Unidade sinal', 'Erro sinal', 'Calibracao nominal', 'Erro original', 'Erro original (%)', 'Resultado original'
    ].map(csvEscape).join(sep));

    m.points.forEach(function (p, index) {
      lines.push([
        index + 1,
        DIRECTION_LABELS[p.direction] || p.direction,
        Number.isFinite(p.ref) ? fmt(p.ref, 3).replace('.', ',') : '',
        Number.isFinite(p.measured) ? fmt(p.measured, 3).replace('.', ',') : '',
        p.expected != null ? fmt(p.expected, 3).replace('.', ',') : '',
        p.error != null ? fmt(p.error, 3).replace('.', ',') : '',
        fmt(p.tolerance, 3).replace('.', ','),
        fmt(m.budget.U, 3).replace('.', ','),
        p.ratio != null ? fmt(p.ratio * 100, 1).replace('.', ',') : '',
        p.status === 'pass' ? 'Conforme' : p.status === 'fail' ? 'Nao conforme' : p.status === 'warn' ? 'Atencao' : '',
        p.time || '',
        p.note || '', p.phase || '',
        p.rawMeasured, p.rawExpected, p.signalUnit, p.signalError, p.nominal, p.originalError, p.originalErrorPercent, p.originalStatus
      ].map(csvEscape).join(sep));
    });

    lines.push('Resumo');
    lines.push('Conformidade;' + m.summary.conformity);
    return '\uFEFF' + lines.join('\r\n');
  }

  /* ------------------------------------------------------------------ */
  /* Persistência                                                        */
  /* ------------------------------------------------------------------ */

  function loadSession() {
    try {
      const raw = global.localStorage.getItem(STORAGE_KEY);
      if (!raw) return null;
      return normalizeSession(JSON.parse(raw));
    } catch (error) {
      return null;
    }
  }

  function saveSession(session) {
    try {
      global.localStorage.setItem(STORAGE_KEY, JSON.stringify(session));
      return true;
    } catch (error) {
      return false;
    }
  }

  function clearSession() {
    try { global.localStorage.removeItem(STORAGE_KEY); } catch (error) { /* ignore */ }
  }

  /* ------------------------------------------------------------------ */
  /* Dados de demonstração                                               */
  /* ------------------------------------------------------------------ */

  function demoSession(kind) {
    const s = defaultSession();
    s.meta.demo = true;
    s.environment.technician = 'J. P. Souza';
    s.environment.certificate = kind === 'rtd' ? 'CAL-2026-0143' : 'CAL-2026-0142';
    s.environment.procedure = 'IT-LAB-07 — Calibração de instrumentos de temperatura por bloco seco';
    s.environment.notes = 'Ensaio de demonstração. Substitua pelos dados do relatório emitido pelo TA-25N.';
    s.standard = {
      id: 'ST-501', certificate: 'LABCAL-2026-0781', uncertainty: 0.05, k: 2, reference: 'external'
    };
    s.uncertainty = { resolution: 0.01, repeatability: 0, stability: 0.02, useAutoRepeatability: true };

    if (kind === 'rtd') {
      s.lab.name = 'Laboratório de Metrologia';
      s.instrument = {
        tag: 'TE-204', serial: 'PT-88421', model: 'Pt100 classe A', manufacturer: 'WIKA',
        type: 'rtd', rangeMin: -20, rangeMax: 150, unit: '°C', location: 'Linha 2 — Secador'
      };
      s.tolerance = { mode: 'absolute', value: 0.3 };
      s.standard = {
        id: 'ST-501', certificate: 'LABCAL-2026-0781', uncertainty: 0.05, k: 2, reference: 'external'
      };
      const refs = [-20, 0, 40, 80, 120, 150, 120, 80, 40, 0];
      const errors = [0.05, -0.02, 0.08, 0.11, 0.14, 0.18, 0.16, 0.10, 0.06, 0.01];
      s.points = refs.map(function (ref, i) {
        return {
          id: uid('p'),
          ref: ref,
          measured: round(ref + errors[i], 3),
          expected: '',
          direction: i >= 6 ? 'down' : 'up',
          time: '',
          stability: 0.02,
          note: ''
        };
      });
    } else {
      s.lab.name = 'Laboratório de Metrologia';
      s.instrument = {
        tag: 'TT-101', serial: 'TX-231045', model: 'TT 302', manufacturer: 'Presys',
        type: 'transmissor', rangeMin: 0, rangeMax: 150, unit: '°C', location: 'Linha 1 — Pasteurizador'
      };
      s.tolerance = { mode: 'percent_fs', value: 0.5 };
      const refs = [0, 25, 50, 75, 100, 125, 150, 125, 100, 75, 50, 25];
      const errors = [0.12, 0.18, 0.21, 0.25, 0.31, 0.42, 0.58, 0.55, 0.39, 0.29, 0.24, 0.16];
      s.points = refs.map(function (ref, i) {
        return {
          id: uid('p'),
          ref: ref,
          measured: round(ref + errors[i], 3),
          expected: '',
          direction: i >= 7 ? 'down' : 'up',
          time: '',
          stability: 0.02,
          note: ''
        };
      });
    }
    s.updatedAt = nowISO();
    return s;
  }

  /* ------------------------------------------------------------------ */
  /* API pública                                                         */
  /* ------------------------------------------------------------------ */

  global.TACore = {
    VERSION: VERSION,
    STORAGE_KEY: STORAGE_KEY,
    ARCHIVE_KEY: ARCHIVE_KEY,
    TYPE_LABELS: TYPE_LABELS,
    TOLERANCE_LABELS: TOLERANCE_LABELS,
    RULE_LABELS: RULE_LABELS,
    DIRECTION_LABELS: DIRECTION_LABELS,
    uid: uid,
    isoDate: isoDate,
    nowISO: nowISO,
    clone: clone,
    toNumber: toNumber,
    decodeTextBuffer: decodeTextBuffer,
    readTextFile: readTextFile,
    isNumericLike: isNumericLike,
    round: round,
    fmt: fmt,
    fmtSigned: fmtSigned,
    fmtPercent: fmtPercent,
    formatDate: formatDate,
    formatDateTime: formatDateTime,
    escapeHTML: escapeHTML,
    normalizeText: normalizeText,
    brDateToISO: brDateToISO,
    extractMetadata: extractMetadata,
    getPath: getPath,
    setPath: setPath,
    defaultSession: defaultSession,
    normalizeSession: normalizeSession,
    normalizeDirection: normalizeDirection,
    spanOf: spanOf,
    toleranceFor: toleranceFor,
    evaluate: evaluate,
    uncertaintyBudget: uncertaintyBudget,
    linearRegression: linearRegression,
    hysteresis: hysteresis,
    repeatability: repeatability,
    parseTable: parseTable,
    rowsToPoints: rowsToPoints,
    sessionToCSV: sessionToCSV,
    loadSession: loadSession,
    saveSession: saveSession,
    clearSession: clearSession,
    demoSession: demoSession
  };
})(window);
