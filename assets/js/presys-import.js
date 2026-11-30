/* Importação dos formatos nativos Presys Advanced Calibrators (CSV e PDF). */
(function (global) {
  'use strict';
  const C = global.TACore;
  const clean = value => String(value == null ? '' : value).trim();
  const norm = value => C.normalizeText(clean(value));
  function number(value, label) {
    const n = C.toNumber(clean(value));
    if (!Number.isFinite(n)) throw new Error('Relatório Presys: ' + label + ' inválido (' + value + ').');
    return n;
  }
  function unit(value) {
    const s = clean(value).replace(/º/g, '°');
    if (/^(?:°\s*)?C$/i.test(s)) return '°C';
    if (/^(?:°\s*)?F$/i.test(s)) return '°F';
    if (s === 'K') return 'K';
    if (/^ma$/i.test(s)) return 'mA';
    throw new Error('Relatório Presys: unidade não reconhecida: ' + value);
  }
  function date(value) {
    const source = clean(value);
    const format = /^(?:\d{4}-\d{2}-\d{2}|\d{1,2}[/.\-]\d{1,2}[/.\-](?:\d{2}|\d{4}))$/;
    const result = format.test(source) ? C.brDateToISO(source) : '';
    if (!result || Number(result.slice(0,4)) < 1 || !Number.isFinite(Date.parse(result + 'T12:00:00Z')) || new Date(result + 'T12:00:00Z').toISOString().slice(0, 10) !== result) throw new Error('Relatório Presys: data inválida: ' + value);
    return result;
  }
  function cells(line, delimiter) {
    return line.split(delimiter).map(v => clean(v).replace(/^"(.*)"$/, '$1').replace(/""/g, '"'));
  }
  function range(text) {
    const m = clean(text).match(/([+\-]?\d+(?:[.,]\d+)?)\s*(?:a|to|até)\s*([+\-]?\d+(?:[.,]\d+)?)\s*(°?\s*[CF]|K|mA)\b/i);
    if (!m) throw new Error('Relatório Presys: faixa não reconhecida: ' + text);
    const min = number(m[1], 'faixa inferior'), max = number(m[2], 'faixa superior');
    if (!(max > min)) throw new Error('Relatório Presys: a faixa deve ser crescente.');
    return { min, max, unit: unit(m[3]) };
  }
  function accuracy(text) {
    const m = clean(text).match(/^([+\-]?\d+(?:[.,]\d+)?)\s*%\s*(READING|LEITURA|SPAN|FS|FULL\s*SCALE)$/i);
    if (!m) throw new Error('Relatório Presys: critério de exatidão não reconhecido: ' + text);
    const value = number(m[1], 'exatidão');
    if (value < 0) throw new Error('Relatório Presys: exatidão negativa.');
    const key = norm(m[2]);
    return { mode: /reading|leitura/.test(key) ? 'percent_reading' : key === 'span' ? 'percent_span' : 'percent_full_scale', value };
  }
  function phase(value) {
    if (/as\s*_?\s*found|preliminar/i.test(value)) return 'as_found';
    if (/as\s*_?\s*left|final/i.test(value)) return 'as_left';
    return 'unspecified';
  }
  function status(value) {
    const s = norm(value);
    if (/^(pass|aprovado)$/.test(s)) return 'PASS';
    if (/^(fail|reprovado)$/.test(s)) return 'FAIL';
    throw new Error('Relatório Presys: resultado original não reconhecido: ' + value);
  }
  function makePoint(values, ph) {
    const p = { id: C.uid('p'), nominal: number(values.nominal, 'ponto nominal'), ref: number(values.ref, 'valor aplicado/esperado'),
      measured: number(values.measured, 'valor do instrumento'), originalError: number(values.error, 'erro original'),
      originalErrorPercent: number(values.percent, 'erro percentual original'), originalStatus: status(values.status),
      rawSignalUnit: unit(values.measuredUnit), referenceUnit: unit(values.referenceUnit), phase: ph,
      expected: '', pointTolerance: '', direction: 'up', time: '', stability: '', note: '' };
    // A coluna ERROR(%) é rastreabilidade: nunca é usada como leitura ou erro absoluto.
    return p;
  }
  function finish(meta, sections, format) {
    if (sections.some(s => !s.points.length)) throw new Error('Relatório Presys: tabela de resultados vazia ou incompleta.');
    const points = sections.flatMap(s => s.points);
    if (!points.length) throw new Error('Relatório Presys: nenhuma medição encontrada.');
    if (points.length > 1000) throw new Error('Relatório com mais de 1.000 pontos: divida o documento, sem truncamento.');
    if (!meta.tag) throw new Error('Relatório Presys: TAG não informada.');
    const input = range(meta.inputRange), output = range(meta.outputRange);
    const referenceUnits = new Set(points.map(p => p.referenceUnit)), signalUnits = new Set(points.map(p => p.rawSignalUnit));
    if (referenceUnits.size !== 1 || signalUnits.size !== 1 || !referenceUnits.has(input.unit) || !signalUnits.has(output.unit)) throw new Error('Relatório Presys: unidades divergentes entre faixas e resultados.');
    const tolerance = accuracy(meta.accuracy);
    if (tolerance.mode === 'percent_full_scale') throw new Error('Relatório Presys: confirme a base de fundo de escala antes de importar este critério.');
    if (input.unit === 'mA') throw new Error('Relatório Presys: a referência precisa ser uma temperatura.');
    const s = C.defaultSession();
    Object.assign(s.instrument, { tag: meta.tag, serial: meta.serial || '', model: meta.model || '', manufacturer: meta.manufacturer || '',
      type: /RTD/i.test(meta.outputRange) ? 'rtd' : 'transmissor', unit: input.unit, rangeMin: input.min, rangeMax: input.max });
    s.instrument.description = C.TYPE_LABELS[s.instrument.type];
    s.origin = { equipment: [meta.referenceManufacturer, meta.referenceModel].filter(Boolean).join(' '), model: meta.referenceModel || '', serial: meta.referenceSerial || '', firmware: '', report: '' };
    const certificates = meta.certificates || [];
    Object.assign(s.standard, { id: s.origin.equipment, certificate: certificates.map(c => c.number + ' (' + c.kind + ')').join('; '),
      certificates, dueDate: certificates.map(c => c.dueDate).filter(Boolean).sort()[0] || '', uncertainty: 0 });
    Object.assign(s.environment, { date: meta.date || '', technician: meta.technician || '', certificate: '', procedure: '', ambientTemp: '', humidity: '' });
    Object.assign(s.task, { id: meta.taskName || '', inputRange: meta.inputRange, outputRange: meta.outputRange,
      sensor: clean((meta.outputRange.match(/\(([^)]+)\)/) || [])[1]), stabilizationSeconds: meta.dwell || '', uncertaintyStatus: 'unknown',
      importFormat: 'presys-' + format, emittedDate: meta.emittedDate || '', phaseDetails: meta.phaseDetails || {}, importWarnings: meta.warnings || [],
      originalAccuracy: meta.accuracy, referenceRange: meta.referenceRange || '' });
    if (/RTD FOUR/i.test(s.task.sensor)) Object.assign(s.input, {kind:'RTD',subtype:'RTD FOUR',wires:4});
    else s.input.subtype = '';
    s.tolerance = tolerance;
    s.measurement = { mode: input.unit === output.unit ? 'direct' : output.unit === 'mA' ? 'linear' : 'temperature', signalUnit: output.unit, signalMin: output.min, signalMax: output.max };
    s.uncertainty.resolution = 0; s.uncertainty.stability = 0;
    s.points = points;
    if (!s.environment.date) s.task.importWarnings.push('O CSV nativo não informa data nem responsável pela execução. Complete esses campos ou importe o PDF oficial.');
    else if (!s.environment.technician) s.task.importWarnings.push('Responsável pela execução não informado. Complete esse campo na conferência.');
    if (sections.some(x => x.phase === 'unspecified')) s.task.importWarnings.push('Fase não identificada: confirme a etapa de cada ponto antes de salvar.');
    return { session: C.normalizeSession(s), sections, metadata: { tag: s.instrument.tag, serial: s.instrument.serial, date: s.environment.date, task: s.task }, format };
  }
  function parseCSV(text) {
    const lines = String(text).replace(/\r\n?|\n/g, '\n').split('\n').filter(l => clean(l));
    if (!/PRESYS ADVANCED CALIBRATORS/i.test(text) || !/^TASK RESULTS\s*;/im.test(text)) return null;
    const meta = { certificates: [], warnings: [] }, sections = [];
    let scope = 'dut', certificate = null, active = null, explicitPhase = 'unspecified', asLeftCount = null, waitingHeader = false;
    const required = ['POINT','INSTRUMENT VALUE','APPLIED VALUE','ERROR','ERROR(%)','OUT UNIT','OUT DEC','IN UNIT','IN DEC','PASS/FAIL'];
    for (const line of lines) {
      const row = cells(line, ';'), key = norm(row[0]), value = row[1] || '';
      if (!row.some(Boolean)) continue;
      if (key === 'results') { active = null; waitingHeader = true; continue; }
      if (waitingHeader && key !== 'point') throw new Error('Relatório Presys: cabeçalho esperado após RESULTS.');
      if (key === 'point') {
        waitingHeader = false;
        if (!required.every((h, i) => clean(row[i]).toUpperCase() === h)) throw new Error('Relatório Presys: cabeçalho de resultados diferente do esperado.');
        active = { phase: explicitPhase, points: [] }; sections.push(active); continue;
      }
      if (active) {
        if (key === 'results' || /^(as\s*found|as\s*left|calibra)/.test(key)) active = null;
        else {
          if (row.length < 10) throw new Error('Relatório Presys: linha de resultados incompleta.');
          const p = makePoint({ nominal:row[0], measured:row[1], ref:row[2], error:row[3], percent:row[4], measuredUnit:row[5], referenceUnit:row[7], status:row[9] }, active.phase);
          p.outputDecimals = number(row[6], 'casas decimais de saída'); p.inputDecimals = number(row[8], 'casas decimais de entrada');
          if (![p.outputDecimals,p.inputDecimals].every(n => Number.isInteger(n) && n >= 0 && n <= 12)) throw new Error('Relatório Presys: casas decimais inválidas.');
          active.points.push(p); continue;
        }
      }
      if (/^(as\s*found|as\s*left)$/.test(key)) explicitPhase = phase(key);
      if (key === 'reference information') scope = 'reference';
      if (key === 'uut dut information') scope = 'dut';
      if (key === 'task name') meta.taskName = value;
      // Campo adicional aceito pelo LAB; não é presumido nos CSVs oficiais sem data.
      if (['data de calibracao','data da calibracao','calibration date'].includes(key)) {
        const calibrationDate = date(value);
        if (meta.date && meta.date !== calibrationDate) throw new Error('Relatório Presys: datas de calibração divergentes no mesmo arquivo.');
        meta.date = calibrationDate;
      }
      if (key === 'tag') { if (meta.tag && meta.tag !== value) throw new Error('Relatório Presys: TAGs diferentes no mesmo arquivo.'); meta.tag = value; }
      const fields = scope === 'dut' ? {manufacturer:'manufacturer',serial:'serial',model:'model',unit:'unit','faixa de saida':'outputRange','faixa de entrada':'inputRange',accuracy:'accuracy'} :
        {'reference manufacturer':'referenceManufacturer','reference model':'referenceModel','reference serial':'referenceSerial','reference output range':'referenceRange'};
      if (fields[key]) meta[fields[key]] = value;
      if (/^(electrical|temperature) certificate$/.test(key)) { certificate = {kind:key.startsWith('electrical')?'EL':'TP',number:'',dueDate:''};meta.certificates.push(certificate); }
      if (key === 'next cal' && certificate && value) certificate.dueDate = date(value);
      if (key === 'number' && certificate) certificate.number = value;
      if (key === 'calibration number of asleft measuring points') asLeftCount = number(value, 'quantidade AS LEFT');
      if (key === 'calibration dwell time') meta.dwell = value;
    }
    if (waitingHeader) throw new Error('Relatório Presys: falta a tabela após RESULTS.');
    if (sections.length === 2 && sections.every(s => s.phase === 'unspecified') && asLeftCount === sections[1].points.length) {
      sections[0].phase = 'as_found'; sections[1].phase = 'as_left';
      sections.forEach(s => s.points.forEach(p => p.phase = s.phase));
      meta.warnings.push('CSV Presys: primeiro bloco interpretado como preliminar e segundo como final; quantidade AS LEFT conferida. Confira as fases na prévia.');
    } else if (asLeftCount != null && sections.some(s => s.phase === 'as_left') && sections.filter(s => s.phase === 'as_left').reduce((n,s) => n+s.points.length,0) !== asLeftCount) throw new Error('Relatório Presys: quantidade de pontos AS LEFT divergente.');
    if (sections.length === 2 && sections.every(s => s.phase === 'unspecified') && asLeftCount != null) throw new Error('Relatório Presys: não foi possível confirmar os blocos preliminar/final pela quantidade AS LEFT.');
    return finish(meta, sections, 'csv');
  }
  function parsePDF(pages) {
    const text = pages.map(p => p.text).join('\n');
    if (!/RELAT[ÓO]RIO DE CALIBRA[ÇC][ÃA]O/i.test(text) || !/PONTO\s+(?:ESPERADO)\s+OBTIDO\s+ERRO/i.test(text) || !/Aprovado\/Reprovado/i.test(text)) return null;
    const lines = text.split(/\r?\n/).map(clean).filter(Boolean), meta = {certificates:[],phaseDetails:{},warnings:[]}, sections=[];
    let active = null, currentPhase = 'unspecified', standardTable = false;
    for (let i=0;i<lines.length;i++) {
      const line=lines[i], columns=cells(line,/\t+| {2,}/);
      const isMetadata=/^(?:RELAT[ÓO]RIO DE CALIBRA[ÇC][ÃA]O|TAG:|N[ÚU]MERO DE S[ÉE]RIE:|FAIXA DE (?:SA[ÍI]DA|ENTRADA)|PADR[ÃA]O:)/i.test(line);
      if (isMetadata) active = null;
      if (/^RELAT[ÓO]RIO DE CALIBRA[ÇC][ÃA]O$/i.test(line) && !meta.taskName) meta.taskName=lines[i+1] || '';
      let m=line.match(/^TAG:\s*([^\t]+?)(?:\t|\s+MODELO:|$)/i);
      if(m){const tag=clean(m[1]);if(meta.tag && meta.tag!==tag)throw new Error('Relatório Presys: TAGs diferentes no mesmo arquivo.');meta.tag=tag;}
      const field=(label)=>{const cell=columns.find(c=>new RegExp('^'+label+'\\s*:', 'i').test(c));return cell?clean(cell.replace(new RegExp('^'+label+'\\s*:', 'i'),'')):'';};
      if(/^N[ÚU]MERO DE S[ÉE]RIE:/i.test(line))meta.serial=field('N[ÚU]MERO DE S[ÉE]RIE');
      if(/^TAG:/i.test(line))meta.model=field('MODELO');
      if(/^N[ÚU]MERO DE S[ÉE]RIE:/i.test(line))meta.manufacturer=field('FABRICANTE');
      m=line.match(/^FAIXA DE SA[ÍI]DA\s*:?[ \t]*(.*?)(?:\t|\s+ERRO M[ÁA]XIMO|$)/i);if(m)meta.outputRange=clean(m[1]);
      m=line.match(/^FAIXA DE ENTRADA\s*:\s*(.*)$/i);if(m)meta.inputRange=clean(m[1]) || lines[i+1];
      m=line.match(/ERRO M[ÁA]XIMO\s*[:=]\s*(.+)$/i);if(m)meta.accuracy=clean(m[1]);
      if(/^FABRICANTE\s+N[ÚU]M\./i.test(line)){standardTable=true;continue;}
      if(standardTable && columns.length===5 && /\(EL\)|\(TP\)/i.test(columns[4])){
        meta.referenceManufacturer=columns[0];meta.referenceSerial=columns[1];meta.referenceModel=columns[2];
        meta.certificates.push({kind:/\(EL\)/i.test(columns[4])?'EL':'TP',number:clean(columns[4].replace(/\s*\((?:EL|TP)\)/i,'')),dueDate:date(columns[3])});continue;
      }
      if(/^Calibra[çc][ãa]o (preliminar|final) realizada por:/i.test(line)){
        standardTable=false;active=null;currentPhase=phase(line);
        m=line.match(/realizada por:\s*(.*?)\s+DATA\s+(\d{1,2}\/\d{1,2}\/\d{2,4})/i);
        if(!m)throw new Error('Relatório Presys: data/responsável da fase não reconhecidos.');
        meta.phaseDetails[currentPhase]={date:date(m[2]),technician:clean(m[1])};continue;
      }
      if(/^PONTO\s+ESPERADO\s+OBTIDO\s+ERRO/i.test(line)) {active={phase:currentPhase,points:[]};sections.push(active);continue;}
      if(/^DOCUMENTO GERADO EM:/i.test(line)){active=null;const d=lines[i+1].match(/^\d{1,2}\/\d{1,2}\/\d{2,4}$/);if(d)meta.emittedDate=date(d[0]);continue;}
      if (isMetadata) continue;
      if(active && !/^(?:p[áa]gina|page)\b/i.test(line)) {
        // Somente as colunas completas do resultado são aceitas; falhas não somem da importação.
        const measurement=columns.slice(0,4).map(c=>c.match(/^([+−\-]?(?:\d+(?:[.,]\d+)?|[.,]\d+))\s*(°?\s*[CF]|K|mA)$/i));
        if(columns.length!==6 || measurement.some(x=>!x) || !/^[+−\-]?(?:\d+(?:[.,]\d+)?|[.,]\d+)\s*%$/.test(columns[4])) throw new Error('Relatório Presys: linha da tabela não reconhecida: '+line);
        if(unit(measurement[0][2])!==unit(measurement[1][2]) || unit(measurement[2][2])!==unit(measurement[3][2]))throw new Error('Relatório Presys: unidades inconsistentes na linha.');
        active.points.push(makePoint({nominal:measurement[0][1],ref:measurement[1][1],measured:measurement[2][1],error:measurement[3][1],percent:columns[4].replace(/%$/,''),referenceUnit:measurement[1][2],measuredUnit:measurement[2][2],status:columns[5]},active.phase));
      }
    }
    const last=meta.phaseDetails.as_left || meta.phaseDetails.as_found;
    if(last){meta.date=last.date;meta.technician=last.technician;}
    return finish(meta,sections,'pdf');
  }
  function asImport(result, file) {
    result.session.meta.source=file.name;
    return {kind:'session',session:result.session,points:result.session.points,metadata:result.metadata,sections:result.sections,fileName:file.name,file};
  }
  global.TAPresys={parseCSV,parsePDF,asImport};
})(window);
