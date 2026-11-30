/*

 * TA-25N LAB — controlador da interface v2.

 * Depende de core.js (TACore), charts.js (TACharts) e Chart.js.

 */

(function () {

  'use strict';



  const C = window.TACore;

  const Charts = window.TACharts;

  const $ = function (selector, root) { return (root || document).querySelector(selector); };

  const $$ = function (selector, root) { return Array.prototype.slice.call((root || document).querySelectorAll(selector)); };



  const VIEW_META = {

    laboratorio: { title: 'Ferramentas do laboratório', subtitle: 'Consulta dos arquivos do calibrador pela rede.' },

    dashboard: { title: 'Painel', subtitle: 'Visão geral das aferições realizadas no TA-25N.' },

    importar: { title: 'Importar relatórios', subtitle: 'Receba o PDF do TA-25N, confira os dados e salve no histórico.' },

    analise: { title: 'Análise de desvios', subtitle: 'Compare valores, calcule desvios e aplique o critério de aceitação.' },

    graficos: { title: 'Gráficos', subtitle: 'Desvio por ponto, evolução histórica e conformidade da base.' },

    historico: { title: 'Histórico', subtitle: 'Consulte, filtre e recupere as aferições armazenadas.' },

    relatorio: { title: 'Relatórios', subtitle: 'Gere o documento consolidado em A4, PDF ou impressão.' }

  };



  const DB_NAME = 'ta25n-lab-files';

  const DB_STORE = 'files';

  const ALLOWED_EXT = ['pdf', 'csv', 'txt', 'tsv', 'json'];

  const MAX_FILE_BYTES = 30 * 1024 * 1024;



  let archive = null;

  let activeRecordId = '';

  let activeView = 'dashboard';

  let selectedFile = null;

  let pendingImport = null;

  let bridgeFiles = [];

  let selectedHistoryTag = '';

  let historyHighlightId = '';

  let saveTimer = null;

  let toleranceTimer = null;

  let busy = false;



  const DEMO_CSV = 'Ponto;Sentido;Referência (°C);Indicado (°C);Erro (°C);Estabilidade (°C)\n' +

    '1;Subida;0,00;0,12;0,12;0,02\n2;Subida;25,00;25,18;0,18;0,02\n' +

    '3;Subida;50,00;50,21;0,21;0,02\n4;Subida;75,00;75,25;0,25;0,02\n' +

    '5;Subida;100,00;100,31;0,31;0,02\n6;Subida;125,00;125,42;0,42;0,02\n' +

    '7;Subida;150,00;150,58;0,58;0,02\n8;Descida;125,00;125,55;0,55;0,02\n' +

    '9;Descida;100,00;100,39;0,39;0,02\n10;Descida;75,00;75,29;0,29;0,02\n' +

    '11;Descida;50,00;50,24;0,24;0,02\n12;Descida;25,00;25,16;0,16;0,02';



  /* ------------------------------------------------------------------ */

  /* Utilidades                                                          */

  /* ------------------------------------------------------------------ */



  function esc(value) { return C.escapeHTML(value); }



  function fmt(value, digits, unit) {

    const text = C.fmt(value, digits == null ? 2 : digits, '');

    return unit ? text + ' ' + unit : text;

  }



  function fmtSigned(value, digits, unit) {

    const text = C.fmtSigned(value, digits == null ? 2 : digits, '');

    return unit ? text + ' ' + unit : text;

  }



  function formatBytes(value) {

    const n = Number(value) || 0;

    if (n < 1024) return n + ' B';

    if (n < 1024 * 1024) return C.fmt(n / 1024, 1) + ' kB';

    return C.fmt(n / (1024 * 1024), 1) + ' MB';

  }



  function download(filename, content, mime) {

    const blob = content instanceof Blob ? content : new Blob([content], { type: mime || 'application/octet-stream' });

    const url = URL.createObjectURL(blob);

    const link = document.createElement('a');

    link.href = url;

    link.download = filename;

    document.body.appendChild(link);

    link.click();

    window.setTimeout(function () { URL.revokeObjectURL(url); link.remove(); }, 1500);

  }



  function sanitizeFilename(value) {

    return String(value).normalize('NFD').replace(/[\u0300-\u036f]/g, '')

      .replace(/[^a-zA-Z0-9._-]+/g, '-').replace(/^-+|-+$/g, '').toLowerCase() || 'ta25n';

  }



  function debounce(fn, wait) {

    let timer = null;

    return function () {

      const args = arguments;

      const self = this;

      window.clearTimeout(timer);

      timer = window.setTimeout(function () { fn.apply(self, args); }, wait);

    };

  }



  function pad2(n) { return String(n).padStart(2, '0'); }



  function validCalibrationDate(value) {
    return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && Number(value.slice(0, 4)) > 0 &&
      Number.isFinite(Date.parse(value + 'T00:00:00Z')) && new Date(value + 'T00:00:00Z').toISOString().slice(0, 10) === value;
  }

  function recordDate(record) {

    if (!record) return '';

    if (record.environment && record.environment.date) return String(record.environment.date);

    const imported = record.meta && record.meta.importedAt;

    return ''; // Importação não informa a data de execução.

  }



  function dateObject(record) {

    const iso = recordDate(record);

    if (!iso) return null;

    const d = new Date(iso + 'T12:00:00');

    return Number.isNaN(d.getTime()) ? null : d;

  }



  function sortedRecords() {

    if (!archive) return [];

    return archive.records.slice().sort(function (a, b) {

      return recordDate(b).localeCompare(recordDate(a)) ||

        String(b.updatedAt || '').localeCompare(String(a.updatedAt || ''));

    });

  }



  function activeRecord() {

    if (!archive || !archive.records.length) return null;

    const found = archive.records.find(function (r) { return r.id === activeRecordId; });

    if (found) return found;

    const first = sortedRecords()[0] || null;

    if (first) activeRecordId = first.id;

    return first;

  }



  function ensureActiveRecord() {

    if (!archive || !archive.records.length) { activeRecordId = ''; return; }

    if (!archive.records.some(function (r) { return r.id === activeRecordId; })) {

      const first = sortedRecords()[0];

      activeRecordId = first ? first.id : '';

    }

  }



  function uniqueRecordId(preferred) {

    let id = preferred || C.uid('ENS');

    while (archive.records.some(function (r) { return r.id === id; })) id = C.uid('ENS');

    return id;

  }



  function recordTag(record) {

    return record && record.instrument && record.instrument.tag ? String(record.instrument.tag).trim() : '';

  }



  function recordDisplay(record) {

    return recordTag(record) || 'Sem TAG';

  }



  function statusInfo(conformity) {

    const map = {

      conforme: { label: 'Conforme', cls: 'pass', badge: 'badge-ok', pill: 'pass', report: '' },

      conforme_atencao: { label: 'Conforme com atenção', cls: 'warn', badge: 'badge-warn', pill: 'warn', report: 'warn' },

      nao_conforme: { label: 'Não conforme', cls: 'fail', badge: 'badge-fail', pill: 'fail', report: 'fail' },

      inconclusivo: { label: 'Inconclusivo', cls: 'na', badge: 'badge-na', pill: 'na', report: 'warn' }

    };

    return map[conformity] || map.inconclusivo;

  }



  function pointStatusInfo(status) {

    const map = {

      pass: { label: 'Conforme', cls: 'pass' },

      warn: { label: 'Atenção', cls: 'warn' },

      fail: { label: 'Não conforme', cls: 'fail' },

      na: { label: 'Sem avaliação', cls: 'na' }

    };

    return map[status] || map.na;

  }



  function statusBadge(status) {

    const info = statusInfo(status);

    return '<span class="status-badge ' + info.cls + '">' + esc(info.label) + '</span>';

  }



  function pointBadge(status) {

    const info = pointStatusInfo(status);

    return '<span class="status-badge ' + info.cls + '">' + esc(info.label) + '</span>';

  }



  function statusPill(status) {

    const info = statusInfo(status);

    return '<span class="status-pill ' + info.pill + '"><span class="status-dot"></span>' + esc(info.label) + '</span>';

  }



  function reportPill(status) {

    const info = pointStatusInfo(status);

    return '<span class="report-pill ' + info.cls + '">' + esc(info.label) + '</span>';

  }



  function metricsFor(record) { return C.evaluate(record); }



  function uniqueTags(records) {

    const tags = [];

    (records || []).forEach(function (record) {

      const tag = recordTag(record);

      if (tag && tags.indexOf(tag) < 0) tags.push(tag);

    });

    return tags.sort(function (a, b) { return a.localeCompare(b, 'pt-BR'); });

  }



  function filterByPeriod(records, period) {

    if (!period || period === 'all') return records.slice();

    const days = Number(period);

    if (!Number.isFinite(days)) return records.slice();

    const cutoff = new Date();

    cutoff.setDate(cutoff.getDate() - days);

    cutoff.setHours(0, 0, 0, 0);

    return records.filter(function (record) {

      const d = dateObject(record);

      return d && d >= cutoff;

    });

  }



  function emptyState(title, text, action) {

    return '<div class="empty-state"><div class="empty-icon">∅</div><h3>' + esc(title) + '</h3>' +

      '<p>' + esc(text) + '</p>' + (action || '') + '</div>';

  }



  function toast(title, message, type, duration) {

    const stack = $('#toastStack');

    if (!stack) return;

    const el = document.createElement('div');

    el.className = 'toast ' + (type || 'ok');

    el.innerHTML = '<div><strong>' + esc(title) + '</strong>' +

      (message ? '<span>' + esc(message) + '</span>' : '') + '</div>' +

      '<button class="toast-close" type="button" aria-label="Fechar">×</button>';

    el.querySelector('.toast-close').addEventListener('click', function () { el.remove(); });

    stack.appendChild(el);

    window.setTimeout(function () { if (el.parentNode) el.remove(); }, duration || 5500);

  }



  /* ------------------------------------------------------------------ */

  /* Arquivo local                                                       */

  /* ------------------------------------------------------------------ */



  function blankArchive() {

    return {

      version: C.VERSION,

      createdAt: C.nowISO(),

      updatedAt: C.nowISO(),

      lab: { name: 'Laboratório de Metrologia', logo: null, footer: '' },

      records: []

    };

  }



  function normalizeRecord(raw) {

    const record = C.normalizeSession(raw || {});

    record.meta = Object.assign({ demo: false, source: '', importedAt: '', file: null }, record.meta || {});

    return record;

  }



  function normalizeArchive(raw) {

    const result = blankArchive();

    if (!raw || typeof raw !== 'object') return result;

    result.createdAt = raw.createdAt || result.createdAt;

    result.updatedAt = raw.updatedAt || result.updatedAt;

    result.lab = Object.assign(result.lab, raw.lab || {});

    const seen = {};

    result.records = (Array.isArray(raw.records) ? raw.records : []).map(normalizeRecord)

      .filter(function (record) {

        if (!record.id || seen[record.id]) return false;

        seen[record.id] = true;

        return true;

      });

    return result;

  }



  function readArchive() {

    try {

      const raw = window.localStorage.getItem(C.ARCHIVE_KEY);

      if (!raw) return null;

      return normalizeArchive(JSON.parse(raw));

    } catch (error) {

      console.warn('Falha ao ler a base local:', error);

      throw new Error('Não foi possível ler a base local. Os dados existentes foram preservados.');

    }

  }



  function updateSaveStatus(text, saving) {

    const status = $('#saveStatus');

    if (!status) return;

    status.textContent = text;

    status.classList.toggle('saving', !!saving);

  }



  function saveArchive(silent) {

    if (!archive) return false;

    const previousUpdatedAt = archive.updatedAt;

    archive.updatedAt = C.nowISO();

    try {

      window.localStorage.setItem(C.ARCHIVE_KEY, JSON.stringify(archive));

      const time = new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });

      updateSaveStatus('Salvo às ' + time);

      return true;

    } catch (error) {

      archive.updatedAt = previousUpdatedAt;

      console.error(error);

      updateSaveStatus('Falha ao salvar');

      if (!silent) toast('Não foi possível salvar', 'A base local está cheia. Remova o logo ou exporte o histórico.', 'error', 9000);

      return false;

    }

  }



  function scheduleSave() {

    updateSaveStatus('Salvando…', true);

    window.clearTimeout(saveTimer);

    saveTimer = window.setTimeout(function () { saveArchive(); }, 400);

  }



  /* ------------------------------------------------------------------ */

  /* Dados de demonstração                                               */

  /* ------------------------------------------------------------------ */



  function pastDate(months, day) {

    const now = new Date();

    const d = new Date(now.getFullYear(), now.getMonth() - months, day);

    if (d > now) d.setTime(now.getTime() - 2 * 86400000);

    return C.isoDate(d);

  }



  function demoRecord(def) {

    const base = C.demoSession(def.kind || 'transmitter');

    const s = C.normalizeSession(base);

    s.id = 'DEMO-' + String(def.tag).replace(/\W+/g, '') + '-' + def.date;

    s.meta = {

      demo: true,

      source: 'Base de demonstração',

      importedAt: def.date + 'T09:00:00',

      file: null

    };

    s.environment.date = def.date;

    s.environment.technician = def.technician || 'J. P. Souza';

    s.environment.certificate = def.certificate || ('DEMO-' + def.date.replace(/-/g, ''));

    s.environment.notes = 'Aferição de demonstração. Importe um relatório do TA-25N para substituir a base.';

    s.instrument.tag = def.tag;

    s.instrument.description = def.description || s.instrument.description;

    s.instrument.sector = def.sector || s.instrument.sector;

    s.instrument.location = def.sector || s.instrument.location;

    s.instrument.serial = def.serial || s.instrument.serial;

    s.instrument.model = def.model || s.instrument.model;

    s.instrument.manufacturer = def.manufacturer || s.instrument.manufacturer;

    s.instrument.type = def.type || s.instrument.type;

    if (def.rangeMin != null) s.instrument.rangeMin = def.rangeMin;

    if (def.rangeMax != null) s.instrument.rangeMax = def.rangeMax;

    if (def.unit) s.instrument.unit = def.unit;

    if (def.tolerance) s.tolerance = def.tolerance;

    if (def.points) {

      s.points = def.points.map(function (point) {

        return {

          id: C.uid('p'), ref: point.ref, measured: C.round(point.ref + point.error, 3),

          expected: '', direction: point.direction || 'up', time: '', stability: 0.02, note: ''

        };

      });

    } else {

      const scale = def.scale == null ? 1 : def.scale;

      s.points = s.points.map(function (point) {

        const ref = C.toNumber(point.ref);

        const measured = C.toNumber(point.measured);

        const error = Number.isFinite(ref) && Number.isFinite(measured) ? measured - ref : 0;

        return Object.assign({}, point, { id: C.uid('p'), measured: C.round(ref + error * scale, 3) });

      });

    }

    s.updatedAt = s.meta.importedAt;

    return s;

  }



  function buildDemoArchive() {

    const result = blankArchive();

    const defs = [

      { tag: 'TT-101', kind: 'transmitter', date: pastDate(11, 18), scale: 0.95, description: 'Transmissor de temperatura', sector: 'Linha 1 — Pasteurizador', serial: 'TX-231045', model: 'TT 302', manufacturer: 'Presys', technician: 'J. P. Souza' },

      { tag: 'TT-101', kind: 'transmitter', date: pastDate(7, 14), scale: 1.08, description: 'Transmissor de temperatura', sector: 'Linha 1 — Pasteurizador', serial: 'TX-231045', model: 'TT 302', manufacturer: 'Presys', technician: 'M. A. Lima' },

      { tag: 'TT-101', kind: 'transmitter', date: pastDate(3, 9), scale: 1.18, description: 'Transmissor de temperatura', sector: 'Linha 1 — Pasteurizador', serial: 'TX-231045', model: 'TT 302', manufacturer: 'Presys', technician: 'J. P. Souza' },

      { tag: 'TT-101', kind: 'transmitter', date: pastDate(1, 22), scale: 1.45, description: 'Transmissor de temperatura', sector: 'Linha 1 — Pasteurizador', serial: 'TX-231045', model: 'TT 302', manufacturer: 'Presys', technician: 'J. P. Souza', certificate: 'CAL-2026-0198' },

      { tag: 'TE-204', kind: 'rtd', date: pastDate(10, 6), scale: 1.0, description: 'Sensor RTD Pt100', sector: 'Linha 2 — Secador', serial: 'PT-88421', model: 'Pt100 classe A', manufacturer: 'WIKA', type: 'rtd', technician: 'C. R. Alves' },

      { tag: 'TE-204', kind: 'rtd', date: pastDate(5, 12), scale: 1.15, description: 'Sensor RTD Pt100', sector: 'Linha 2 — Secador', serial: 'PT-88421', model: 'Pt100 classe A', manufacturer: 'WIKA', type: 'rtd', technician: 'C. R. Alves' },

      { tag: 'TE-204', kind: 'rtd', date: pastDate(2, 3), scale: 1.35, description: 'Sensor RTD Pt100', sector: 'Linha 2 — Secador', serial: 'PT-88421', model: 'Pt100 classe A', manufacturer: 'WIKA', type: 'rtd', technician: 'C. R. Alves' },

      { tag: 'PT-310', kind: 'rtd', date: pastDate(6, 20), scale: 1.55, description: 'Indicador de temperatura', sector: 'Sala de utilidades', serial: 'IND-7712', model: 'PT-310', manufacturer: 'Presys', type: 'indicador', tolerance: { mode: 'absolute', value: 0.2 }, technician: 'M. A. Lima' },

      { tag: 'PT-310', kind: 'rtd', date: pastDate(2, 17), scale: 1.05, description: 'Indicador de temperatura', sector: 'Sala de utilidades', serial: 'IND-7712', model: 'PT-310', manufacturer: 'Presys', type: 'indicador', tolerance: { mode: 'absolute', value: 0.2 }, technician: 'M. A. Lima' },

      { tag: 'TE-450', kind: 'rtd', date: pastDate(4, 8), description: 'Sensor RTD Pt100', sector: 'Linha 3 — Tanque TQ-12', serial: 'PT-99031', model: 'Pt100 classe B', manufacturer: 'Novus', type: 'rtd', rangeMin: 0, rangeMax: 100, tolerance: { mode: 'absolute', value: 0.25 }, technician: 'C. R. Alves', points: [{ ref: 0, error: 0.02 }, { ref: 25, error: 0.03 }, { ref: 50, error: 0.04 }, { ref: 75, error: 0.05 }, { ref: 100, error: 0.07 }, { ref: 75, error: 0.06, direction: 'down' }, { ref: 50, error: 0.04, direction: 'down' }, { ref: 25, error: 0.02, direction: 'down' }] },

      { tag: 'TT-205', kind: 'transmitter', date: pastDate(0, 5), scale: 1.8, description: 'Transmissor de temperatura', sector: 'Caldeira — vapor', serial: 'TX-55210', model: 'TT 305', manufacturer: 'Presys', type: 'transmissor', technician: 'J. P. Souza', certificate: 'CAL-2026-0211' }

    ];

    result.records = defs.map(demoRecord);

    return result;

  }



  /* ------------------------------------------------------------------ */

  /* IndexedDB — arquivo original                                        */

  /* ------------------------------------------------------------------ */



  function openFileDB() {

    return new Promise(function (resolve, reject) {

      if (!window.indexedDB) { reject(new Error('IndexedDB indisponível')); return; }

      const request = window.indexedDB.open(DB_NAME, 1);

      request.onupgradeneeded = function () {

        const db = request.result;

        if (!db.objectStoreNames.contains(DB_STORE)) db.createObjectStore(DB_STORE, { keyPath: 'id' });

      };

      request.onsuccess = function () { resolve(request.result); };

      request.onerror = function () { reject(request.error || new Error('Falha ao abrir IndexedDB')); };

    });

  }



  async function putOriginalFile(id, file) {

    const db = await openFileDB();

    return new Promise(function (resolve, reject) {

      const tx = db.transaction(DB_STORE, 'readwrite');

      tx.objectStore(DB_STORE).put({ id: id, blob: file, name: file.name, type: file.type, size: file.size, savedAt: C.nowISO() });

      tx.oncomplete = function () { db.close(); resolve(true); };

      tx.onerror = tx.onabort = function () { db.close(); reject(tx.error || new Error('Falha ao gravar arquivo')); };

    });

  }



  async function getOriginalFile(id) {

    const db = await openFileDB();

    return new Promise(function (resolve, reject) {

      const tx = db.transaction(DB_STORE, 'readonly');

      const request = tx.objectStore(DB_STORE).get(id);

      request.onsuccess = function () { db.close(); resolve(request.result || null); };

      request.onerror = function () { db.close(); reject(request.error || new Error('Falha ao ler arquivo')); };

    });

  }



  async function deleteOriginalFile(id) {

    if (!id) return;

    try {

      const db = await openFileDB();

      await new Promise(function (resolve, reject) {

        const tx = db.transaction(DB_STORE, 'readwrite');

        tx.objectStore(DB_STORE).delete(id);

        tx.oncomplete = function () { db.close(); resolve(); };

        tx.onerror = tx.onabort = function () { db.close(); reject(tx.error); };

      });

    } catch (error) { console.warn('Falha ao remover arquivo original:', error); }

  }



  /* ------------------------------------------------------------------ */

  /* Navegação                                                           */

  /* ------------------------------------------------------------------ */



  function closeSidebar() {

    const sidebar = $('#sidebar');

    if (sidebar) sidebar.classList.remove('open');

  }



  function showView(view, skipRender) {

    if (!VIEW_META[view]) view = 'dashboard';

    activeView = view;

    $$('.nav-item').forEach(function (item) {

      item.classList.toggle('active', item.getAttribute('data-view') === view);

    });

    const meta = VIEW_META[view];

    const title = $('#pageTitle');

    const subtitle = $('#pageSubtitle');

    if (title) title.textContent = meta.title;

    if (subtitle) subtitle.textContent = meta.subtitle;

    $$('.view').forEach(function (section) {

      section.classList.toggle('active', section.id === 'view-' + view);

    });

    if (window.location.hash !== '#' + view) {

      try { window.history.replaceState(null, '', '#' + view); } catch (error) { window.location.hash = view; }

    }

    if (skipRender) return;

    if (view === 'dashboard') renderDashboard(true);

    else if (view === 'analise') renderAnalysis();

    else if (view === 'graficos') renderCharts();

    else if (view === 'historico') renderHistory();

    else if (view === 'relatorio') renderReport();

    else if (view === 'importar') checkBridge();

  }



  function goImport(openPicker) {

    showView('importar');

    if (openPicker) {

      window.setTimeout(function () {

        const input = $('#fileInput');

        if (input) input.click();

      }, 220);

    }

  }



  function bindNavigation() {

    $$('.nav-item').forEach(function (item) {

      item.addEventListener('click', function () {

        showView(item.getAttribute('data-view'));

        closeSidebar();

      });

    });

    const menu = $('#menuToggle');

    if (menu) menu.addEventListener('click', function (event) {

      event.stopPropagation();

      const sidebar = $('#sidebar');

      if (sidebar) sidebar.classList.toggle('open');

    });

    const history = $('#btnHistoryTop');

    if (history) history.addEventListener('click', function () { showView('historico'); });

    const importTop = $('#btnImportTop');

    if (importTop) importTop.addEventListener('click', function () { goImport(true); });

    document.addEventListener('click', function (event) {

      const go = event.target.closest('[data-go]');

      if (go) showView(go.getAttribute('data-go'));

      const sidebar = $('#sidebar');

      if (sidebar && sidebar.classList.contains('open') && !sidebar.contains(event.target) && event.target.id !== 'menuToggle') closeSidebar();

    });

    window.addEventListener('hashchange', function () {

      const hash = window.location.hash.replace('#', '');

      if (VIEW_META[hash] && hash !== activeView) showView(hash);

    });

  }



  /* ------------------------------------------------------------------ */

  /* Inicialização                                                       */

  /* ------------------------------------------------------------------ */



  function updateSidebarStorage() {

    const el = $('#sidebarStorage');

    if (!el) return;

    const count = archive ? archive.records.length : 0;

    el.textContent = 'Base local · ' + count + (count === 1 ? ' aferição' : ' aferições');

  }



  function renderAll() {

    ensureActiveRecord();

    populateRecordSelects();

    renderDemoBanner();

    renderDashboard(activeView === 'dashboard');

    renderAnalysis();

    renderHistory();

    renderReport();

    if (activeView === 'graficos') renderCharts();

    updateSidebarStorage();

  }



  function init() {

    bindNavigation();

    bindDashboard();

    bindImport();

    bindAnalysis();

    bindCharts();

    bindHistory();

    bindReport();

    bindGlobal();



    const inputDate = $('#importDate');

    if (inputDate && !inputDate.value) inputDate.value = ''; 



    let stored;

    try { stored = readArchive(); }

    catch (error) { toast('Base local indisponível', error.message, 'error', 15000); updateSaveStatus('Falha ao ler'); return; }

    if (stored) {

      archive = stored;

    } else {

      const legacy = C.loadSession();

      if (legacy && legacy.points && legacy.points.length) {

        archive = blankArchive();

        archive.records = [normalizeRecord(legacy)];

        if (saveArchive(true)) toast('Base migrada', 'O ensaio da versão anterior foi incorporado ao histórico.', 'ok', 6000);

      } else {

        archive = buildDemoArchive();

        saveArchive(true);

      }

    }



    ensureActiveRecord();

    const current = activeRecord();

    selectedHistoryTag = current ? recordTag(current) : '';



    const hash = window.location.hash.replace('#', '');

    activeView = VIEW_META[hash] ? hash : 'dashboard';

    renderAll();

    showView(activeView, true);



    if (/[?&]selftest=1/.test(window.location.search)) runSelfTests();

    else checkBridge();

  }



  /* ------------------------------------------------------------------ */

  /* Seletores de aferição e painel                                      */

  /* ------------------------------------------------------------------ */



  function recordOptionLabel(record) {

    const info = statusInfo(metricsFor(record).summary.conformity);

    return recordDisplay(record) + ' · ' + C.formatDate(recordDate(record)) + ' · ' + info.label;

  }



  function populateRecordSelects() {

    const records = sortedRecords();

    const options = records.map(function (record) {

      return '<option value="' + esc(record.id) + '">' + esc(recordOptionLabel(record)) + '</option>';

    }).join('');

    $$('.js-record-select').forEach(function (select) {

      select.innerHTML = options || '<option value="">Nenhuma aferição cadastrada</option>';

      select.value = activeRecordId;

      select.disabled = !records.length;

    });

  }



  function renderDemoBanner() {

    const banner = $('#demoBanner');

    if (!banner) return;

    const hasDemo = archive.records.some(function (record) { return record.meta && record.meta.demo; });

    banner.classList.toggle('hidden', !hasDemo);

  }



  function kpiCard(label, value, sub, tone) {

    return '<div class="kpi ' + (tone || '') + '"><div class="k">' + esc(label) + '</div>' +

      '<div class="v">' + value + '</div><div class="s">' + esc(sub) + '</div></div>';

  }



  function buildMonthly(records) {

    const months = [];

    const now = new Date();

    for (let i = 11; i >= 0; i -= 1) {

      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);

      const key = d.getFullYear() + '-' + pad2(d.getMonth() + 1);

      const label = d.toLocaleDateString('pt-BR', { month: 'short' }).replace('.', '') + '/' + String(d.getFullYear()).slice(2);

      months.push({ key: key, label: label, conform: 0, non: 0 });

    }

    const index = {};

    months.forEach(function (month, i) { index[month.key] = i; });

    records.forEach(function (record) {

      const key = recordDate(record).slice(0, 7);

      if (!(key in index)) return;

      const month = months[index[key]];

      const conformity = metricsFor(record).summary.conformity;

      if (conformity === 'nao_conforme') month.non += 1;

      else if (conformity === 'conforme' || conformity === 'conforme_atencao') month.conform += 1;

    });

    return months;

  }



  function renderRecent(records) {

    const host = $('#dashboardRecent');

    if (!host) return;

    if (!records.length) {

      host.innerHTML = emptyState('Nenhuma aferição no período', 'Importe um relatório do TA-25N ou amplie o período selecionado.');

      return;

    }

    host.innerHTML = '<div class="recent-list">' + records.slice(0, 6).map(function (record) {

      const m = metricsFor(record);

      const unit = record.instrument.unit || '°C';

      const info = statusInfo(m.summary.conformity);

      const meta = [record.instrument.description || 'Instrumento'];

      if (record.instrument.sector) meta.push(record.instrument.sector);

      meta.push(C.formatDate(recordDate(record)));

      return '<button type="button" class="recent-row" data-record="' + esc(record.id) + '">' +

        '<div class="recent-main"><div class="recent-tag">' + esc(recordDisplay(record)) + '</div>' +

        '<div class="recent-meta">' + esc(meta.join(' · ')) + '</div></div>' +

        '<div class="recent-side"><span class="recent-dev">' + esc(fmtSigned(m.summary.maxError, 2, unit)) + '</span>' +

        '<span class="badge ' + info.badge + '">' + esc(info.label) + '</span></div></button>';

    }).join('') + '</div>';

  }



  function renderAttention() {

    const host = $('#dashboardAttention');

    const count = $('#attentionCount');

    if (!host) return;

    const latestByTag = new Map();

    sortedRecords().forEach(function (record) {

      const key = recordTag(record) || record.id;

      if (!latestByTag.has(key)) latestByTag.set(key, record);

    });

    const attention = Array.from(latestByTag.values()).filter(function (record) {

      return metricsFor(record).summary.conformity === 'nao_conforme';

    });

    if (count) count.textContent = String(attention.length);

    if (!attention.length) {

      host.innerHTML = '<div class="attention-empty"><span class="attention-check">✓</span><strong>Nenhuma pendência</strong>' +

        '<p>Todas as últimas aferições estão dentro da tolerância.</p></div>';

      return;

    }

    host.innerHTML = '<div class="attention-list">' + attention.slice(0, 6).map(function (record) {

      const m = metricsFor(record);

      const unit = record.instrument.unit || '°C';

      const where = record.instrument.sector ? esc(record.instrument.sector) + ' · ' : '';

      return '<button type="button" class="attention-item" data-record="' + esc(record.id) + '">' +

        '<div class="attention-main"><strong>' + esc(recordDisplay(record)) + '</strong>' +

        '<span>' + where + 'última em ' + esc(C.formatDate(recordDate(record))) + '</span></div>' +

        '<div class="attention-side"><span class="attention-dev">' + esc(fmtSigned(m.summary.maxError, 2, unit)) + '</span>' +

        '<span class="row-action">Analisar</span></div></button>';

    }).join('') + '</div>';

  }



  function renderDashboard(withCharts) {

    const periodSelect = $('#dashboardPeriod');

    const period = periodSelect ? periodSelect.value : '365';

    const periodLabels = { '365': 'Últimos 12 meses', '90': 'Últimos 90 dias', '30': 'Últimos 30 dias', 'all': 'Todo o histórico' };

    const records = filterByPeriod(sortedRecords(), period);

    let conform = 0;

    let non = 0;

    records.forEach(function (record) {

      const conformity = metricsFor(record).summary.conformity;

      if (conformity === 'nao_conforme') non += 1;

      else if (conformity === 'conforme' || conformity === 'conforme_atencao') conform += 1;

    });

    const evaluated = conform + non;

    const percent = evaluated ? conform / evaluated * 100 : 0;

    const instruments = uniqueTags(records).length;

    const tone = percent >= 95 ? 'good' : percent >= 85 ? 'warn' : 'danger';



    const kpis = $('#dashboardKpis');

    if (kpis) {

      kpis.innerHTML =

        kpiCard('Aferições no período', String(records.length), periodLabels[period] || 'Período selecionado') +

        kpiCard('Instrumentos cadastrados', String(instruments), 'TAGs distintas no período', 'good') +

        kpiCard('Conformes', String(conform), 'Dentro da tolerância', 'good') +

        kpiCard('Não conformes', String(non), 'Fora da tolerância', non ? 'danger' : 'good') +

        kpiCard('Conformidade', C.fmt(percent, 1) + '<small>%</small>', 'Meta ≥ 95%', tone);

    }

    const badge = $('#dashboardPeriodBadge');

    if (badge) badge.textContent = period === 'all' ? 'todo o histórico' : period === '365' ? '12 meses' : period + ' dias';

    const intro = $('#dashboardIntroText');

    if (intro) {

      intro.textContent = records.length

        ? records.length + ' aferição(ões) no período, ' + conform + ' conforme(s) e ' + non + ' não conforme(s).'

        : 'Acompanhe a conformidade, os instrumentos cadastrados e as últimas aferições.';

    }

    const foot = $('#dashboardComplianceFoot');

    if (foot) {

      foot.innerHTML = '<div><span>Conformes</span><strong>' + conform + '</strong></div>' +

        '<div><span>Não conformes</span><strong>' + non + '</strong></div>' +

        '<div><span>Avaliadas</span><strong>' + evaluated + '</strong></div>';

    }

    renderRecent(records);

    renderAttention();

    if (withCharts) {

      Charts.monthly('dashboardMonthly', buildMonthly(records));

      Charts.compliance('dashboardCompliance', { conform: conform, non: non }, true);

    }

  }



  function bindDashboard() {

    const period = $('#dashboardPeriod');

    if (period) period.addEventListener('change', function () { renderDashboard(true); });

    const remove = $('#btnRemoveDemo');

    if (remove) remove.addEventListener('click', function () {

      if (!archive.records.some(function (r) { return r.meta.demo; })) return;

      if (!window.confirm('Remover todas as aferições de demonstração da base?')) return;

      const previousRecords = archive.records;

      archive.records = archive.records.filter(function (record) { return !record.meta.demo; });

      if (!saveArchive()) { archive.records = previousRecords; return; }

      ensureActiveRecord();

      const current = activeRecord();

      selectedHistoryTag = current ? recordTag(current) : '';

      saveArchive();

      renderAll();

      toast('Exemplos removidos', 'A base agora contém apenas aferições importadas.', 'ok');

    });

    const importBanner = $('#btnImportDemoBanner');

    if (importBanner) importBanner.addEventListener('click', function () { goImport(true); });

    const recent = $('#dashboardRecent');

    if (recent) recent.addEventListener('click', function (event) {

      const row = event.target.closest('[data-record]');

      if (!row) return;

      activeRecordId = row.getAttribute('data-record');

      const current = activeRecord();

      if (current) selectedHistoryTag = recordTag(current);

      renderAll();

      showView('analise');

    });

    const attention = $('#dashboardAttention');

    if (attention) attention.addEventListener('click', function (event) {

      const row = event.target.closest('[data-record]');

      if (!row) return;

      activeRecordId = row.getAttribute('data-record');

      const current = activeRecord();

      if (current) selectedHistoryTag = recordTag(current);

      renderAll();

      showView('analise');

    });

  }



  /* ------------------------------------------------------------------ */

  /* Importação — leitura do arquivo                                     */

  /* ------------------------------------------------------------------ */



  function updateImportSteps(step) {

    const order = { upload: 1, review: 2, done: 3 };

    const current = order[step] || 1;

    ['stepUpload', 'stepReview', 'stepDone'].forEach(function (id, index) {

      const el = $('#' + id);

      if (!el) return;

      el.classList.toggle('active', index + 1 === current);

      el.classList.toggle('done', index + 1 < current);

    });

  }



  function setImportHint(text) {

    const hint = $('#importHint');

    if (!hint) return;

    hint.innerHTML = '<span class="hint-dot"></span>' + esc(text);

  }



  function selectFile(file) {

    if (!file) return;

    const ext = String(file.name || '').split('.').pop().toLowerCase();

    if (ALLOWED_EXT.indexOf(ext) < 0) {

      toast('Formato não aceito', 'Use PDF, CSV, TXT, TSV ou JSON emitido pelo TA-25N.', 'warn', 7000);

      return;

    }

    if (file.size > MAX_FILE_BYTES) {

      toast('Arquivo muito grande', 'O limite é 30 MB por relatório.', 'warn', 7000);

      return;

    }

    selectedFile = file;

    pendingImport = null;

    const box = $('#selectedFile');

    const type = $('#selectedFileType');

    const name = $('#selectedFileName');

    const size = $('#selectedFileSize');

    if (box) box.classList.remove('hidden');

    if (type) type.textContent = ext.toUpperCase();

    if (name) name.textContent = file.name;

    if (size) size.textContent = formatBytes(file.size) + ' · ' + (file.type || 'arquivo local');

    const process = $('#btnProcess');

    if (process) process.disabled = false;

    const preview = $('#previewSection');

    if (preview) preview.classList.add('hidden');

    updateImportSteps('upload');

  }



  function clearImport(resetFile) {

    pendingImport = null;

    if (resetFile) {

      selectedFile = null;

      const input = $('#fileInput');

      if (input) input.value = '';

      const box = $('#selectedFile');

      if (box) box.classList.add('hidden');

      const process = $('#btnProcess');

      if (process) process.disabled = true;

    }

    const preview = $('#previewSection');

    if (preview) preview.classList.add('hidden');

    const body = $('#previewBody');

    if (body) body.innerHTML = '';

    updateImportSteps('upload');

  }



  function setBusy(value) {

    busy = !!value;

    const button = $('#btnProcess');

    if (!button) return;

    if (value) {

      button.dataset.original = button.innerHTML;

      button.disabled = true;

      button.textContent = 'Processando…';

    } else {

      button.innerHTML = button.dataset.original || button.innerHTML;

      button.disabled = !selectedFile;

    }

  }



  function textItemsToText(items) {

    const lines = [];

    (items || []).forEach(function (item) {

      const str = item.str;

      if (!str || !str.trim() || !item.transform) return;

      const x = item.transform[4];

      const y = item.transform[5];

      const width = item.width || 0;

      let line = lines.find(function (candidate) { return Math.abs(candidate.y - y) < 2.8; });

      if (!line) { line = { y: y, items: [] }; lines.push(line); }

      line.items.push({ str: str, x: x, width: width });

    });

    lines.sort(function (a, b) { return b.y - a.y; });

    return lines.map(function (line) {

      line.items.sort(function (a, b) { return a.x - b.x; });

      let out = '';

      let previousEnd = null;

      line.items.forEach(function (item) {

        if (previousEnd != null) {

          const gap = item.x - previousEnd;

          if (gap > 7) out += '\t';

          else if (gap > 1.2) out += ' ';

        }

        out += item.str.replace(/\s+/g, ' ');

        previousEnd = item.x + item.width;

      });

      return out.trim();

    }).filter(Boolean).join('\n');

  }



  async function extractPdf(file) {

    if (!window.pdfjsLib) {

      throw new Error('Leitor de PDF não carregado. Abra a interface pelo iniciar.bat ou importe os resultados em CSV.');

    }

    try {

      window.pdfjsLib.GlobalWorkerOptions.workerSrc = 'assets/vendor/pdf.worker.min.js';

    } catch (error) { /* ignore */ }

    const buffer = await file.arrayBuffer();

    const pdf = await window.pdfjsLib.getDocument({ data: buffer }).promise;

    const pages = [];

    try {

      for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {

        const page = await pdf.getPage(pageNumber);

        const content = await page.getTextContent();

        pages.push({ page: pageNumber, text: textItemsToText(content.items) });

        page.cleanup();

      }

      const official = window.TAPresys && window.TAPresys.parsePDF(pages);
      if (official) return window.TAPresys.asImport(official, file);

      const sections = window.TAManual.reportSections(pages);

      const fullText = pages.map(function (p) { return p.text; }).join('\n');

      const metadata = C.extractMetadata(fullText);

      const imported = C.defaultSession();

      imported.instrument.tag = metadata.tag || ($('#importTag') ? $('#importTag').value : '');

      imported.instrument.serial = metadata.serial || '';

      imported.instrument.model = metadata.model || '';

      imported.instrument.rangeMin = metadata.rangeMin != null ? metadata.rangeMin : 0;

      imported.instrument.rangeMax = metadata.rangeMax != null ? metadata.rangeMax : 140;

      imported.environment.date = metadata.date || ($('#importDate') ? $('#importDate').value : '');

      imported.environment.technician = metadata.technician || '';

      imported.environment.certificate = metadata.certificate || '';

      if (metadata.tolerance) imported.tolerance = metadata.tolerance;

      imported.points = sections.flatMap(function (section) { return section.points; });

      Object.assign(imported.task, metadata.task || {});
    imported.task.id = metadata.certificate || '';

      return { kind: 'session', session: imported, points: imported.points,

        fileName: file.name, file: file, metadata: metadata, sections: sections };

    } finally { await pdf.destroy(); }

  }



  async function importJsonFile(file) {

    let data;

    try { data = JSON.parse(await file.text()); }

    catch (error) { throw new Error('O arquivo JSON não é válido.'); }



    if (Array.isArray(data)) data = { records: data };

    if (data && Array.isArray(data.records)) {

      const incoming = data.records.map(normalizeRecord).filter(function (record) { return record.points.length; });

      if (!incoming.length) throw new Error('O JSON não contém aferições com pontos.');
      const missingDate = incoming.find(record => !validCalibrationDate(record.environment.date));
      if (missingDate) throw new Error('A aferição ' + (missingDate.instrument.tag || missingDate.id) + ' não tem data de calibração válida. Informe a data no backup ou importe essa aferição individualmente para completá-la na conferência. Nenhuma aferição foi importada.');

      if (!window.confirm('O arquivo contém ' + incoming.length + ' aferição(ões). Importar todas para o histórico?')) {

        return { kind: 'cancelled' };

      }

      const previousRecords = archive.records.slice();

      incoming.forEach(function (record) {

        record.id = uniqueRecordId(record.id);

        record.meta.demo = false;

        record.meta.importedAt = C.nowISO();

        if (!record.meta.source) record.meta.source = file.name;

        archive.records.push(record);

      });

      if (!saveArchive()) {

        archive.records = previousRecords;

        throw new Error('Não foi possível salvar o backup. Nenhuma aferição foi adicionada.');

      }

      renderAll();

      showView('historico');

      toast('Backup importado', incoming.length + ' aferição(ões) adicionada(s) ao histórico.', 'ok', 7000);

      return { kind: 'archive', count: incoming.length };

    }



    const raw = data && data.session ? data.session : data;

    if (!raw || !raw.instrument || !Array.isArray(raw.points)) {

      throw new Error('O JSON não parece ser um backup de ensaio (faltam “instrument” e “points”).');

    }

    const session = C.normalizeSession(raw);

    session.meta.demo = false;

    return {

      kind: 'session',

      session: session,

      fileName: file.name,

      file: file,

      metadata: {

        tag: session.instrument.tag,

        date: session.environment.date,

        serial: session.instrument.serial,

        sector: session.instrument.sector

      }

    };

  }



  async function readImportFile(file) {

    const lower = String(file.name || '').toLowerCase();

    if (lower.endsWith('.json')) return importJsonFile(file);

    if (lower.endsWith('.pdf')) return extractPdf(file);

    const text = await C.readTextFile(file);

    const official = window.TAPresys && window.TAPresys.parseCSV(text);
    if (official) return window.TAPresys.asImport(official, file);

    const parsed = C.parseTable(text);

    if (!parsed.rows.length) {

      throw new Error('Nenhuma tabela numérica foi encontrada. Confira o arquivo ou exporte os resultados como CSV e importe novamente.');

    }

    parsed.rawText = text;

    parsed.metadata = C.extractMetadata(text);

    return {

      kind: 'table',

      parsed: parsed,

      mapping: Object.assign({}, parsed.mapping),

      fileName: file.name,

      file: file,

      metadata: parsed.metadata

    };

  }



  function applyMetadataToSourceFields(metadata) {

    if (!metadata) return;

    if (metadata.tag) {

      const tag = $('#importTag');

      if (tag) tag.value = metadata.tag;

    }

    if (metadata.date) {

      const date = $('#importDate');

      if (date) date.value = metadata.date;

    }

    if (metadata.tag || metadata.date) {

      const parts = [];

      if (metadata.tag) parts.push('TAG ' + metadata.tag);

      if (metadata.date) parts.push('data ' + C.formatDate(metadata.date));

      setImportHint('Identificado no relatório: ' + parts.join(' · ') + '. Confira os dados na prévia antes de salvar.');

    }

  }



  async function processSelectedFile() {

    if (!selectedFile || busy) return;

    setBusy(true);

    try {

      const result = await readImportFile(selectedFile);

      if (!result || result.kind === 'cancelled') return;

      if (result.kind === 'archive') return;

      pendingImport = result;

      applyMetadataToSourceFields(result.metadata);

      renderPreview();

      const preview = $('#previewSection');

      if (preview) {

        preview.classList.remove('hidden');

        updateImportSteps('review');

        window.setTimeout(function () { preview.scrollIntoView({ behavior: 'smooth', block: 'start' }); }, 100);

      }

      toast('Arquivo processado', 'Confira a identificação, o mapeamento e os pontos antes de salvar.', 'ok', 6000);

    } catch (error) {

      console.error(error);

      toast('Falha ao processar', error.message || 'Verifique o arquivo e tente novamente.', 'error', 9000);

    } finally {

      setBusy(false);

    }

  }



  async function useDemoFile() {

    try {

      let text = DEMO_CSV;

      let name = 'transmissor-0-150-demo.csv';

      try {

        const response = await fetch('exemplos/CSV/transmissor-0-150.csv', { cache: 'no-store' });

        if (response.ok) { text = C.decodeTextBuffer(await response.arrayBuffer()).text; name = 'transmissor-0-150.csv'; }

      } catch (error) { /* usa o conteúdo embutido */ }

      const file = new File([text], name, { type: 'text/csv' });

      const tag = $('#importTag');

      const date = $('#importDate');

      if (tag && !tag.value) tag.value = 'TT-101';

      if (date && !date.value) date.value = C.isoDate();

      selectFile(file);

      await processSelectedFile();

    } catch (error) {

      toast('Falha no exemplo', error.message, 'error', 7000);

    }

  }



  function bindImport() {

    const fileInput = $('#fileInput');

    const dropzone = $('#dropzone');

    if (dropzone && fileInput) {

      dropzone.addEventListener('click', function () { fileInput.click(); });

      dropzone.addEventListener('keydown', function (event) {

        if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); fileInput.click(); }

      });

      ['dragenter', 'dragover'].forEach(function (name) {

        dropzone.addEventListener(name, function (event) { event.preventDefault(); dropzone.classList.add('dragover'); });

      });

      ['dragleave', 'drop'].forEach(function (name) {

        dropzone.addEventListener(name, function (event) { event.preventDefault(); dropzone.classList.remove('dragover'); });

      });

      dropzone.addEventListener('drop', function (event) {

        const file = event.dataTransfer.files && event.dataTransfer.files[0];

        if (file) selectFile(file);

      });

      fileInput.addEventListener('change', function () {

        const file = fileInput.files && fileInput.files[0];

        if (file) selectFile(file);

        fileInput.value = '';

      });

    }

    const clear = $('#btnClearFile');

    if (clear) clear.addEventListener('click', function () { clearImport(true); });

    const process = $('#btnProcess');

    if (process) process.addEventListener('click', processSelectedFile);

    const demo = $('#btnDemoFile');

    if (demo) demo.addEventListener('click', useDemoFile);

    const discard = $('#btnDiscardPreview');

    if (discard) discard.addEventListener('click', function () {

      clearImport(true);

      toast('Prévia descartada', 'O arquivo selecionado foi removido.', 'ok', 3500);

    });

    const save = $('#btnSaveImport');

    if (save) save.addEventListener('click', saveImport);

    const body = $('#previewBody');

    if (body) {

      body.addEventListener('input', onPreviewInput);

      body.addEventListener('change', onPreviewChange);

      body.addEventListener('click', onPreviewClick);

    }

    const refresh = $('#btnBridgeRefresh');

    if (refresh) refresh.addEventListener('click', checkBridge);

    const bridgeImport = $('#btnBridgeImport');

    if (bridgeImport) bridgeImport.addEventListener('click', importBridgeFile);

    const bridgeSelect = $('#bridgeSelect');

    if (bridgeSelect) bridgeSelect.addEventListener('change', function () {

      if (bridgeImport) bridgeImport.disabled = !bridgeFiles[Number(bridgeSelect.value)];

    });

  }



  /* ------------------------------------------------------------------ */

  /* Importação — prévia e conferência                                   */

  /* ------------------------------------------------------------------ */



  function inferType(metadata) {

    const text = C.normalizeText([metadata && metadata.model, metadata && metadata.tag, metadata && metadata.manufacturer, metadata && metadata.sector, metadata && metadata.task && metadata.task.sensor].join(' '));

    if (/pt100|rtd|termoresist|pt 100/.test(text)) return 'rtd';

    if (/termopar|thermocouple|tipo k|tipo j|tipo t|\btc\b/.test(text)) return 'termopar';

    if (/indicador|termometro|mostrador/.test(text)) return 'indicador';

    if (/termostato|termochave/.test(text)) return 'termostato';

    return 'transmissor';

  }



  function previewDefaults() {

    const source = pendingImport || {};

    const metadata = source.metadata || {};

    const session = source.session || null;

    const parsed = source.parsed || null;

    const sourceTag = $('#importTag') ? $('#importTag').value : '';

    const sourceDate = $('#importDate') ? $('#importDate').value : '';

    const sourceEquipment = $('#importEquipment') ? $('#importEquipment').value : 'Presys TA-25N';

    const sourceSerial = $('#importEquipmentSerial') ? $('#importEquipmentSerial').value : '';

    const type = session ? session.instrument.type : inferType(metadata);

    const d = {

      tag: session ? session.instrument.tag : (metadata.tag || sourceTag || ''),

      description: session ? session.instrument.description : '',

      sector: session ? session.instrument.sector : (metadata.sector || ''),

      serial: session ? session.instrument.serial : (metadata.serial || ''),

      model: session ? session.instrument.model : (metadata.model || ''),

      manufacturer: session ? session.instrument.manufacturer : (metadata.manufacturer || ''),

      type: type,

      rangeMin: session ? session.instrument.rangeMin : (metadata.rangeMin != null ? metadata.rangeMin : 0),

      rangeMax: session ? session.instrument.rangeMax : (metadata.rangeMax != null ? metadata.rangeMax : 150),

      unit: session ? session.instrument.unit : (parsed ? parsed.unit : '°C'),

      date: (session && session.environment.date) || metadata.date || sourceDate || '',

      technician: session ? session.environment.technician : (metadata.technician || ''),

      procedure: session ? session.environment.procedure : (metadata.procedure || ''),

      certificate: session ? session.environment.certificate : (metadata.certificate || ''),

      equipment: session ? session.origin.equipment : sourceEquipment,

      equipmentSerial: session ? session.origin.serial : sourceSerial,

      standardId: session ? session.standard.id : '',

      standardCert: session ? session.standard.certificate : '',

      standardU: session ? session.standard.uncertainty : 0.05,

      standardK: session ? session.standard.k : 2,

      ambientTemp: session ? session.environment.ambientTemp : 23,

      humidity: session ? session.environment.humidity : 50,

      toleranceMode: session ? session.tolerance.mode : (metadata.tolerance ? metadata.tolerance.mode : 'percent_fs'),

      toleranceValue: session ? session.tolerance.value : (metadata.tolerance ? metadata.tolerance.value : 0.5),

      rule: session ? session.decision.rule : 'simple',

      notes: session ? session.environment.notes : '',

      reference: session ? session.standard.reference : 'external'

    };

    if (!d.description) d.description = C.TYPE_LABELS[d.type] || '';

    return d;

  }



  function pvInput(id, label, value, type, extra) {

    return '<label class="field ' + (extra || '') + '"><span>' + esc(label) + '</span>' +

      '<input id="' + id + '" type="' + (type || 'text') + '"' + (id === 'pvDate' ? ' required aria-required="true"' : '') + ' value="' + esc(value == null ? '' : value) + '"></label>';

  }



  function pvTextarea(id, label, value, extra) {

    return '<label class="field ' + (extra || '') + '"><span>' + esc(label) + '</span>' +

      '<textarea id="' + id + '" rows="2">' + esc(value == null ? '' : value) + '</textarea></label>';

  }



  function pvSelect(id, label, options, value, extra) {

    const html = options.map(function (option) {

      const optionValue = typeof option === 'string' ? option : option.value;

      const optionLabel = typeof option === 'string' ? option : option.label;

      return '<option value="' + esc(optionValue) + '"' + (String(optionValue) === String(value) ? ' selected' : '') + '>' + esc(optionLabel) + '</option>';

    }).join('');

    return '<label class="field ' + (extra || '') + '"><span>' + esc(label) + '</span><select id="' + id + '">' + html + '</select></label>';

  }



  function typeOptions() {

    return Object.keys(C.TYPE_LABELS).map(function (key) { return { value: key, label: C.TYPE_LABELS[key] }; });

  }



  function toleranceModeOptions() {

    return Object.keys(C.TOLERANCE_LABELS).map(function (key) { return { value: key, label: C.TOLERANCE_LABELS[key] }; });

  }



  function ruleOptions() {

    return Object.keys(C.RULE_LABELS).map(function (key) { return { value: key, label: C.RULE_LABELS[key] }; });

  }



  function columnOptions(headers, selected) {

    let html = '<option value="-1">— não usar —</option>';

    (headers || []).forEach(function (header, index) {

      html += '<option value="' + index + '"' + (Number(selected) === index ? ' selected' : '') + '>Coluna ' + (index + 1) + ' · ' + esc(header) + '</option>';

    });

    return html;

  }



  function renderPreview() {

    if (!pendingImport) return;

    const d = previewDefaults();

    const source = pendingImport;
    const session = source.session || null;

    const parsed = source.parsed;

    const subtitle = $('#previewSubtitle');

    if (subtitle) {

      subtitle.textContent = source.fileName + (parsed ? ' · ' + parsed.rows.length + ' linha(s) · unidade ' + parsed.unit : ' · backup JSON');

    }

    const chips = [];

    if (parsed) {

      chips.push('<span class="preview-chip"><b>' + parsed.rows.length + '</b> linhas</span>');

      chips.push('<span class="preview-chip"><b>' + parsed.headers.length + '</b> colunas</span>');

      chips.push('<span class="preview-chip">separador: <b>' + esc(parsed.delimiter === ';' ? 'ponto e vírgula' : parsed.delimiter === ',' ? 'vírgula' : parsed.delimiter === '\t' ? 'tabulação' : 'espaços') + '</b></span>');

      chips.push('<span class="preview-chip">unidade: <b>' + esc(parsed.unit) + '</b></span>');

      if (source.page) chips.push('<span class="preview-chip">página: <b>' + source.page + '</b></span>');

    } else {

      chips.push('<span class="preview-chip">' + (source.sections ? 'Relatório completo' : 'backup JSON') + '</span>');

      chips.push('<span class="preview-chip"><b>' + (source.session ? source.session.points.length : 0) + '</b> pontos</span>');

    }

    chips.push('<span class="preview-chip">fonte: <b>' + esc(source.fileName) + '</b></span>');



    const mappingHtml = parsed ? (

      '<div class="form-section"><div class="form-section-head ta-help-section-head"><div><h3>Mapeamento das colunas</h3>' +

      '<p>Indique a referência, o valor encontrado e as colunas auxiliares.</p></div><button type="button" class="ta-help-button" data-help-topic="mapping" aria-label="Ajuda: mapeamento das colunas" aria-haspopup="dialog" aria-controls="ta-help-dialog" title="Ajuda: mapeamento das colunas">?</button></div>' +

      '<div class="form-grid cols-4">' +

      '<label class="field"><span>Referência</span><select id="pvMapRef">' + columnOptions(parsed.headers, source.mapping.ref) + '</select></label>' +

      '<label class="field"><span>Valor encontrado</span><select id="pvMapMeasured">' + columnOptions(parsed.headers, source.mapping.measured) + '</select></label>' +

      '<label class="field"><span>Sentido</span><select id="pvMapDirection">' + columnOptions(parsed.headers, source.mapping.direction) + '</select></label>' +

      '<label class="field"><span>Esperado</span><select id="pvMapExpected">' + columnOptions(parsed.headers, source.mapping.expected) + '</select></label>' +

      '<label class="field"><span>Hora</span><select id="pvMapTime">' + columnOptions(parsed.headers, source.mapping.time) + '</select></label>' +

      '<label class="field"><span>Estabilidade</span><select id="pvMapStability">' + columnOptions(parsed.headers, source.mapping.stability) + '</select></label>' +

      '<label class="field"><span>Sentido padrão</span><select id="pvDefaultDirection"><option value="up">Subida</option><option value="down">Descida</option></select></label>' +

      '<div class="field mapping-note"><span>&nbsp;</span><small>Alterar o mapeamento recalcula os pontos.</small></div>' +

      '</div></div>'

    ) : '';



    const body = $('#previewBody');

    if (!body) return;

    body.innerHTML =

      '<div class="preview-chips">' + chips.join('') + '</div>' +

      '<div class="form-section"><div class="form-section-head"><div><h3>Identificação do instrumento</h3>' +

      '<p>Dados que serão gravados no histórico e no relatório.</p></div></div>' +

      '<div class="form-grid cols-4">' +

      pvInput('pvTag', 'TAG do instrumento *', d.tag) +

      pvInput('pvDescription', 'Descrição', d.description, 'text', 'span-2') +

      pvInput('pvSerial', 'Número de série', d.serial) +

      pvInput('pvModel', 'Modelo', d.model) +

      pvInput('pvManufacturer', 'Fabricante', d.manufacturer) +

      pvSelect('pvType', 'Tipo', typeOptions(), d.type) +

      pvSelect('pvUnit', 'Unidade', ['°C', '°F', 'K'], d.unit) +

      pvInput('pvRangeMin', 'Faixa mínima', d.rangeMin, 'number') +

      pvInput('pvRangeMax', 'Faixa máxima', d.rangeMax, 'number') +

      pvInput('pvSector', 'Setor / local de instalação', d.sector, 'text', 'span-2') +

      '</div></div>' +

      '<div class="form-section"><div class="form-section-head ta-help-section-head"><button type="button" class="ta-help-button" data-help-topic="origin" aria-label="Ajuda: origem, condições e padrão" aria-haspopup="dialog" aria-controls="ta-help-dialog" title="Ajuda: origem, condições e padrão">?</button><div><h3>Origem, condições e padrão</h3>' +

      '<p>Equipamento de origem, método e referências metrológicas.</p></div></div>' +

      '<div class="form-grid cols-4">' +

      pvSelect('pvEquipment', 'Equipamento de origem', ['Presys TA-25N', 'Presys TA-35N', 'Presys TA-50N', 'Presys T-25N', 'Outro calibrador'], d.equipment) +

      pvInput('pvEquipmentSerial', 'Série do equipamento', d.equipmentSerial) +

      pvInput('pvDate', 'Data da calibração *', d.date, 'date') +

      pvInput('pvTechnician', 'Técnico responsável', d.technician) +

      pvInput('pvCertificate', 'Relatório / certificado', d.certificate) +

      pvInput('pvProcedure', 'Procedimento / método', d.procedure, 'text', 'span-2') +

      pvInput('pvStandardId', 'Padrão utilizado', d.standardId) +

      pvInput('pvStandardCert', 'Certificado do padrão', d.standardCert) +

      pvInput('pvStandardU', 'Incerteza do padrão', d.standardU, 'number') +

      pvInput('pvStandardK', 'Fator k', d.standardK, 'number') +

      pvSelect('pvReference', 'Referência de controle', [{ value: 'external', label: 'Sonda externa' }, { value: 'internal', label: 'Referência interna do bloco' }, { value: 'external_std', label: 'Termômetro padrão externo' }], d.reference) +

      pvInput('pvAmbientTemp', 'Temperatura ambiente (°C)', d.ambientTemp, 'number') +

      pvInput('pvHumidity', 'Umidade relativa (%)', d.humidity, 'number') +

      pvTextarea('pvNotes', 'Observações', d.notes, 'span-4') +

      '</div></div>' +

      '<div class="form-section"><div class="form-section-head ta-help-section-head"><div><h3>Critério de aceitação</h3>' +

      '<p>A tolerância pode ser ajustada depois na análise de desvios.</p></div><button type="button" class="ta-help-button" data-help-topic="criteria" aria-label="Ajuda: critério de aceitação" aria-haspopup="dialog" aria-controls="ta-help-dialog" title="Ajuda: critério de aceitação">?</button></div>' +

      '<div class="form-grid cols-4">' +

      pvSelect('pvToleranceMode', 'Modo da tolerância', toleranceModeOptions(), d.toleranceMode) +

      pvInput('pvToleranceValue', 'Valor da tolerância', d.toleranceValue, 'number') +

      pvSelect('pvRule', 'Regra de decisão', ruleOptions(), d.rule) +

      '<div class="field"><span>Unidade da tolerância</span><div class="input-unit static"><input id="pvToleranceUnit" type="text" readonly value="%"></div></div>' +

      '</div><div class="criterion-summary" id="pvCriterion"></div></div>' +

      mappingHtml +

      '<div class="form-section"><div class="form-section-head"><div><h3>Pontos identificados</h3>' +

      '<p>Revise os valores. Você pode editar, remover ou adicionar pontos.</p></div>' +

      '<button class="btn btn-ghost btn-small" id="pvAddPoint" type="button">Adicionar ponto</button></div>' +

      '<div class="table-wrap pv-table-wrap"><table class="data-table points-preview-table"><thead><tr>' +

      '<th class="center">#</th><th>Referência</th><th>Encontrado</th><th>Sentido</th>' +

      '<th>Observação</th><th>Nominal</th><th>Erro original</th><th>Fase</th>' +
      (session && session.task.importFormat ? '<th>Erro original (%)</th><th>Resultado original</th>' : '') + '<th></th></tr></thead>' +

      '<tbody id="pvPointsBody"></tbody></table></div>' +

      '<div class="validation-box" id="pvValidation"></div></div>';



    if (parsed) {

      const direction = $('#pvDefaultDirection');

      if (direction) direction.value = 'up';

    }

    pendingImport.points = source.points || (source.session ? source.session.points.map(C.clone) : []);

    if (parsed && (!pendingImport.points || !pendingImport.points.length)) regeneratePreviewPoints(false);

    if (window.TAManualUI) {

      const initial = sessionFromPreview();

      $('#previewBody').insertAdjacentHTML('beforeend', '<div class="form-section"><h3>Configuração metrológica</h3>' + window.TAManualUI.configHTML('preview', initial) + '</div>');

      ['pvStandardId', 'pvStandardCert', 'pvStandardU', 'pvStandardK', 'pvReference'].forEach(function (id) {

        const el = $('#' + id); if (el && el.closest('label')) el.closest('label').hidden = true;

      });

      if (source.sections) $('#previewBody').insertAdjacentHTML('beforeend', '<p>' + source.sections.length + ' tabela(s) reunida(s) de todas as páginas. Confira as fases e os valores antes de salvar.</p>');
      if (session && session.task.importFormat) $('#previewBody').insertAdjacentHTML('beforeend', window.TAManualUI.nativeSummaryHTML(session));

    }

    renderPreviewPoints();

    updatePreviewDerived();

  }



  function currentMapping() {

    const read = function (id) {

      const el = $('#' + id);

      return el ? Number(el.value) : -1;

    };

    return {

      ref: read('pvMapRef'), measured: read('pvMapMeasured'), direction: read('pvMapDirection'),

      expected: read('pvMapExpected'), time: read('pvMapTime'), stability: read('pvMapStability')

    };

  }



  function regeneratePreviewPoints(render) {

    if (!pendingImport || !pendingImport.parsed) return;

    const mapping = currentMapping();

    pendingImport.mapping = mapping;

    const direction = $('#pvDefaultDirection') ? $('#pvDefaultDirection').value : 'up';

    if (mapping.ref < 0 || mapping.measured < 0 || mapping.ref === mapping.measured) {

      pendingImport.points = [];

    } else {

      pendingImport.points = C.rowsToPoints(pendingImport.parsed, mapping, direction);

    }

    if (render !== false) {

      renderPreviewPoints();

      updatePreviewDerived();

    }

  }



  function pointValue(value) {

    const n = C.toNumber(value);

    return Number.isFinite(n) ? String(n).replace('.', ',') : String(value == null ? '' : value);

  }



  function renderPreviewPoints() {

    const body = $('#pvPointsBody');

    if (!body) return;

    const points = (pendingImport && pendingImport.points) || [];

    if (!points.length) {

      body.innerHTML = '<tr><td colspan="' + (pendingImport && pendingImport.session && pendingImport.session.task.importFormat ? 11 : 9) + '" class="center muted">Nenhum ponto válido. Confira o mapeamento das colunas.</td></tr>';

      return;

    }

    body.innerHTML = points.map(function (point, index) {

      return '<tr data-point-index="' + index + '">' +

        '<td class="center idx">' + (index + 1) + '</td>' +

        '<td><input data-point-field="ref" type="text" inputmode="decimal" value="' + esc(pointValue(point.ref)) + '"></td>' +

        '<td><input data-point-field="measured" type="text" inputmode="decimal" value="' + esc(pointValue(point.measured)) + '"></td>' +

        '<td><select data-point-field="direction"><option value="up"' + (point.direction !== 'down' ? ' selected' : '') + '>Subida</option><option value="down"' + (point.direction === 'down' ? ' selected' : '') + '>Descida</option></select></td>' +





        '<td><input data-point-field="note" type="text" value="' + esc(point.note || '') + '"></td>' +

        (window.TAManualUI ? window.TAManualUI.pointFields(point, index, !!(pendingImport.session && pendingImport.session.task.importFormat)) : '') +

        '<td class="center"><button class="icon-btn pv-remove" type="button" data-point-remove="' + index + '" title="Remover ponto" aria-label="Remover ponto">×</button></td></tr>';

    }).join('');

  }



  function collectPreviewDefaults() {

    const read = function (id) {

      const paths = { pvStandardId: 'standard.id', pvStandardCert: 'standard.certificate', pvStandardU: 'standard.uncertainty', pvStandardK: 'standard.k', pvReference: 'standard.reference' };

      const advanced = paths[id] ? document.querySelector('[data-manual-config="preview"] [data-m-field="' + paths[id] + '"]') : null;

      const el = advanced || $('#' + id); return el ? String(el.value).trim() : '';

    };

    return {

      tag: read('pvTag'), description: read('pvDescription'), sector: read('pvSector'),

      serial: read('pvSerial'), model: read('pvModel'), manufacturer: read('pvManufacturer'),

      type: read('pvType') || 'transmissor', unit: read('pvUnit') || '°C',

      rangeMin: C.toNumber(read('pvRangeMin')), rangeMax: C.toNumber(read('pvRangeMax')),

      date: read('pvDate'), technician: read('pvTechnician'), procedure: read('pvProcedure'),

      certificate: read('pvCertificate'), equipment: read('pvEquipment') || 'Presys TA-25N',

      equipmentSerial: read('pvEquipmentSerial'), standardId: read('pvStandardId'),

      standardCert: read('pvStandardCert'), standardU: C.toNumber(read('pvStandardU')),

      standardK: C.toNumber(read('pvStandardK')), ambientTemp: C.toNumber(read('pvAmbientTemp')),

      humidity: C.toNumber(read('pvHumidity')), toleranceMode: read('pvToleranceMode') || 'percent_fs',

      toleranceValue: C.toNumber(read('pvToleranceValue')), rule: read('pvRule') || 'simple',

      notes: read('pvNotes'), reference: read('pvReference') || 'external'

    };

  }



  function numOrEmpty(value) {

    const n = C.toNumber(value);

    return Number.isFinite(n) ? n : '';

  }



  function sessionFromPreview() {

    const d = collectPreviewDefaults();

    const s = C.defaultSession();

    s.id = C.uid('ENS');

    s.lab = { name: archive.lab.name || 'Laboratório de Metrologia', logo: archive.lab.logo || null, footer: archive.lab.footer || '' };

    s.instrument = {

      tag: d.tag, description: d.description, serial: d.serial, model: d.model,

      manufacturer: d.manufacturer, type: d.type, rangeMin: d.rangeMin, rangeMax: d.rangeMax,

      unit: d.unit, location: d.sector, sector: d.sector

    };

    s.origin = {

      equipment: d.equipment, model: d.equipment.indexOf('TA-') >= 0 ? 'TA-25N' : '',

      serial: d.equipmentSerial, firmware: '', report: d.certificate

    };

    s.standard = {
      ...((pendingImport && pendingImport.session && pendingImport.session.standard) || {}),

      id: d.standardId, certificate: d.standardCert,

      uncertainty: d.standardU,

      k: d.standardK, reference: d.reference

    };

    s.environment = {

      date: d.date, technician: d.technician, certificate: d.certificate, procedure: d.procedure,

      ambientTemp: Number.isFinite(d.ambientTemp) ? d.ambientTemp : (pendingImport && pendingImport.session && pendingImport.session.task.importFormat ? '' : 23),

      humidity: Number.isFinite(d.humidity) ? d.humidity : (pendingImport && pendingImport.session && pendingImport.session.task.importFormat ? '' : 50), notes: d.notes

    };

    s.tolerance = { mode: d.toleranceMode, value: Number.isFinite(d.toleranceValue) ? d.toleranceValue : 0.5 };

    s.decision = { rule: d.rule };

    const bathModel = String(d.equipment || '').match(/TA-(?:25|35|50)N/i);

    s.setup.calibrator = bathModel ? bathModel[0].toUpperCase() : 'other';

    if (pendingImport && pendingImport.session && pendingImport.session.uncertainty) {

      s.uncertainty = C.clone(pendingImport.session.uncertainty);

    }

    s.points = ((pendingImport && pendingImport.points) || []).map(function (point) {

      return {

        ...point, id: point.id || C.uid('p'), ref: numOrEmpty(point.ref), measured: numOrEmpty(point.measured),

        expected: numOrEmpty(point.expected), direction: point.direction || 'up',

        time: point.time || '', stability: numOrEmpty(point.stability), note: point.note || ''

      };

    });

    if (pendingImport && pendingImport.session) {

      ['task', 'measurement', 'setup', 'input', 'audit'].forEach(function (key) {

        if (pendingImport.session[key]) s[key] = C.clone(pendingImport.session[key]);

      });

    }

    if (pendingImport && pendingImport.session && pendingImport.session.task.importFormat && d.equipment === pendingImport.session.origin.equipment) s.origin.model = pendingImport.session.origin.model;
    s.meta = { demo: false, source: pendingImport ? pendingImport.fileName : '', importedAt: C.nowISO(), file: null };

    if (pendingImport && !pendingImport.session) Object.assign(s.task, (pendingImport.metadata || {}).task || {});
    if (window.TAManualUI) return window.TAManualUI.collect(document.querySelector('[data-manual-config="preview"]'), s);

    return s;

  }



  function updatePreviewDerived() {

    const unitEl = $('#pvToleranceUnit');

    const modeEl = $('#pvToleranceMode');

    if (unitEl && modeEl) unitEl.value = modeEl.value === 'absolute' ? (($('#pvUnit') && $('#pvUnit').value) || '°C') : '%';

    if (!pendingImport) return;

    let session, m;

    try { session = sessionFromPreview(); m = C.evaluate(session); }

    catch (error) { toast('Dados inválidos', error.message, 'error'); return; }

    const unit = session.instrument.unit || '°C';

    const criterion = $('#pvCriterion');

    if (criterion) {

      criterion.innerHTML =

        '<div class="criterion-line"><span>Faixa calibrada</span><strong>' + esc(fmt(session.instrument.rangeMin, 1, unit)) + ' a ' + esc(fmt(session.instrument.rangeMax, 1, unit)) + '</strong></div>' +

        '<div class="criterion-line"><span>Tolerância calculada</span><strong>±' + esc(fmt(m.summary.maxTolerance, 3, unit)) + ' · ' + esc(C.TOLERANCE_LABELS[session.tolerance.mode]) + '</strong></div>' +

        '<div class="criterion-line"><span>Regra de decisão</span><strong>' + esc(C.RULE_LABELS[session.decision.rule]) + '</strong></div>';

    }

    const validation = $('#pvValidation');

    if (validation) {

      const info = statusInfo(m.summary.conformity);

      validation.innerHTML =

        '<div class="validation-line"><span>Pontos recebidos</span><strong>' + pendingImport.points.length + '</strong></div>' +
        '<div class="validation-line"><span>Pontos na fase analisada</span><strong>' + m.summary.n + '</strong></div>' +

        '<div class="validation-line"><span>Fora da tolerância</span><strong class="' + (m.summary.failCount ? 'text-fail' : 'text-pass') + '">' + m.summary.failCount + '</strong></div>' +

        '<div class="validation-line"><span>Maior desvio</span><strong>' + esc(fmtSigned(m.summary.maxError, 3, unit)) + '</strong></div>' +

        '<div class="validation-line"><span>Prévia do resultado</span><strong class="' + info.cls + '">' + esc(info.label) + '</strong></div>' + '<ul>' + (m.warnings || []).map(message => '<li>' + esc(message) + '</li>').join('') + '</ul>';

    }

  }



  const queuePreviewDerived = debounce(updatePreviewDerived, 180);



  function onPreviewInput(event) {

    if (event.target.closest('[data-manual-config]')) { queuePreviewDerived(); return; }

    const pointField = event.target.getAttribute('data-point-field');

    if (pointField) {

      const row = event.target.closest('[data-point-index]');

      if (!row) return;

      const index = Number(row.getAttribute('data-point-index'));

      if (pendingImport && pendingImport.points[index]) pendingImport.points[index][pointField] = event.target.value;

      queuePreviewDerived();

      return;

    }

    if (event.target.id === 'pvToleranceValue' || event.target.id === 'pvRangeMin' || event.target.id === 'pvRangeMax') {

      queuePreviewDerived();

    }

  }



  function onPreviewChange(event) {

    if (event.target.closest('[data-manual-config]')) { updatePreviewDerived(); return; }

    const id = event.target.id;

    if (id === 'pvToleranceMode' || id === 'pvUnit') {

      updatePreviewDerived();

      return;

    }

    if (id === 'pvMapRef' || id === 'pvMapMeasured' || id === 'pvMapDirection' || id === 'pvMapExpected' || id === 'pvMapTime' || id === 'pvMapStability' || id === 'pvDefaultDirection') {

      regeneratePreviewPoints(true);

      return;

    }

    if (event.target.getAttribute('data-point-field') === 'direction') queuePreviewDerived();

  }



  function onPreviewClick(event) {

    const remove = event.target.closest('[data-point-remove]');

    if (remove) {

      const index = Number(remove.getAttribute('data-point-remove'));

      if (pendingImport && pendingImport.points) pendingImport.points.splice(index, 1);

      renderPreviewPoints();

      updatePreviewDerived();

      return;

    }

    if (event.target.id === 'pvAddPoint') {

      if (!pendingImport) return;

      pendingImport.points = pendingImport.points || [];

      pendingImport.points.push({ id: C.uid('p'), ref: '', measured: '', expected: '', direction: 'up', time: '', stability: '', note: '' });

      renderPreviewPoints();

      updatePreviewDerived();

      const rows = $$('#pvPointsBody tr');

      const last = rows[rows.length - 1];

      if (last) {

        const input = last.querySelector('input');

        if (input) input.focus();

      }

    }

  }



  async function saveImport() {

    if (!pendingImport) return;

    const d = collectPreviewDefaults();

    if (!d.tag) { toast('TAG obrigatória', 'Informe a TAG do instrumento antes de salvar.', 'warn', 6000); const el = $('#pvTag'); if (el) el.focus(); return; }

    if (!d.date) { toast('Data obrigatória', 'Informe a data da calibração antes de salvar.', 'warn', 6000); const el = $('#pvDate'); if (el) { el.focus(); if (el.reportValidity) el.reportValidity(); } return; }
    if (!validCalibrationDate(d.date)) { toast('Data inválida', 'Informe uma data de calibração válida.', 'warn', 6000); const el = $('#pvDate'); if (el) el.focus(); return; }

    if (!Number.isFinite(d.rangeMin) || !Number.isFinite(d.rangeMax) || !(d.rangeMax > d.rangeMin)) { toast('Faixa inválida', 'A faixa máxima deve ser maior que a mínima.', 'warn', 6000); return; }

    if (!Number.isFinite(d.toleranceValue) || d.toleranceValue < 0) { toast('Tolerância inválida', 'Informe uma tolerância finita maior ou igual a zero.', 'warn', 6000); return; }

    const nativeSource = pendingImport.session && pendingImport.session.task.importFormat;
    const unknownAmbient = id => nativeSource && $('#' + id) && $('#' + id).value.trim() === '';
    if ((!Number.isFinite(d.ambientTemp) && !unknownAmbient('pvAmbientTemp')) || (!Number.isFinite(d.humidity) && !unknownAmbient('pvHumidity')) || d.humidity < 0 || d.humidity > 100) {

      toast('Ambiente inválido', 'Informe temperatura válida e umidade entre 0 e 100%.', 'error'); return;

    }

    if ((pendingImport.points || []).some(function (point) {

      return ['expected', 'stability'].some(function (key) {

        const value = point[key];

        if (value == null || String(value).trim() === '') return false;

        const number = C.toNumber(value);

        return !Number.isFinite(number) || (key === 'stability' && number < 0);

      });

    })) { toast('Pontos inválidos', 'Revise os valores opcionais de esperado e estabilidade.', 'error'); return; }

    if (!Number.isFinite(d.standardU) || d.standardU < 0 || !Number.isFinite(d.standardK) || d.standardK <= 0) {

      toast('Incerteza inválida', 'Informe U maior ou igual a zero e k maior que zero.', 'error'); return;

    }

    let session, m;

    try { session = sessionFromPreview(); m = C.evaluate(session); }

    catch (error) { toast('Dados inválidos', error.message, 'error'); return; }

    if (m.points.some(function (point) { return !point.valid; })) {

      toast('Pontos inválidos', 'Corrija todas as referências e leituras antes de salvar.', 'error'); return;

    }

    if (session.points.some(function (point) { return !Number.isFinite(C.toNumber(point.ref)) || !Number.isFinite(C.toNumber(point.measured)); })) { toast('Pontos inválidos', 'Confira as referências e leituras de todas as fases.', 'error'); return; }

    if (!m.summary.n) {

      toast('Nenhum ponto válido', 'Revise o mapeamento e os valores de referência e encontrado.', 'error', 7000);

      return;

    }

    const button = $('#btnSaveImport');

    const original = button ? button.innerHTML : '';

    if (button) { button.disabled = true; button.textContent = 'Salvando…'; }

    let originalStored = false;

    try {

      session.id = uniqueRecordId(session.id);

      if (pendingImport.file) {

        const fileId = C.uid('file');

        session.meta.file = {

          id: fileId, name: pendingImport.file.name, size: pendingImport.file.size,

          type: pendingImport.file.type || 'application/octet-stream',

          page: pendingImport.page || null, stored: false

        };

        try {

          await putOriginalFile(fileId, pendingImport.file);

          session.meta.file.stored = true;

          originalStored = true;

        } catch (error) {

          console.warn('Arquivo original não armazenado:', error);

          throw new Error('Não foi possível guardar o arquivo original. A aferição não foi salva.');

        }

      }

      archive.records.push(session);

      if (!saveArchive()) {

        archive.records = archive.records.filter(function (record) { return record !== session; });

        if (originalStored) await deleteOriginalFile(session.meta.file.id);

        throw new Error('Não foi possível salvar a aferição. Os dados da importação foram preservados para nova tentativa.');

      }

      activeRecordId = session.id;

      selectedHistoryTag = recordTag(session);

      historyHighlightId = session.id;

      clearImport(true);

      const tag = $('#importTag');

      const date = $('#importDate');

      if (tag) tag.value = '';

      if (date) date.value = ''; 

      setImportHint('A TAG e a data são preenchidas automaticamente quando o relatório as contém. Confira antes de processar.');

      renderAll();

      showView('historico');

      toast('Aferição salva', 'A TAG ' + recordDisplay(session) + ' foi adicionada ao histórico.', 'ok', 6000);

      window.setTimeout(function () { historyHighlightId = ''; }, 3000);

    } catch (error) {

      console.error(error);

      toast('Falha ao salvar', error.message || 'Tente novamente.', 'error', 7000);

    } finally {

      if (button) { button.disabled = false; button.innerHTML = original; }

    }

  }



  /* ------------------------------------------------------------------ */

  /* Ponte local — pasta entrada/                                        */

  /* ------------------------------------------------------------------ */



  async function checkBridge() {

    const status = $('#bridgeStatus');

    const select = $('#bridgeSelect');

    const button = $('#btnBridgeImport');

    try {

      const controller = new AbortController();

      const timer = window.setTimeout(function () { controller.abort(); }, 3500);

      const response = await fetch('api/arquivos', { cache: 'no-store', signal: controller.signal });

      window.clearTimeout(timer);

      if (!response.ok) throw new Error('HTTP ' + response.status);

      const data = await response.json();

      bridgeFiles = Array.isArray(data) ? data : (data.arquivos || []);

      if (status) { status.textContent = 'online'; status.className = 'bridge-status ok'; }

      if (select) {

        select.innerHTML = '';

        if (!bridgeFiles.length) {

          select.innerHTML = '<option value="">Nenhum arquivo em entrada/</option>';

        } else {

          bridgeFiles.forEach(function (file, index) {

            const option = document.createElement('option');

            option.value = String(index);

            option.textContent = (file.nome || file.name || 'arquivo') + ' · ' + formatBytes(file.tamanho || file.size || 0);

            select.appendChild(option);

          });

        }

      }

      if (button) button.disabled = !bridgeFiles.length;

      const hint = $('#bridgeHint');

      if (hint) hint.innerHTML = bridgeFiles.length

        ? 'Arquivos encontrados em <code>entrada/</code>. O arquivo é lido no navegador e não sai da máquina.'

        : 'A pasta <code>entrada/</code> está vazia. Copie ali o PDF ou CSV emitido pelo TA-25N e clique em Atualizar.';

    } catch (error) {

      bridgeFiles = [];

      if (status) { status.textContent = 'offline'; status.className = 'bridge-status off'; }

      if (select) select.innerHTML = '<option value="">Abra pelo iniciar.bat para ativar</option>';

      if (button) button.disabled = true;

      const hint = $('#bridgeHint');

      if (hint) hint.innerHTML = 'Para ler a pasta <code>entrada/</code>, execute <code>iniciar.bat</code> (servidor local em 127.0.0.1).';

    }

  }



  async function importBridgeFile() {

    const select = $('#bridgeSelect');

    if (!select) return;

    const info = bridgeFiles[Number(select.value)];

    if (!info) return;

    const name = info.nome || info.name;

    try {

      const response = await fetch('entrada/' + encodeURIComponent(name), { cache: 'no-store' });

      if (!response.ok) throw new Error('HTTP ' + response.status);

      const blob = await response.blob();

      const file = new File([blob], name, { type: blob.type || 'application/octet-stream' });

      selectFile(file);

      await processSelectedFile();

    } catch (error) {

      toast('Falha ao abrir arquivo', error.message, 'error', 7000);

    }

  }



  /* ------------------------------------------------------------------ */

  /* Análise de desvios                                                  */

  /* ------------------------------------------------------------------ */



  function bindAnalysis() {

    const mode = $('#analysisToleranceMode');

    const value = $('#analysisToleranceValue');

    if (mode) mode.addEventListener('change', onToleranceChange);

    if (value) {

      value.addEventListener('input', function () {

        window.clearTimeout(toleranceTimer);

        toleranceTimer = window.setTimeout(onToleranceChange, 380);

      });

      value.addEventListener('change', onToleranceChange);

    }

  }



  function onToleranceChange() {

    const record = activeRecord();

    if (!record) return;

    const mode = $('#analysisToleranceMode');

    const value = $('#analysisToleranceValue');

    const numeric = C.toNumber(value ? value.value : '');

    if (!mode || !Number.isFinite(numeric) || numeric < 0) return;

    if (mode.value === 'percent_full_scale' && !(C.toNumber(record.tolerance.fullScale) > 0)) {

      toast('Informe o fundo de escala', 'Defina a base de fundo de escala na configuração metrológica durante a importação do relatório.', 'warn');

      mode.value = record.tolerance.mode; return;

    }

    const next = C.clone(record); next.tolerance.mode = mode.value; next.tolerance.value = numeric;

    try { window.TALab.update(next, 'Alteração da tolerância'); }

    catch (error) { toast('Falha ao salvar', error.message, 'error'); renderAll(); }



  }



  function statCard(label, value, sub, tone) {

    return '<div class="stat ' + (tone || '') + '"><div class="k">' + esc(label) + '</div>' +

      '<div class="v">' + value + '</div><div class="s">' + esc(sub) + '</div></div>';

  }



  function fact(label, value) {

    return '<div class="strip-fact"><span class="k">' + esc(label) + '</span><span class="v">' + esc(value || '—') + '</span></div>';

  }



  function renderAnalysis() {

    const record = activeRecord();

    const mode = $('#analysisToleranceMode');

    const value = $('#analysisToleranceValue');

    const unitLabel = $('#analysisToleranceUnit');

    const details = $('#analysisDetails');

    const recordField = $('#analysisRecordField');

    if (details) details.classList.toggle('hidden', !record);

    if (recordField) recordField.classList.toggle('hidden', !record);

    if (!record) {

      if (mode) mode.disabled = true;

      if (value) { value.disabled = true; value.value = ''; }

      if (unitLabel) unitLabel.textContent = '%';

      const strip = $('#analysisSessionStrip');

      if (strip) strip.innerHTML = emptyState('Nenhuma aferição cadastrada', 'Importe um relatório do TA-25N para analisar os desvios.', '<button class="btn btn-primary" type="button" data-go="importar">Importar relatório</button>');

      ['#analysisStats', '#analysisTable', '#analysisTableFoot', '#analysisCriterion', '#analysisDecision', '#analysisNarrative', '#advancedAnalysis'].forEach(function (selector) {

        const el = $(selector);

        if (el) el.innerHTML = '';

      });

      return;

    }

    if (mode) { mode.disabled = false; mode.value = record.tolerance.mode; }

    if (value) { value.disabled = false; value.value = record.tolerance.value; }

    if (unitLabel) unitLabel.textContent = record.tolerance.mode === 'absolute' ? (record.instrument.unit || '°C') : '%';

    renderAnalysisResults();

  }



  function renderAnalysisResults() {

    const record = activeRecord();

    if (!record) return;

    const m = metricsFor(record);

    const unit = record.instrument.unit || '°C';

    const info = statusInfo(m.summary.conformity);



    const strip = $('#analysisSessionStrip');

    if (strip) {

      strip.innerHTML =

        '<div class="strip-id"><span class="strip-eyebrow">Aferição selecionada</span>' +

        '<div class="strip-tag">' + esc(recordDisplay(record)) + '</div>' +

        '<div class="strip-meta">' + esc(record.instrument.description || 'Instrumento') + (record.instrument.sector ? ' · ' + esc(record.instrument.sector) : '') + '</div></div>' +

        '<div class="strip-divider"></div>' +

        '<div class="strip-facts">' +

        fact('Data', C.formatDate(recordDate(record))) +

        fact('Série', record.instrument.serial || '—') +

        fact('Origem', record.origin.equipment || '—') +

        fact('Pontos', m.summary.n + ' válidos') +

        '</div>' +

        '<div class="strip-status"><span class="label">Resultado</span>' + statusPill(m.summary.conformity) + '</div>';

    }



    const stats = $('#analysisStats');

    if (stats) {

      stats.innerHTML =

        statCard('Pontos válidos', String(m.summary.n), m.summary.passCount + ' conforme(s) · ' + m.summary.failCount + ' fora', '') +

        statCard('Maior desvio', esc(fmtSigned(m.summary.maxError, 3, unit)), m.summary.maxErrorRef == null ? '—' : 'em ' + fmt(m.summary.maxErrorRef, 1, unit), Math.abs(m.summary.maxError || 0) > m.summary.maxTolerance ? 'danger' : 'good') +

        statCard('Desvio médio', esc(fmtSigned(m.summary.meanError, 3, unit)), 'média aritmética dos desvios', '') +

        statCard('Desvio absoluto médio', esc(fmt(m.summary.meanAbsError, 3, unit)), 'média dos desvios absolutos', '');

    }



    const badge = $('#analysisUnitBadge');

    if (badge) badge.textContent = unit;

    const subtitle = $('#analysisTableSubtitle');

    if (subtitle) subtitle.textContent = 'Desvio = encontrado convertido − esperado convertido · ' + C.TOLERANCE_LABELS[record.tolerance.mode];



    renderAnalysisTable(record, m, unit);

    renderCriterion(record, m, unit);

    renderDecision(record, m, unit, info);

    renderNarrative(record, m, unit, info);

    renderAdvanced(record, m, unit);

  }



  function renderAnalysisTable(record, m, unit) {

    const host = $('#analysisTable');

    const foot = $('#analysisTableFoot');

    if (!host) return;

    if (!m.points.length) {

      host.innerHTML = emptyState('Sem pontos', 'Adicione pontos ao ensaio ou importe uma tabela válida.');

      if (foot) foot.innerHTML = '';

      return;

    }

    host.innerHTML = '<div class="table-wrap"><table class="data-table analysis-table"><thead><tr>' +

      '<th class="center">#</th><th class="center">Sentido</th><th class="num">Referência (' + esc(unit) + ')</th>' +

      '<th class="num">Encontrado (' + esc(unit) + ')</th><th class="num">Desvio (' + esc(unit) + ')</th>' +

      '<th class="num">Tolerância (' + esc(unit) + ')</th><th class="num">|E|/T</th><th class="center">Situação</th>' +

      '</tr></thead><tbody>' + m.points.map(function (point, index) {

        const cls = point.status === 'fail' ? 'row-fail' : point.status === 'warn' ? 'row-warn' : '';

        return '<tr class="' + cls + '">' +

          '<td class="center idx">' + (index + 1) + '</td>' +

          '<td class="center">' + esc(C.DIRECTION_LABELS[point.direction] || '—') + '</td>' +

          '<td class="num">' + esc(Number.isFinite(point.ref) ? fmt(point.ref, 3) : '—') + '</td>' +

          '<td class="num">' + esc(Number.isFinite(point.measured) ? fmt(point.measured, 3) : '—') + '</td>' +

          '<td class="num strong">' + esc(point.error == null ? '—' : fmtSigned(point.error, 3)) + '</td>' +

          '<td class="num">' + esc(fmt(point.tolerance, 3)) + '</td>' +

          '<td class="num">' + esc(point.ratio == null ? '—' : C.fmt(point.ratio * 100, 1) + '%') + '</td>' +

          '<td class="center">' + pointBadge(point.status) + '</td></tr>';

      }).join('') + '</tbody></table></div>';

    if (foot) {

      foot.innerHTML = '<span>Desvio = encontrado convertido − esperado convertido · Tolerância = ' + esc(C.TOLERANCE_LABELS[record.tolerance.mode]) + '</span>' +

        '<span class="legend-inline"><i class="legend-dot pass"></i>Conforme <i class="legend-dot warn"></i>Atenção <i class="legend-dot fail"></i>Não conforme</span>';

    }

  }



  function renderCriterion(record, m, unit) {

    const host = $('#analysisCriterion');

    if (!host) return;

    const span = C.spanOf(record);

    const threshold = m.summary.maxTolerance >= m.budget.U ? m.summary.maxTolerance - m.budget.U : null;

    host.innerHTML =

      '<div class="criterion-line"><span>Faixa calibrada</span><strong>' + esc(fmt(record.instrument.rangeMin, 1, unit)) + ' a ' + esc(fmt(record.instrument.rangeMax, 1, unit)) + ' <small>(span ' + esc(fmt(span, 1, unit)) + ')</small></strong></div>' +

      '<div class="criterion-line"><span>Tolerância máxima</span><strong>±' + esc(fmt(m.summary.maxTolerance, 3, unit)) + '</strong></div>' +

      '<div class="criterion-line"><span>Regra de decisão</span><strong>' + esc(C.RULE_LABELS[record.decision.rule]) + '</strong></div>' +

      '<div class="criterion-line"><span>Incerteza expandida</span><strong>±' + esc(fmt(m.budget.U, 3, unit)) + ' <small>(k = ' + m.budget.k + ')</small></strong></div>' +

      (record.decision.rule === 'guard_band' ? '<div class="criterion-line"><span>Limite efetivo</span><strong>±' + esc(fmt(threshold, 3, unit)) + '</strong></div>' : '');

  }



  function renderDecision(record, m, unit, info) {

    const host = $('#analysisDecision');

    if (!host) return;

    const cls = m.summary.conformity === 'nao_conforme' ? 'fail' : m.summary.conformity === 'conforme_atencao' ? 'warn' : '';

    let text;

    if (m.summary.conformity === 'nao_conforme') {

      text = m.summary.failCount + ' ponto(s) excederam as respectivas tolerâncias.';

    } else if (m.summary.conformity === 'conforme_atencao') {

      text = 'Nenhum ponto excedeu a tolerância, mas ' + m.summary.warnCount + ' ponto(s) ficaram fora da faixa de guarda.';

    } else if (m.summary.conformity === 'inconclusivo') {

      text = 'Há pontos sem decisão válida. Revise os dados, a tolerância e a incerteza.';

    } else {

      text = 'Todos os ' + m.summary.n + ' ponto(s) válidos atenderam às respectivas tolerâncias e à regra de decisão.';

    }

    host.innerHTML = '<div class="conformity-callout ' + cls + '"><strong>Resultado: ' + esc(info.label) + '</strong>' + esc(text) + '</div>';

  }



  function renderNarrative(record, m, unit, info) {

    const host = $('#analysisNarrative');

    if (!host) return;

    const failPoints = m.points.filter(function (point) { return point.status === 'fail'; });

    const parts = [];

    parts.push('<p>A aferição <strong>' + esc(recordDisplay(record)) + '</strong>, realizada em ' + esc(C.formatDate(recordDate(record))) +

      ', avaliou <strong>' + m.summary.n + '</strong> ponto(s) na faixa de ' + esc(fmt(record.instrument.rangeMin, 1)) + ' a ' +

      esc(fmt(record.instrument.rangeMax, 1, unit)) + '.</p>');

    if (m.summary.maxError != null) {

      parts.push('<p>O maior desvio observado foi <strong>' + esc(fmtSigned(m.summary.maxError, 3, unit)) + '</strong> em ' +

        esc(fmt(m.summary.maxErrorRef, 1, unit)) + ', correspondendo a <strong>' + esc(C.fmt((m.summary.maxRatio || 0) * 100, 1)) +

        '%</strong> da tolerância aplicada.</p>');

    }

    parts.push('<p>O desvio médio foi ' + esc(fmtSigned(m.summary.meanError, 3, unit)) + ' e o desvio absoluto médio, ' +

      esc(fmt(m.summary.meanAbsError, 3, unit)) + '. ' + (failPoints.length

        ? failPoints.length + ' ponto(s) ficaram fora do limite: ' + failPoints.map(function (point) { return esc(fmt(point.ref, 1, unit)); }).join(', ') + '.'

        : 'Nenhum ponto ficou fora do limite de tolerância.') + '</p>');

    if (m.regression) {

      parts.push('<p>A regressão linear indica inclinação de <strong>' + esc(C.fmt(m.regression.slope, 5)) + '</strong> ' + esc(unit) +

        '/' + esc(unit) + ' (R² = ' + esc(C.fmt(m.regression.r2, 4)) + '). ' +

        (m.hysteresis.max != null ? 'A histerese máxima foi ' + esc(fmt(m.hysteresis.max, 3, unit)) + ' em ' + esc(fmt(m.hysteresis.ref, 1, unit)) + '.' : 'Não há pares subida/descida para estimar histerese.') + '</p>');

    }

    parts.push('<div class="highlight ' + (m.summary.conformity === 'nao_conforme' ? 'fail' : m.summary.conformity === 'conforme_atencao' ? 'warn' : '') + '">' +

      '<strong>' + esc(info.label) + '.</strong> ' +

      (m.summary.conformity === 'nao_conforme'

        ? 'Recomenda-se ajuste, substituição ou nova verificação do instrumento.'

        : m.summary.conformity === 'conforme_atencao'

          ? 'O instrumento atende ao limite, mas opera próximo da faixa de guarda.'

          : m.summary.conformity === 'inconclusivo'

            ? 'Há pontos sem decisão válida. Revise os dados, a tolerância e a incerteza.'

            : 'O instrumento atende ao critério de aceitação definido para o ensaio.') + '</div>');

    host.innerHTML = parts.join('');

  }



  function renderAdvanced(record, m, unit) {

    const host = $('#advancedAnalysis');

    if (!host) return;

    if (!m.points.length) {

      host.innerHTML = emptyState('Sem pontos para analisar', 'A análise avançada depende de pontos válidos.');

      return;

    }

    const regression = m.regression;

    const budgetRows = m.budget.items.map(function (item) {

      const width = Math.max(0, Math.min(100, Number(item.contribution) || 0));

      return '<tr><td><strong>' + esc(item.source) + '</strong><br><small class="muted">' + esc(item.detail) + '</small></td>' +

        '<td class="center">' + esc(item.type) + '</td>' +

        '<td class="num">' + esc(fmt(item.u, 3, unit)) + '</td>' +

        '<td><div class="contrib-bar"><div class="contrib-track"><div class="contrib-fill" style="width:' + width + '%"></div></div>' +

        '<span class="contrib-value">' + esc(C.fmt(item.contribution, 1)) + '%</span></div></td></tr>';

    }).join('');

    host.innerHTML =

      '<div class="advanced-grid">' +

      '<div class="advanced-block"><h3>Tendência e dispersão</h3><div class="metric-list">' +

      '<div class="metric-row"><span class="k">Inclinação da regressão</span><span class="v mono">' + (regression ? esc(C.fmt(regression.slope, 5)) + ' ' + esc(unit) + '/' + esc(unit) : '—') + '</span></div>' +

      '<div class="metric-row"><span class="k">Coeficiente de determinação (R²)</span><span class="v">' + (regression ? esc(C.fmt(regression.r2, 5)) : '—') + '</span></div>' +

      '<div class="metric-row"><span class="k">Desvio-padrão residual</span><span class="v">' + (regression && regression.residualStd != null ? esc(fmt(regression.residualStd, 3, unit)) : '—') + '</span></div>' +

      '<div class="metric-row"><span class="k">Histerese máxima</span><span class="v">' + (m.hysteresis.max == null ? '—' : esc(fmt(m.hysteresis.max, 3, unit)) + ' em ' + esc(fmt(m.hysteresis.ref, 1, unit))) + '</span></div>' +

      '<div class="metric-row"><span class="k">Repetitividade (s)</span><span class="v">' + (m.repeatability.s == null ? '—' : esc(fmt(m.repeatability.s, 3, unit)) + ' · ' + m.repeatability.groups + ' grupo(s)') + '</span></div>' +

      '<div class="metric-row"><span class="k">RMSE</span><span class="v">' + esc(fmt(m.summary.rmse, 3, unit)) + '</span></div>' +

      '</div><div class="formula-box">' +

      '<div><span class="formula-label">Desvio</span><code>E = L − R</code></div>' +

      '<div><span class="formula-label">Tolerância</span><code>|E| ≤ T</code></div>' +

      '<div><span class="formula-label">Incerteza</span><code>U = k · u<sub>c</sub></code></div>' +

      '<div><span class="formula-label">Conformidade</span><code>|E| ≤ T − U</code></div>' +

      '</div></div>' +

      '<div class="advanced-block"><h3>Orçamento de incerteza</h3>' +

      '<div class="table-wrap"><table class="data-table budget-table"><thead><tr><th>Componente</th><th class="center">Tipo</th><th class="num">uᵢ (' + esc(unit) + ')</th><th>Contribuição</th></tr></thead>' +

      '<tbody>' + budgetRows + '</tbody><tfoot>' +

      '<tr><td colspan="2"><strong>Incerteza combinada u<sub>c</sub></strong></td><td class="num"><strong>' + esc(fmt(m.budget.uc, 3)) + '</strong></td><td></td></tr>' +

      '<tr><td colspan="2"><strong>Incerteza expandida U (k = ' + m.budget.k + ')</strong></td><td class="num"><strong>' + esc(fmt(m.budget.U, 3)) + '</strong></td><td></td></tr>' +

      '</tfoot></table></div><p class="small-note">Estimativa conforme o orçamento de incerteza do ensaio. A repetitividade é calculada automaticamente quando há leituras repetidas.</p></div>' +

      '</div>';

  }



  /* ------------------------------------------------------------------ */

  /* Gráficos                                                            */

  /* ------------------------------------------------------------------ */



  function bindCharts() {

    const select = $('#historyTagSelect');

    if (select) select.addEventListener('change', function () {

      selectedHistoryTag = select.value;

      renderChartsResults();

    });

  }



  function renderCharts() {

    const record = activeRecord();

    const select = $('#historyTagSelect');

    if (select) {

      const tags = uniqueTags(archive.records);

      select.innerHTML = tags.length ? tags.map(function (tag) {

        return '<option value="' + esc(tag) + '">' + esc(tag) + '</option>';

      }).join('') : '<option value="">Sem instrumentos</option>';

      if (selectedHistoryTag && tags.indexOf(selectedHistoryTag) >= 0) select.value = selectedHistoryTag;

      else if (record && recordTag(record)) { selectedHistoryTag = recordTag(record); select.value = selectedHistoryTag; }

      else if (tags.length) { selectedHistoryTag = tags[0]; select.value = selectedHistoryTag; }

      select.disabled = !tags.length;

    }

    renderChartsResults();

  }



  function historyForTag(tag) {

    if (!tag) return [];

    return sortedRecords().filter(function (record) { return recordTag(record) === tag; })

      .map(function (record) { return { record: record, metrics: metricsFor(record) }; });

  }



  function renderChartsResults() {

    const record = activeRecord();

    const unit = record ? record.instrument.unit || '°C' : '°C';

    const badge = $('#chartDeviationBadge');

    if (badge) badge.textContent = record ? recordDisplay(record) + ' · ' + C.formatDate(recordDate(record)) : '—';

    if (record) Charts.deviation('deviationChart', metricsFor(record));

    else Charts.deviation('deviationChart', null);



    const conform = archive.records.filter(function (r) { return metricsFor(r).summary.conformity !== 'nao_conforme' && metricsFor(r).summary.conformity !== 'inconclusivo'; }).length;

    const non = archive.records.filter(function (r) { return metricsFor(r).summary.conformity === 'nao_conforme'; }).length;

    Charts.compliance('complianceChart', { conform: conform, non: non }, false);

    const numbers = $('#complianceNumbers');

    if (numbers) {

      const total = conform + non;

      numbers.innerHTML = '<div><span class="compliance-dot pass"></span><strong>' + conform + '</strong><small>conformes</small></div>' +

        '<div><span class="compliance-dot fail"></span><strong>' + non + '</strong><small>não conformes</small></div>' +

        '<div><span class="compliance-dot total"></span><strong>' + C.fmt(total ? conform / total * 100 : 0, 1) + '%</strong><small>conformidade</small></div>';

    }



    const history = historyForTag(selectedHistoryTag);

    Charts.evolution('evolutionChart', history);

    renderChartInsight(history, unit);

    renderChartSummary(record, unit);

  }



  function renderChartInsight(history, unit) {

    const host = $('#chartInsight');

    if (!host) return;

    if (!history.length) {

      host.innerHTML = '<span class="muted">Selecione um instrumento com histórico para comparar as aferições.</span>';

      return;

    }

    const ordered = history.slice().sort(function (a, b) { return String(a.record.environment.date).localeCompare(String(b.record.environment.date)); });

    const first = ordered[0];

    const last = ordered[ordered.length - 1];

    const firstMax = Math.abs(first.metrics.summary.maxError || 0);

    const lastMax = Math.abs(last.metrics.summary.maxError || 0);

    let trend = 'estável';

    let cls = 'neutral';

    if (firstMax > 0 && lastMax > firstMax * 1.05) { trend = 'aumento do desvio'; cls = 'fail'; }

    else if (firstMax > 0 && lastMax < firstMax * 0.95) { trend = 'redução do desvio'; cls = 'pass'; }

    const lastInfo = statusInfo(last.metrics.summary.conformity);

    host.innerHTML = '<div class="insight-main"><strong>' + esc(selectedHistoryTag) + '</strong> · ' + ordered.length + ' aferição(ões) entre ' +

      esc(C.formatDate(recordDate(first.record))) + ' e ' + esc(C.formatDate(recordDate(last.record))) + '.</div>' +

      '<div class="insight-meta"><span>Maior |desvio|: <b>' + esc(fmt(firstMax, 2, unit)) + ' → ' + esc(fmt(lastMax, 2, unit)) + '</b></span>' +

      '<span class="insight-trend ' + cls + '">' + esc(trend) + '</span>' +

      '<span>Último resultado: ' + statusBadge(last.metrics.summary.conformity) + '</span></div>';

  }



  function renderChartSummary(record, unit) {

    const host = $('#chartSummary');

    if (!host) return;

    if (!record) { host.innerHTML = emptyState('Nenhuma aferição', 'Importe um relatório para visualizar o resumo.'); return; }

    const m = metricsFor(record);

    host.innerHTML = '<div class="summary-list">' +

      '<div class="summary-row"><span class="k">Instrumento</span><span class="v">' + esc(recordDisplay(record)) + '</span></div>' +

      '<div class="summary-row"><span class="k">Data</span><span class="v">' + esc(C.formatDate(recordDate(record))) + '</span></div>' +

      '<div class="summary-row"><span class="k">Setor</span><span class="v">' + esc(record.instrument.sector || '—') + '</span></div>' +

      '<div class="summary-row"><span class="k">Origem</span><span class="v">' + esc(record.origin.equipment || '—') + '</span></div>' +

      '<div class="summary-row"><span class="k">Pontos válidos</span><span class="v">' + m.summary.n + '</span></div>' +

      '<div class="summary-row"><span class="k">Maior desvio</span><span class="v">' + esc(fmtSigned(m.summary.maxError, 3, unit)) + '</span></div>' +

      '<div class="summary-row"><span class="k">Desvio absoluto médio</span><span class="v">' + esc(fmt(m.summary.meanAbsError, 3, unit)) + '</span></div>' +

      '<div class="summary-row"><span class="k">Tolerância</span><span class="v">±' + esc(fmt(m.summary.maxTolerance, 3, unit)) + '</span></div>' +

      '<div class="summary-row"><span class="k">Resultado</span><span class="v">' + statusBadge(m.summary.conformity) + '</span></div>' +

      '</div>';

  }



  /* ------------------------------------------------------------------ */

  /* Histórico                                                           */

  /* ------------------------------------------------------------------ */



  function bindHistory() {

    const search = $('#historySearch');

    if (search) search.addEventListener('input', debounce(renderHistory, 180));

    ['historyStatus', 'historyPeriod'].forEach(function (id) {

      const el = $('#' + id);

      if (el) el.addEventListener('change', renderHistory);

    });

    const clear = $('#btnClearHistoryFilters');

    if (clear) clear.addEventListener('click', function () {

      if (search) search.value = '';

      const status = $('#historyStatus');

      const period = $('#historyPeriod');

      if (status) status.value = 'all';

      if (period) period.value = 'all';

      renderHistory();

    });

    const exportButton = $('#btnExportHistory');

    if (exportButton) exportButton.addEventListener('click', exportHistoryCSV);

    const importButton = $('#btnImportHistory');

    if (importButton) importButton.addEventListener('click', function () { goImport(true); });

    const table = $('#historyTable');

    if (table) table.addEventListener('click', onHistoryAction);

  }



  function filteredRecords() {

    const search = $('#historySearch') ? $('#historySearch').value : '';

    const status = $('#historyStatus') ? $('#historyStatus').value : 'all';

    const period = $('#historyPeriod') ? $('#historyPeriod').value : 'all';

    const query = C.normalizeText(search);

    return filterByPeriod(sortedRecords(), period).filter(function (record) {

      const conformity = metricsFor(record).summary.conformity;

      if (status === 'conforme' && conformity !== 'conforme' && conformity !== 'conforme_atencao') return false;

      if (status === 'nao_conforme' && conformity !== 'nao_conforme') return false;

      if (!query) return true;

      const haystack = C.normalizeText([

        recordTag(record), record.instrument.description, record.instrument.sector,

        record.instrument.serial, record.instrument.model, record.instrument.manufacturer,

        record.environment.technician, record.meta.file ? record.meta.file.name : '',

        record.origin.equipment, record.environment.certificate

      ].join(' '));

      return haystack.indexOf(query) >= 0;

    });

  }



  function renderHistory() {

    const records = filteredRecords();

    const total = archive.records.length;

    const tags = uniqueTags(archive.records);

    let conform = 0;

    archive.records.forEach(function (record) {

      const c = metricsFor(record).summary.conformity;

      if (c === 'conforme' || c === 'conforme_atencao') conform += 1;

    });

    const last = sortedRecords()[0];

    const summary = $('#historySummary');

    if (summary) {

      summary.innerHTML =

        '<div class="summary-tile"><span class="k">Aferições</span><strong class="v">' + total + '</strong><span class="s">no histórico</span></div>' +

        '<div class="summary-tile"><span class="k">Instrumentos</span><strong class="v">' + tags.length + '</strong><span class="s">TAGs distintas</span></div>' +

        '<div class="summary-tile"><span class="k">Conformidade</span><strong class="v">' + C.fmt(total ? conform / total * 100 : 0, 1) + '%</strong><span class="s">' + conform + ' conforme(s)</span></div>' +

        '<div class="summary-tile"><span class="k">Última aferição</span><strong class="v small-v">' + (last ? esc(recordDisplay(last)) : '—') + '</strong><span class="s">' + (last ? esc(C.formatDate(recordDate(last))) : 'sem registros') + '</span></div>';

    }

    const count = $('#historyCount');

    if (count) count.textContent = records.length + ' de ' + total + ' aferição(ões) exibida(s)';

    const tagCount = $('#historyTagCount');

    if (tagCount) tagCount.textContent = uniqueTags(records).length + ' TAG(s)';

    const host = $('#historyTable');

    if (!host) return;

    if (!records.length) {

      host.innerHTML = emptyState('Nenhum resultado', total ? 'Ajuste a busca ou os filtros para encontrar aferições.' : 'Importe o primeiro relatório do TA-25N para iniciar o histórico.', '<button class="btn btn-primary" type="button" data-go="importar">Importar relatório</button>');

      return;

    }

    host.innerHTML = '<div class="table-wrap"><table class="data-table history-table"><thead><tr>' +

      '<th>Instrumento</th><th>Data</th><th>Origem / arquivo</th><th class="num">Pontos</th>' +

      '<th class="num">Maior desvio</th><th class="center">Resultado</th><th class="center">Ações</th></tr></thead><tbody>' +

      records.map(function (record) {

        const m = metricsFor(record);

        const unit = record.instrument.unit || '°C';

        const file = record.meta.file;

        const hasFile = file && file.stored;

        const rowClass = record.id === historyHighlightId ? 'row-new' : '';

        return '<tr class="' + rowClass + '">' +

          '<td><div class="instrument-cell"><strong>' + esc(recordDisplay(record)) + '</strong>' +

          '<span>' + esc(record.instrument.description || 'Instrumento') + (record.instrument.sector ? ' · ' + esc(record.instrument.sector) : '') + '</span></div></td>' +

          '<td>' + esc(C.formatDate(recordDate(record))) + '</td>' +

          '<td><div class="instrument-cell"><strong class="file-name">' + esc(record.origin.equipment || '—') + '</strong>' +

          '<span>' + (file ? esc(file.name) : 'sem arquivo original') + '</span></div></td>' +

          '<td class="num">' + m.summary.n + '</td>' +

          '<td class="num strong">' + esc(fmtSigned(m.summary.maxError, 2, unit)) + '</td>' +

          '<td class="center">' + statusBadge(m.summary.conformity) + '</td>' +

          '<td><div class="row-actions">' +

          '<button class="row-action" type="button" data-action="analyze" data-id="' + esc(record.id) + '">Analisar</button>' +

          '<button class="row-action" type="button" data-action="report" data-id="' + esc(record.id) + '">Relatório</button>' +

          '<button class="row-action" type="button" data-action="original" data-id="' + esc(record.id) + '"' + (hasFile ? '' : ' disabled title="Arquivo original não armazenado"') + '>Original</button>' +

          '<button class="row-action danger" type="button" data-action="delete" data-id="' + esc(record.id) + '">Excluir</button>' +

          '</div></td></tr>';

      }).join('') + '</tbody></table></div>';

  }



  async function onHistoryAction(event) {

    const button = event.target.closest('[data-action]');

    if (!button) return;

    const id = button.getAttribute('data-id');

    const record = archive.records.find(function (r) { return r.id === id; });

    if (!record) return;

    const action = button.getAttribute('data-action');

    if (action === 'analyze') {

      activeRecordId = id;

      selectedHistoryTag = recordTag(record);

      renderAll();

      showView('analise');

      return;

    }

    if (action === 'report') {

      activeRecordId = id;

      selectedHistoryTag = recordTag(record);

      renderAll();

      showView('relatorio');

      return;

    }

    if (action === 'original') {

      if (!record.meta.file || !record.meta.file.stored) {

        toast('Arquivo indisponível', 'O arquivo original não foi armazenado para esta aferição.', 'warn');

        return;

      }

      try {

        const stored = await getOriginalFile(record.meta.file.id);

        if (!stored || !stored.blob) throw new Error('Arquivo não encontrado no navegador.');

        download(stored.name || record.meta.file.name, stored.blob, stored.type || 'application/octet-stream');

      } catch (error) {

        toast('Falha ao baixar original', error.message, 'error', 7000);

      }

      return;

    }

    if (action === 'delete') {

      if (!window.confirm('Excluir a aferição ' + recordDisplay(record) + ' de ' + C.formatDate(recordDate(record)) + '?')) return;

      const previousRecords = archive.records;

      archive.records = archive.records.filter(function (r) { return r.id !== id; });

      if (!saveArchive()) { archive.records = previousRecords; return; }

      if (record.meta.file && record.meta.file.id) await deleteOriginalFile(record.meta.file.id);

      ensureActiveRecord();

      const current = activeRecord();

      selectedHistoryTag = current ? recordTag(current) : '';

      saveArchive();

      renderAll();

      toast('Aferição excluída', 'O registro foi removido do histórico.', 'ok');

    }

  }



  function exportHistoryCSV() {

    const records = filteredRecords();

    if (!records.length) { toast('Nada para exportar', 'Nenhuma aferição corresponde aos filtros.', 'warn'); return; }

    const lines = [['TAG', 'Descricao', 'Setor', 'Serie', 'Data', 'Tecnico', 'Resultado', 'Arquivo original', 'Pontos', 'Maior desvio', 'Conformidade'].join(';')];

    records.forEach(function (record) {

      const m = metricsFor(record);

      const unit = record.instrument.unit || '°C';

      lines.push([

        recordTag(record), record.instrument.description, record.instrument.sector, record.instrument.serial,

        recordDate(record), record.environment.technician, statusInfo(m.summary.conformity).label,

        record.meta.file ? record.meta.file.name : '', m.summary.n,

        fmtSigned(m.summary.maxError, 3, unit), C.fmt(m.summary.maxRatio == null ? 0 : m.summary.maxRatio * 100, 1) + '%'

      ].map(function (value) {

        const text = String(value == null ? '' : value);

        return /[;"\n\r]/.test(text) ? '"' + text.replace(/"/g, '""') + '"' : text;

      }).join(';'));

    });

    download('historico-ta25n-' + C.isoDate() + '.csv', '\uFEFF' + lines.join('\r\n'), 'text/csv;charset=utf-8');

  }



  /* ------------------------------------------------------------------ */

  /* Relatório A4                                                        */

  /* ------------------------------------------------------------------ */



  function bindReport() {

    const print = $('#btnPrint');

    if (print) print.addEventListener('click', function () {

      renderReport();

      showView('relatorio');

      window.setTimeout(function () { window.print(); }, 320);

    });

    const pdf = $('#btnExportPdf');

    if (pdf) pdf.addEventListener('click', exportReportPDF);

    const csv = $('#btnExportReportCsv');

    if (csv) csv.addEventListener('click', function () {

      const record = activeRecord();

      if (!record) { toast('Nenhuma aferição', 'Selecione uma aferição para exportar.', 'warn'); return; }

      download('afericao-' + sanitizeFilename(recordDisplay(record)) + '-' + recordDate(record) + '.csv', C.sessionToCSV(record), 'text/csv;charset=utf-8');

    });

  }

  function validLogo(value) {

    return typeof value === 'string' && /^data:image\/(png|jpeg|webp);base64,/.test(value);

  }



  function initials(name) {

    const parts = String(name || 'LB').trim().split(/\s+/).filter(Boolean);

    if (!parts.length) return 'LB';

    return (parts[0][0] + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase();

  }



  function reportField(label, value, extra) {

    return '<div class="report-field ' + (extra || '') + '"><span class="k">' + esc(label) + '</span><span class="v">' +

      esc(value == null || value === '' ? '—' : value) + '</span></div>';

  }



  function reportDecision(record, m, unit) {

    const info = statusInfo(m.summary.conformity);

    const cls = m.summary.conformity === 'nao_conforme' ? 'fail' : m.summary.conformity === 'conforme_atencao' ? 'warn' : '';

    let rule;

    if (record.decision.rule === 'guard_band') {

      rule = '|E| ≤ T − U para cada ponto; T < U ou U inválida tornam a decisão inconclusiva. U = ±' + fmt(m.budget.U, 3, unit) + '.';

    } else if (record.decision.rule === 'shared_risk') {

      rule = '|E| ≤ T, com risco compartilhado e U = ±' + fmt(m.budget.U, 3, unit) + ' declarada.';

    } else {

      rule = '|E| ≤ T, sem considerar a incerteza na decisão; T é calculada individualmente por ponto.';

    }

    let result;

    if (m.summary.conformity === 'nao_conforme') result = m.summary.failCount + ' ponto(s) não atenderam ao critério.';

    else if (m.summary.conformity === 'conforme_atencao') result = 'Nenhum ponto excedeu T, mas ' + m.summary.warnCount + ' ponto(s) ficaram fora da faixa de guarda.';

    else if (m.summary.conformity === 'inconclusivo') result = 'Decisão inconclusiva: revise os pontos, a tolerância e a incerteza.';

    else result = 'Todos os ' + m.summary.n + ' pontos válidos atenderam ao critério.';

    return '<div class="report-decision ' + cls + '"><strong>Declaração de conformidade.</strong> Critério: ' + esc(rule) + ' ' +

      esc(result) + ' Resultado: <strong>' + esc(info.label) + '</strong>.</div>';

  }



  function renderReport() {

    const paper = $('#report-paper');

    if (!paper) return;

    const record = activeRecord();

    if (!record) {

      paper.innerHTML = '<div class="report-empty"><strong>Nenhuma aferição selecionada.</strong><br>Importe um relatório do TA-25N para gerar o documento.</div>';

      return;

    }

    const m = metricsFor(record);

    const i = record.instrument;

    const e = record.environment;

    const s = record.standard;

    const unit = i.unit || '°C';

    const info = statusInfo(m.summary.conformity);

    const certificate = e.certificate || '';

    const numberDate = String(recordDate(record) || '').replace(/\D/g, '');

    const tagSlug = String(recordTag(record) || '').toUpperCase().replace(/[^A-Z0-9]+/g, '');

    const reportNumber = certificate || ('RA-' + (numberDate || record.id.slice(-6).toUpperCase()) + (tagSlug ? '-' + tagSlug : ''));

    const date = C.formatDate(recordDate(record));

    const logo = validLogo(archive.lab.logo)

      ? '<img class="report-logo" src="' + esc(archive.lab.logo) + '" alt="Logo do laboratório">'

      : '<div class="report-logo-fallback">' + esc(initials(archive.lab.name)) + '</div>';

    const file = record.meta.file;

    const history = historyForTag(recordTag(record));

    const refLabels = { internal: 'Referência interna do bloco', external: 'Sonda externa', external_std: 'Termômetro padrão externo' };



    const rows = m.points.map(function (point, index) {

      const cls = point.status === 'fail' ? 'row-fail' : point.status === 'warn' ? 'row-warn' : '';

      return '<tr class="' + cls + '"><td class="center">' + (index + 1) + '</td>' +

        '<td class="center">' + esc(C.DIRECTION_LABELS[point.direction] || '—') + '</td>' +

        '<td class="num center">' + esc(Number.isFinite(point.ref) ? fmt(point.ref, 3) : '—') + '</td>' +

        '<td class="num center">' + esc(Number.isFinite(point.measured) ? fmt(point.measured, 3) : '—') + '</td>' +

        '<td class="num center"><strong>' + esc(point.error == null ? '—' : fmtSigned(point.error, 3)) + '</strong></td>' +

        '<td class="num center">' + esc(fmt(point.tolerance, 3)) + '</td>' +

        '<td class="num center">' + esc(fmt(m.budget.U, 3)) + '</td>' +

        '<td class="num center">' + esc(point.ratio == null ? '—' : C.fmt(point.ratio * 100, 1)) + '</td>' +

        '<td class="center">' + reportPill(point.status) + '</td></tr>';

    }).join('');



    const budgetRows = m.budget.items.map(function (item) {

      return '<tr><td>' + esc(item.source) + '</td><td>' + esc(item.detail) + '</td><td class="num">' +

        esc(fmt(item.u, 3)) + '</td><td class="num">' + esc(C.fmt(item.contribution, 1)) + '%</td></tr>';

    }).join('');



    const summaryBox = function (label, value, sub) {

      return '<div class="box"><div class="k">' + esc(label) + '</div><div class="v">' + esc(value) + '</div><div class="s">' + esc(sub) + '</div></div>';

    };



    paper.innerHTML =

      (record.meta.demo ? '<div class="report-demo-note">Documento de demonstração — os dados não representam uma calibração real.</div>' : '') +

      '<div class="report-head"><div class="report-brand">' + logo +

      '<div><div class="report-lab-name">' + esc(archive.lab.name || 'Laboratório de Metrologia') + '</div>' +

      '<div class="report-lab-sub">Calibração de instrumentos de temperatura · bloco seco</div></div></div>' +

      '<div class="report-title"><h1>Relatório de Análise de Calibração</h1>' +

      '<div class="report-number">Nº ' + esc(reportNumber) + '</div>' +

      '<div class="report-date">Aferição em ' + esc(date) + ' · emitido em ' + esc(C.formatDate(C.isoDate())) + '</div>' +

      '<span class="report-badge ' + info.report + '">' + esc(info.label) + '</span></div></div>' +



      '<div class="report-section"><h2>1. Identificação do instrumento <span>dados do item calibrado</span></h2>' +

      '<div class="report-grid">' +

      reportField('TAG', recordDisplay(record)) + reportField('Número de série', i.serial) +

      reportField('Modelo', i.model) + reportField('Fabricante', i.manufacturer) +

      reportField('Tipo', C.TYPE_LABELS[i.type] || i.type) + reportField('Setor / instalação', i.sector || i.location) +

      reportField('Faixa calibrada', fmt(i.rangeMin, 1, unit) + ' a ' + fmt(i.rangeMax, 1, unit)) + reportField('Unidade', unit) +

      reportField('Descrição', i.description, 'span-2') + reportField('Origem do ensaio', record.origin.equipment || '—', 'span-2') +

      '</div></div>' +



      '<div class="report-section"><h2>2. Condições, referências e método <span>rastreabilidade</span></h2>' +

      '<div class="report-grid">' +

      reportField('Data da aferição', date) + reportField('Técnico responsável', e.technician) +

      reportField('Relatório / certificado', certificate) + reportField('Série do equipamento', record.origin.serial) +

      reportField('Padrão utilizado', s.id) + reportField('Certificado do padrão', s.certificate) +

      reportField('Incerteza do padrão', record.task.uncertaintyStatus === 'unknown' ? 'Não informada' : '±' + fmt(s.uncertainty, 3, unit) + ' (k=' + (Number(s.k) || 2) + ')') +

      reportField('Referência de controle', refLabels[s.reference] || '—') +

      reportField('Temperatura ambiente', fmt(C.toNumber(e.ambientTemp), 1, '°C')) + reportField('Umidade relativa', fmt(C.toNumber(e.humidity), 0, '%')) +

      reportField('Procedimento / método', e.procedure, 'span-2') + reportField('Arquivo original', file ? file.name : '—', 'span-2') +

      '</div></div>' +



      '<div class="report-section"><h2>3. Critério de aceitação <span>tolerância e decisão</span></h2>' +

      '<div class="report-grid">' +

      reportField('Modo da tolerância', C.TOLERANCE_LABELS[record.tolerance.mode]) +

      reportField('Tolerância aplicada', '±' + fmt(m.summary.maxTolerance, 3, unit)) +

      reportField('Regra de decisão', C.RULE_LABELS[record.decision.rule]) +

      reportField('Incerteza expandida', '±' + fmt(m.budget.U, 3, unit) + ' (k=' + m.budget.k + ')') +

      '</div>' + reportDecision(record, m, unit) + '</div>' +



      '<div class="report-section"><h2>4. Resultados encontrados <span>referência, encontrado e desvio</span></h2>' +

      '<table class="report-table"><thead><tr><th class="center">#</th><th class="center">Sentido</th>' +

      '<th class="num center">Referência (' + esc(unit) + ')</th><th class="num center">Encontrado (' + esc(unit) + ')</th>' +

      '<th class="num center">Desvio (' + esc(unit) + ')</th><th class="num center">Tol. (' + esc(unit) + ')</th>' +

      '<th class="num center">U (' + esc(unit) + ')</th><th class="num center">|E|/T (%)</th><th class="center">Situação</th></tr></thead>' +

      '<tbody>' + rows + '</tbody></table>' +

      '<div class="report-note">Desvio = encontrado convertido − esperado convertido. Tolerância conforme critério do ensaio. U é a incerteza expandida estimada (k = ' + m.budget.k + ').</div></div>' +



      '<div class="report-section"><h2>5. Conformidade e distribuição dos desvios</h2>' +

      '<div class="report-summary">' +

      summaryBox('Pontos avaliados', String(m.summary.n), m.summary.passCount + ' conforme(s) · ' + m.summary.failCount + ' fora') +

      summaryBox('Maior desvio', fmtSigned(m.summary.maxError, 3, unit), m.summary.maxErrorRef == null ? '—' : 'em ' + fmt(m.summary.maxErrorRef, 1, unit)) +

      summaryBox('Conformidade', info.label, C.fmt(m.summary.maxRatio == null ? 0 : m.summary.maxRatio * 100, 1) + '% da tolerância') +

      '</div>' +

      '<div class="report-chart-grid" style="margin-top:8px">' +

      '<div class="report-chart"><div class="report-chart-title">Desvio por ponto de temperatura</div>' + Charts.deviationSVG(m) + '</div>' +

      '<div class="report-chart"><div class="report-chart-title">Conformidade da base</div>' + Charts.complianceSVG({ conform: archive.records.filter(function (r) { return metricsFor(r).summary.conformity === 'conforme' || metricsFor(r).summary.conformity === 'conforme_atencao'; }).length, non: archive.records.filter(function (r) { return metricsFor(r).summary.conformity === 'nao_conforme'; }).length }) + '</div>' +

      '</div></div>' +



      (history.length > 1 ? '<div class="report-section"><h2>6. Evolução histórica <span>' + esc(recordDisplay(record)) + '</span></h2>' +

        '<div class="report-chart">' + Charts.evolutionSVG(history) + '</div>' +

        '<div class="report-note">Comparação do maior desvio absoluto entre as aferições do mesmo instrumento.</div></div>' : '') +



      '<div class="report-section' + (history.length > 1 ? ' report-page-break' : '') + '"><h2>' + (history.length > 1 ? '7' : '6') + '. Análise dos resultados</h2>' +

      '<div class="report-summary">' +

      summaryBox('Desvio médio', fmtSigned(m.summary.meanError, 3, unit), 'média aritmética') +

      summaryBox('Desvio absoluto médio', fmt(m.summary.meanAbsError, 3, unit), 'média de |E|') +

      summaryBox('Tendência', m.regression ? C.fmt(m.regression.slope, 5) : '—', m.regression ? 'R² = ' + C.fmt(m.regression.r2, 4) : 'sem regressão') +

      summaryBox('Histerese', m.hysteresis.max == null ? '—' : fmt(m.hysteresis.max, 3, unit), m.hysteresis.max == null ? 'sem pares' : 'em ' + fmt(m.hysteresis.ref, 1, unit)) +

      summaryBox('Repetitividade', m.repeatability.s == null ? '—' : fmt(m.repeatability.s, 3, unit), m.repeatability.s == null ? 'sem repetições' : m.repeatability.groups + ' grupo(s)') +

      summaryBox('RMSE', fmt(m.summary.rmse, 3, unit), 'erro quadrático médio') +

      '</div>' +

      '<table class="report-table" style="margin-top:10px"><thead><tr><th>Componente de incerteza</th><th>Detalhe</th><th class="num">uᵢ (' + esc(unit) + ')</th><th class="num">Contribuição</th></tr></thead>' +

      '<tbody>' + budgetRows + '</tbody><tfoot><tr><td colspan="2"><strong>Incerteza combinada u<sub>c</sub></strong></td><td class="num"><strong>' + fmt(m.budget.uc, 3) + '</strong></td><td class="num">—</td></tr>' +

      '<tr><td colspan="2"><strong>Incerteza expandida U (k = ' + m.budget.k + ')</strong></td><td class="num"><strong>' + fmt(m.budget.U, 3) + '</strong></td><td class="num">—</td></tr></tfoot></table></div>' +



      '<div class="report-section"><h2>' + (history.length > 1 ? '8' : '7') + '. Conclusão</h2>' +

      '<div class="report-conclusion">' +

      '<p>Os resultados referem-se exclusivamente ao instrumento e às condições descritas neste documento. ' +

      'Foram avaliados ' + m.summary.n + ' ponto(s) na faixa de ' + esc(fmt(i.rangeMin, 1, unit)) + ' a ' + esc(fmt(i.rangeMax, 1, unit)) + '.</p>' +

      '<p>O maior desvio encontrado foi <strong>' + esc(fmtSigned(m.summary.maxError, 3, unit)) + '</strong>' +

      (m.summary.maxErrorRef == null ? '' : ' em ' + esc(fmt(m.summary.maxErrorRef, 1, unit))) +

      ', com desvio absoluto médio de <strong>' + esc(fmt(m.summary.meanAbsError, 3, unit)) + '</strong>. ' +

      (m.summary.conformity === 'inconclusivo' ? 'Há pontos sem decisão válida; não é possível declarar conformidade.' : m.summary.failCount ? esc(m.summary.failCount + ' ponto(s) excederam a tolerância aplicada.') : 'Consulte a declaração de conformidade e a regra de decisão.') + '</p>' +

      '<p>Com base no critério <strong>' + esc(C.RULE_LABELS[record.decision.rule]) + '</strong>, o instrumento é considerado <strong>' + esc(info.label) + '</strong>.</p>' +

      '</div></div>' +



      '<div class="report-signatures">' +

      '<div class="report-signature"><strong>' + esc(e.technician || 'Técnico responsável') + '</strong>Executado por · ' + esc(date) + '</div>' +

      '<div class="report-signature"><strong>Responsável técnico</strong>Aprovado por · ' + esc(date) + '</div>' +

      '</div>' +

      '<div class="report-footer"><span>Documento gerado por TA-25N LAB v' + C.VERSION + ' em ' + esc(C.formatDateTime(C.nowISO())) + ' · ID ' + esc(record.id) + '</span>' +

      '<span>Os resultados referem-se exclusivamente ao instrumento e às condições descritas.</span></div>';

    if (window.TAManualUI) paper.insertAdjacentHTML('beforeend', window.TAManualUI.summaryHTML(record, m) + window.TAManualUI.provenanceHTML(m, true));

  }



  async function prepareReportSvgsForPdf(root) {

    if (!root) return;

    const images = [];

    Array.prototype.forEach.call(root.querySelectorAll('svg'), function (svg) {

      const box = (svg.getAttribute('viewBox') || '').trim().split(/[\s,]+/).map(Number);

      const width = box.length === 4 && box[2] ? box[2] : 720;

      const height = box.length === 4 && box[3] ? box[3] : 300;

      const copy = svg.cloneNode(true);

      copy.setAttribute('xmlns', 'http://www.w3.org/2000/svg');

      copy.setAttribute('width', width);

      copy.setAttribute('height', height);

      copy.removeAttribute('style');

      const source = new XMLSerializer().serializeToString(copy);

      const image = document.createElement('img');

      image.alt = svg.getAttribute('aria-label') || '';

      image.style.cssText = 'width:100%;height:auto;display:block';

      image.src = 'data:image/svg+xml;base64,' + btoa(unescape(encodeURIComponent(source)));

      if (svg.parentNode) svg.parentNode.replaceChild(image, svg);

      images.push(image);

    });

    await Promise.all(images.map(function (image) {

      return image.decode ? image.decode().catch(function () { return null; }) : Promise.resolve();

    }));

  }



  async function exportReportPDF() {

    const record = activeRecord();

    if (!record) { toast('Nenhuma aferição', 'Selecione uma aferição para exportar.', 'warn'); return; }

    if (!window.html2pdf) {

      toast('Exportação indisponível', 'Abra a interface pelo iniciar.bat para carregar o gerador de PDF. Usando a impressão.', 'warn', 7000);

      window.print();

      return;

    }

    renderReport();

    const source = $('#report-paper');

    if (!source) return;

    const clone = source.cloneNode(true);

    const button = $('#btnExportPdf');

    const original = button ? button.innerHTML : '';

    if (button) { button.disabled = true; button.textContent = 'Gerando PDF…'; }

    await prepareReportSvgsForPdf(clone);

    clone.style.width = '210mm';

    clone.style.margin = '0';

    clone.style.boxShadow = 'none';

    clone.style.border = '0';

    const wrap = document.createElement('div');

    wrap.style.cssText = 'position:fixed;left:-10000px;top:0;width:210mm;background:#fff;z-index:-1;';

    wrap.appendChild(clone);

    document.body.appendChild(wrap);

    try {

      await window.html2pdf().set({

        margin: 0,

        filename: 'relatorio-' + sanitizeFilename(recordDisplay(record)) + '-' + recordDate(record) + '.pdf',

        image: { type: 'jpeg', quality: 0.98 },

        html2canvas: { scale: 2, useCORS: true, backgroundColor: '#ffffff', windowWidth: 794 },

        jsPDF: { unit: 'mm', format: 'a4', orientation: 'portrait' },

        pagebreak: { mode: ['css', 'legacy'], avoid: ['.report-section', '.report-signatures', 'tr'] }

      }).from(clone).save();

      toast('PDF gerado', 'O arquivo foi salvo pelo navegador.', 'ok', 5000);

    } catch (error) {

      console.error(error);

      toast('Falha ao gerar PDF', error.message || 'Use a opção Imprimir e escolha “Salvar como PDF”.', 'error', 9000);

    } finally {

      wrap.remove();

      if (button) { button.disabled = false; button.innerHTML = original; }

    }

  }



  /* ------------------------------------------------------------------ */

  /* Eventos globais                                                     */

  /* ------------------------------------------------------------------ */



  function bindGlobal() {

    window.addEventListener('beforeprint', renderReport);

    window.addEventListener('beforeunload', function () { if (archive) saveArchive(true); });

    document.addEventListener('keydown', function (event) {

      if (event.key === 'Escape') closeSidebar();

    });

    document.addEventListener('change', function (event) {

      if (event.target.classList && event.target.classList.contains('js-record-select')) {

        activeRecordId = event.target.value;

        const record = activeRecord();

        if (record) selectedHistoryTag = recordTag(record);

        renderAll();

      }

    });

  }



  /* ------------------------------------------------------------------ */

  /* Autoteste (index.html?selftest=1)                                  */

  /* ------------------------------------------------------------------ */



  function runSelfTests() {

    const lines = [];

    let failed = 0;

    function test(name, fn) {

      try { fn(); lines.push('OK     ' + name); }

      catch (error) { failed += 1; lines.push('FALHOU ' + name + ' :: ' + (error.message || error)); }

    }

    function eq(a, b, label) { if (a !== b) throw new Error((label || 'valor') + ': esperado ' + b + ', obtido ' + a); }

    function close(a, b, tol, label) {

      if (!Number.isFinite(a) || Math.abs(a - b) > (tol || 1e-6)) throw new Error((label || 'número') + ': esperado ' + b + ', obtido ' + a);

    }



    test('toNumber pt-BR', function () {

      close(C.toNumber('1.234,56'), 1234.56);

      close(C.toNumber('0,05'), 0.05);

      close(C.toNumber('-25,3'), -25.3);

    });

    test('parse CSV com cabeçalho', function () {

      const parsed = C.parseTable('Ponto;Referência;Indicado;Sentido\n1;0,00;0,02;Subida\n2;50,00;50,15;Subida');

      eq(parsed.rows.length, 2);

      eq(parsed.mapping.ref, 1);

      eq(parsed.mapping.measured, 2);

      const points = C.rowsToPoints(parsed, parsed.mapping);

      eq(points.length, 2);

      close(points[1].measured, 50.15);

    });

    test('parse sem cabeçalho', function () {

      const parsed = C.parseTable('1 0,00 0,02\n2 50,00 50,15\n3 100,00 100,31');

      eq(parsed.rows.length, 3);

      const points = C.rowsToPoints(parsed, parsed.mapping);

      eq(points.length, 3);

      close(points[2].ref, 100);

    });

    test('avaliação do exemplo de transmissor', function () {

      const m = C.evaluate(C.demoSession('transmitter'));

      eq(m.summary.n, 12);

      close(m.points[0].error, 0.12, 1e-9);

      if (!(m.budget.U > 0)) throw new Error('U deveria ser positiva');

    });

    test('faixa de guarda gera atenção', function () {

      const s = C.defaultSession();

      s.instrument.rangeMin = 0; s.instrument.rangeMax = 100;

      s.tolerance = { mode: 'absolute', value: 1 };

      s.decision.rule = 'guard_band';

      s.points = [{ id: 'a', ref: 50, measured: 50.985, direction: 'up' }];

      const m = C.evaluate(s);

      eq(m.points[0].status, 'warn');

      eq(m.summary.conformity, 'conforme_atencao');

    });

    test('CSV exportado contém desvio e resumo', function () {

      const csv = C.sessionToCSV(C.demoSession('rtd'));

      if (csv.indexOf('Desvio') < 0 || csv.indexOf('Resumo') < 0) throw new Error('conteúdo incompleto');

    });

    test('base de demonstração é criada', function () {

      const demo = buildDemoArchive();

      if (demo.records.length < 10) throw new Error('poucas aferições de demonstração');

      if (!demo.records.every(function (r) { return r.meta.demo && r.points.length; })) throw new Error('registro de demonstração inválido');

    });

    test('status e normalização', function () {

      eq(statusInfo('nao_conforme').label, 'Não conforme');

      eq(inferType({ model: 'Pt100 classe A' }), 'rtd');

      eq(sanitizeFilename('TT-101 / Linha 1'), 'tt-101-linha-1');

    });

    test('relatório mínimo é renderizável', function () {

      const m = C.evaluate(C.demoSession('transmitter'));

      const svg = Charts.deviationSVG(m);

      if (svg.indexOf('<svg') < 0) throw new Error('SVG não gerado');

      const report = reportDecision(C.demoSession('transmitter'), m, '°C');

      if (report.indexOf('Declaração de conformidade') < 0) throw new Error('decisão não gerada');

    });



    const el = document.getElementById('selftest');

    if (el) {

      el.hidden = false;

      el.textContent = lines.join('\n') + '\n\n' + (failed ? failed + ' falha(s)' : 'TODOS OS TESTES PASSARAM');

    }

    document.title = failed ? 'SELFTEST FAIL' : 'SELFTEST OK';

    console.log(lines.join('\n'));

  }



  window.TALab = {

    active: function () { return activeRecord() ? C.clone(activeRecord()) : null; },

    update: function (next, reason) {

      const index = archive.records.findIndex(function (record) { return record.id === next.id; });

      if (index < 0) throw new Error('Aferição não encontrada.');

      const previous = archive.records[index];

      const candidate = C.normalizeSession(next);

      C.evaluate(candidate);

      candidate.audit = (previous.audit || []).concat([{ at: C.nowISO(), reason: reason, previous: {

        task: previous.task, measurement: previous.measurement, setup: previous.setup,

        input: previous.input, standard: previous.standard, uncertainty: previous.uncertainty, tolerance: previous.tolerance

      } }]);

      candidate.updatedAt = C.nowISO();

      archive.records[index] = candidate;

      if (!saveArchive()) { archive.records[index] = previous; throw new Error('Não foi possível salvar. A configuração anterior foi restaurada.'); }

      renderAll();

    }

  };



  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);

  else init();

})();

