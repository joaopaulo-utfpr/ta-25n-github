/* Formulários e ferramentas do manual; usam a mesma base de aferições do app. */
(function (global) {
  'use strict';
  const C = global.TACore, M = global.TAManual, Store = global.TASeriesStore, esc = C.escapeHTML;
  const phases = { unspecified: 'Não informada', as_found: 'Antes do ajuste (As Found)', as_left: 'Após ajuste (As Left)' };
  const $ = (s, root) => (root || document).querySelector(s);
  function input(prefix, key, label, value, type) {
    return '<label class="field"><span>' + esc(label) + '</span><input data-m-field="' + key + '" id="' + prefix + '-' + key.replace(/\./g, '-') + '" type="' + (type || 'text') + '" value="' + esc(value == null ? '' : value) + '"></label>';
  }
  function select(prefix, key, label, value, options) {
    return '<label class="field"><span>' + esc(label) + '</span><select data-m-field="' + key + '" id="' + prefix + '-' + key.replace(/\./g, '-') + '">' + Object.entries(options).map(([v,l]) => '<option value="' + esc(v) + '"' + (String(value) === v ? ' selected' : '') + '>' + esc(l) + '</option>').join('') + '</select></label>';
  }
  function componentRow(item, unit) {
    item = item || { source: '', value: '', unit, distribution: 'rectangular', divisor: 2, evidence: '' };
    return '<tr data-component>' + ['source','value','unit'].map(key=>'<td><input data-component-field="'+key+'" aria-label="'+({source:'Componente',value:'Valor',unit:'Unidade'})[key]+'" value="'+esc(item[key])+'"></td>').join('') +
      '<td><select data-component-field="distribution" aria-label="Distribuição">' + Object.entries({rectangular:'Retangular: meia amplitude',resolution:'Resolução: incremento',expanded:'Expandida: U/k',standard:'Incerteza padrão'}).map(([v,l])=>'<option value="'+v+'"'+(v===item.distribution?' selected':'')+'>'+l+'</option>').join('')+'</select></td>' +
      '<td><input data-component-field="divisor" aria-label="Fator k" value="'+esc(item.divisor || 2)+'"></td><td><input data-component-field="evidence" aria-label="Origem e justificativa" value="'+esc(item.evidence || '')+'"></td><td><button type="button" class="btn btn-ghost" data-remove-component>Remover</button></td></tr>';
  }
  function configHTML(prefix, raw) {
    const s=C.normalizeSession(raw), get=key=>C.getPath(s,key);
    const i=(k,l,t)=>input(prefix,k,l,get(k),t), sel=(k,l,o)=>select(prefix,k,l,get(k),o);
    return '<div data-manual-config="'+prefix+'">' +
      '<details class="advanced-panel" open><summary class="ta-help-summary"><span>Tarefa, fases e sinais</span><button type="button" class="ta-help-button" data-help-topic="task" aria-label="Ajuda: tarefa, fases e sinais" aria-haspopup="dialog" aria-controls="ta-help-dialog" title="Ajuda: tarefa, fases e sinais">?</button></summary><div class="form-grid cols-4">' +
      sel('task.uncertaintyStatus','Incerteza',{declared:'Declarada nos componentes',unknown:'Não informada'}) + i('task.createdDate','Tarefa criada em','date') + i('task.inputRange','Faixa de entrada original') + i('task.outputRange','Faixa de saída original') + i('task.sensor','Sensor original') + i('task.stabilizationSeconds','Estabilização (s)') + i('task.scanny','Scanny') + i('task.pdf','PDF') + i('task.v','V') + i('task.id','Identificação da tarefa') + sel('task.selectedPhase','Fase analisada',{auto:'Automática: final, quando disponível',...phases}) +
      sel('measurement.mode','Leitura encontrada',{direct:'Mesma unidade da referência',linear:'Sinal linear, ex.: 4–20 mA',temperature:'Temperatura em outra unidade'}) +
      sel('measurement.signalUnit','Unidade do sinal',{'mA':'mA','°C':'°C','°F':'°F','K':'K'}) + i('measurement.signalMin','Sinal na temperatura mínima') + i('measurement.signalMax','Sinal na temperatura máxima') +
      i('tolerance.fullScale','Base do fundo de escala (unidade da análise)') + '</div><p>O desvio é encontrado − esperado, convertido para a unidade do ensaio. Esperado vazio usa a referência ou sua conversão linear. Tolerância e componentes básicos de incerteza usam a unidade do ensaio.</p></details>' +
      '<details class="advanced-panel"><summary class="ta-help-summary"><span>Padrão, certificado e entrada elétrica</span><button type="button" class="ta-help-button" data-help-topic="standard" aria-label="Ajuda: padrão, certificado e entrada elétrica" aria-haspopup="dialog" aria-controls="ta-help-dialog" title="Ajuda: padrão, certificado e entrada elétrica">?</button></summary><div class="form-grid cols-4">' +
      i('standard.id','Identificação do padrão') + i('standard.certificate','Certificado do padrão') +
      sel('standard.reference','Referência de controle',{internal:'Interna',external:'Sonda externa',external_std:'Termômetro padrão externo'}) +
      i('standard.uncertainty','U do padrão (unidade do ensaio)') + i('standard.k','k do padrão') +
      sel('standard.curve','Curva',{table:'Tabela / leitura pronta',CVD:'Callendar–Van Dusen'}) +
      i('standard.r0','R0 (Ω)') + i('standard.a','Coeficiente A') + i('standard.b','Coeficiente B') + i('standard.c','Coeficiente C') +
      i('standard.low','Faixa inferior do padrão (°C)') + i('standard.high','Faixa superior do padrão (°C)') +
      i('standard.calibrationDate','Calibrado em','date') + i('standard.dueDate','Próxima calibração definida pelo laboratório','date') +
      sel('input.kind','Entrada',{RTD:'RTD',TC:'Termopar',mA:'Corrente',mV:'Tensão',OHM:'Resistência',NONE:'Leitura manual'}) +
      i('input.subtype','Tipo: Pt-100, K, J…') + sel('input.wires','Ligação RTD',{2:'2 fios',3:'3 fios',4:'4 fios'}) +
      sel('input.scale','Escala de temperatura',{'ITS-90':'ITS-90','IPTS-68':'IPTS-68'}) + sel('input.cjc','Junta fria',{internal:'Interna',manual:'Manual'}) + i('input.cjcValue','Junta fria manual (°C)') +
      '</div><div class="toolbar-group"><button type="button" class="btn btn-ghost" data-standard-save>Salvar padrão no cadastro</button><button type="button" class="btn btn-ghost" data-standard-list>Carregar padrão cadastrado</button><select data-standard-select aria-label="Padrões cadastrados"><option value="">Selecione um padrão</option></select><button type="button" class="btn btn-ghost" data-standard-apply>Aplicar padrão</button><button type="button" class="btn btn-ghost" data-standard-delete>Excluir padrão do cadastro</button></div><p>Coeficientes e faixas são rastreabilidade do padrão; não há ajuste do calibrador nem conversão de resistência sem método validado.</p></details>' +
      '<details class="advanced-panel"><summary class="ta-help-summary"><span>Orçamento de incerteza e justificativas</span><button type="button" class="ta-help-button" data-help-topic="uncertainty" aria-label="Ajuda: orçamento de incerteza e justificativas" aria-haspopup="dialog" aria-controls="ta-help-dialog" title="Ajuda: orçamento de incerteza e justificativas">?</button></summary><div class="form-grid cols-4">' +
      i('uncertainty.resolution','Resolução do instrumento (incremento)') + i('uncertainty.stability','Estabilidade do bloco (meia amplitude)') + i('uncertainty.repeatability','Repetitividade manual (u padrão)') +
      sel('uncertainty.useAutoRepeatability','Repetitividade',{true:'Calcular das repetições',false:'Usar valor manual'}) +
      '</div><p>Adicione somente componentes aplicáveis, sem duplicar efeitos já incluídos no certificado. Uniformidade axial/radial e junta fria não são somadas automaticamente. Cada valor deve ter origem e justificativa.</p><div class="table-wrap"><table class="data-table manual-components"><thead><tr><th>Componente</th><th>Valor</th><th>Unidade</th><th>Distribuição</th><th>k (U/k)</th><th>Origem / justificativa</th><th></th></tr></thead><tbody data-components>'+s.uncertainty.components.map(c=>componentRow(c,s.instrument.unit)).join('')+'</tbody></table></div><button type="button" class="btn btn-ghost" data-add-component>Adicionar componente</button></details></div>';
  }
  const numeric = new Set(['measurement.signalMin','measurement.signalMax','tolerance.fullScale','standard.uncertainty','standard.k','standard.r0','standard.a','standard.b','standard.c','standard.low','standard.high','input.wires','input.cjcValue','uncertainty.resolution','uncertainty.stability','uncertainty.repeatability']);
  function collect(root, raw) {
    const s=C.normalizeSession(raw);
    if(!root) return s;
    root.querySelectorAll('[data-m-field]').forEach(el=>{
      const key=el.dataset.mField; let value=el.value.trim();
      if(numeric.has(key) && value !== '') { value=MValue(value,key); }
      if(key==='uncertainty.useAutoRepeatability') value=value==='true';
      C.setPath(s,key,value);
    });
    s.uncertainty.components=Array.from(root.querySelectorAll('[data-component]')).map(row=>{
      const item={}; row.querySelectorAll('[data-component-field]').forEach(el=>item[el.dataset.componentField]=el.value.trim());
      item.value=MValue(item.value,'Componente'); if(item.distribution==='expanded') item.divisor=MValue(item.divisor,'k'); return item;
    });
    if(s.measurement.mode==='direct') s.measurement.signalUnit=s.instrument.unit;
    ['standard.uncertainty','uncertainty.resolution','uncertainty.stability','uncertainty.repeatability'].forEach(key=>{
      const n=C.toNumber(C.getPath(s,key));if(!Number.isFinite(n) || n<0) throw new Error(key+': informe um valor maior ou igual a zero.');
    });
    if(!(C.toNumber(s.standard.k)>0)) throw new Error('O fator k do padrão deve ser positivo.');
    if(s.measurement.mode==='linear') {
      if(s.measurement.signalMin===s.measurement.signalMax || !Number.isFinite(C.toNumber(s.measurement.signalMin)) || !Number.isFinite(C.toNumber(s.measurement.signalMax))) throw new Error('Defina os dois extremos distintos do sinal linear.');
      if(!s.measurement.signalUnit) throw new Error('Informe a unidade do sinal.');
    }
    M.validateStandard(s.standard);
    if(s.input.cjc==='manual' && s.input.kind==='TC' && !Number.isFinite(C.toNumber(s.input.cjcValue))) throw new Error('Informe a temperatura da junta fria manual.');
    if(s.tolerance.mode==='percent_full_scale' && !(C.toNumber(s.tolerance.fullScale)>0)) throw new Error('Informe a base positiva do fundo de escala.');
    return s;
  }
  function MValue(value,label) { const n=C.toNumber(value); if(!Number.isFinite(n)) throw new Error(label+': valor numérico inválido.'); return n; }
  function messages(html, text, error) { html.textContent=text; html.setAttribute('role',error?'alert':'status'); }
  function summaryHTML(record, metrics) {
    const s=C.normalizeSession(record);
    return '<div class="report-section"><h2>Configuração, fases e rastreabilidade</h2><p>Tarefa '+esc(s.task.id || 'não informada')+' · fase analisada: '+esc(phases[metrics.selectedPhase] || metrics.selectedPhase)+' · modo: '+esc(s.measurement.mode)+'</p>' +
      '<p>Criação da tarefa: '+esc(C.formatDate(s.task.createdDate))+' · execução: '+esc(C.formatDate(s.environment.date))+' · entrada: '+esc(s.task.inputRange)+' · saída: '+esc(s.task.outputRange)+' · sensor: '+esc(s.task.sensor)+' · estabilização: '+esc(s.task.stabilizationSeconds)+' s · Scanny '+esc(s.task.scanny)+' · PDF '+esc(s.task.pdf)+' · V '+esc(s.task.v)+'</p>' + '<p>Padrão '+esc(s.standard.id || 'não informado')+' · certificado '+esc(s.standard.certificate || 'não informado')+' · curva '+esc(s.standard.curve)+' · entrada '+esc(s.input.kind)+' '+esc(s.input.subtype)+' · '+esc(s.input.wires)+' fios · '+esc(s.input.scale)+' · CJC '+esc(s.input.cjc)+'</p>' +
      (s.standard.curve==='CVD'?'<p>CVD: R0='+esc(s.standard.r0)+' Ω; A='+esc(s.standard.a)+'; B='+esc(s.standard.b)+'; C='+esc(s.standard.c)+'; faixa '+esc(s.standard.low)+'…'+esc(s.standard.high)+' °C.</p>':'')+
      nativeSummaryHTML(s)+
      '<ul>'+(metrics.warnings || []).map(w=>'<li>'+esc(w)+'</li>').join('')+'</ul>'+
      '<div class="table-wrap"><table class="report-table"><thead><tr><th>Fase</th><th>Pontos</th><th>Maior |erro|</th><th>Resultado</th></tr></thead><tbody>'+Object.entries(metrics.phaseResults).map(([phase,x])=>'<tr><td>'+esc(phases[phase] || phase)+'</td><td>'+x.n+'</td><td>'+esc(C.fmt(Math.abs(x.maxError),3,s.instrument.unit))+'</td><td>'+esc(x.conformity)+'</td></tr>').join('')+'</tbody></table></div>'+
      '<p>Revisões: '+s.audit.length+'. Última: '+esc(s.audit.length?s.audit[s.audit.length-1].at:'registro original')+'.</p></div>';
  }
  function nativeSummaryHTML(s) {
    if (!s.task.importFormat) return '';
    const details=Object.entries(s.task.phaseDetails || {}).map(([key,value])=>'<li>'+esc(phases[key])+' · '+esc(C.formatDate(value.date))+' · '+esc(value.technician || 'Responsável não informado')+'</li>').join('');
    return '<p>Critério original: '+esc(s.task.originalAccuracy)+' · documento de origem gerado em: '+esc(C.formatDate(s.task.emittedDate))+'</p>'+
      '<p>Padrão de origem: '+esc(s.origin.equipment)+' · série: '+esc(s.origin.serial)+' · faixa declarada: '+esc(s.task.referenceRange || 'Não informada')+'</p>'+
      '<ul>'+(s.standard.certificates || []).map(c=>'<li>Certificado '+esc(c.kind === 'EL' ? 'elétrico' : 'de temperatura')+': '+esc(c.number)+' · próxima calibração: '+esc(C.formatDate(c.dueDate))+'</li>').join('')+details+'</ul>';
  }
  function originalStatusHTML(value) {
    const status=String(value || '').trim().toUpperCase();
    if (!status || status === '—') return '<span class="muted">—</span>';
    return status === 'PASS' ? '<strong class="text-pass">Conforme</strong>' : '<strong class="text-fail">Não conforme</strong>';
  }
  function nativeProvenanceHTML(metrics, allPhases) {
    const s=metrics.session, unit=s.instrument.unit;
    const rows=allPhases ? Array.from(new Set(s.points.map(p=>p.phase))).flatMap(ph=>{const copy=C.clone(s);copy.task.selectedPhase=ph;return C.evaluate(copy).points;}) : metrics.points;
    const sourceById=new Map(s.points.map(p=>[p.id,p]));
    const precision=p=>Math.max(3,Number((sourceById.get(p.id) || {}).outputDecimals) || 2);
    const different=(a,b)=>Number.isFinite(a) && Number.isFinite(b) && Math.abs(a-b)>1e-10*Math.max(1,Math.abs(a),Math.abs(b));
    const nativeSignal=p=>p.signalUnit && p.signalUnit!==unit;
    const hasNominal=rows.some(p=>different(C.toNumber(p.nominal),p.ref));
    const hasOriginalError=rows.some(p=>{
      const original=C.toNumber(p.originalError);
      const decimals=Number((sourceById.get(p.id) || {}).outputDecimals);
      const rounding=.5*Math.pow(10,-(Number.isInteger(decimals) && decimals>=0 ? decimals : 2));
      return Number.isFinite(original) && (nativeSignal(p) || Math.abs(original-p.error)>rounding+1e-10);
    });
    const hasOriginalResult=rows.some(p=>p.originalStatus && !((p.originalStatus==='PASS' && p.status==='pass') || (p.originalStatus==='FAIL' && p.status==='fail')));
    const hasNativeSignal=rows.some(nativeSignal);
    const resultHTML=p=>p.status==='pass' ? '<strong class="text-pass">Conforme</strong>' : p.status==='fail' ? '<strong class="text-fail">Não conforme</strong>' : p.status==='warn' ? '<strong>Atenção</strong>' : '<span class="muted">Inconclusivo</span>';
    const text=value=>esc(value);
    const columns=[
      {label:'Ponto',value:(p,i)=>text(i+1)},
      {label:'Fase',value:p=>text(phases[p.phase] || p.phase)}
    ];
    if(hasNominal) columns.push({label:'Nominal',value:p=>text(C.fmt(C.toNumber(p.nominal),precision(p),unit))});
    columns.push(
      {label:'Referência',value:p=>text(C.fmt(p.ref,precision(p),unit))},
      {label:'Encontrado',value:p=>text(C.fmt(p.measured,precision(p),unit))},
      {label:'Erro',value:p=>text(C.fmtSigned(p.error,precision(p),unit))}
    );
    if(hasNativeSignal) columns.push(
      {label:'Sinal esperado',value:p=>text(C.fmt(p.rawExpected,precision(p),p.signalUnit))},
      {label:'Sinal obtido',value:p=>text(C.fmt(p.rawMeasured,precision(p),p.signalUnit))}
    );
    if(hasOriginalError) columns.push({label:'Erro original',value:p=>text(C.fmtSigned(C.toNumber(p.originalError),precision(p),p.signalUnit))});
    columns.push(
      {label:'Erro original (%)',value:p=>text(C.fmtSigned(C.toNumber(p.originalErrorPercent),3,'%'))},
      {label:'Tolerância',value:p=>text(C.fmt(p.tolerance,precision(p),unit))},
      {label:'Resultado',value:resultHTML}
    );
    if(hasOriginalResult) columns.push({label:'Resultado original',value:p=>originalStatusHTML(p.originalStatus)});
    return '<div class="report-section"><h2>Resultados por fase</h2><p>Referência, leitura e erro na unidade do ensaio. O resultado segue os critérios atuais do LAB. Nominal, erro original e resultado original são exibidos separadamente somente quando diferem dos valores apresentados.</p><div class="table-wrap"><table class="report-table"><thead><tr>'+columns.map(c=>'<th class="center">'+esc(c.label)+'</th>').join('')+'</tr></thead><tbody>'+rows.map((p,i)=>'<tr>'+columns.map(c=>'<td class="center">'+c.value(p,i)+'</td>').join('')+'</tr>').join('')+'</tbody></table></div></div>';
  }

  function provenanceHTML(metrics, allPhases) {
    if (metrics.session.task.importFormat) return nativeProvenanceHTML(metrics, allPhases);
    return '<div class="table-wrap"><table class="data-table"><thead><tr><th class="center" scope="col">Ponto</th><th class="center">Fase</th><th class="center">Nominal</th><th class="center">Ref. corrigida</th><th class="center">Erro original</th><th class="center">Crit. aceit.</th><th class="center">Sinal medido</th><th class="center">Sinal esperado</th><th class="center">Erro do sinal</th></tr></thead><tbody>'+metrics.points.map((p,index)=>'<tr><td class="center">'+(index+1)+'</td><td class="center">'+esc(phases[p.phase] || p.phase)+'</td><td class="center">'+esc(C.fmt(C.toNumber(p.nominal),4))+'</td><td class="center">'+esc(C.fmt(p.reference,4))+'</td><td class="center">'+esc(C.fmt(C.toNumber(p.originalError),4))+'</td><td class="center">'+esc(C.fmt(p.tolerance,4))+'</td><td class="center">'+esc(C.fmt(p.rawMeasured,4,p.signalUnit))+'</td><td class="center">'+esc(C.fmt(p.rawExpected,4,p.signalUnit))+'</td><td class="center">'+esc(C.fmtSigned(p.signalError,4,p.signalUnit))+'</td></tr>').join('')+'</tbody></table></div>';
  }
  function pointFields(point,index,official) {
    return ['nominal','originalError'].map(k=>'<td><input aria-label="'+({nominal:'Nominal',pointTolerance:'Critério por ponto',originalError:'Erro original'})[k]+'" title="'+k+'"'+(official && k === 'originalError' ? ' readonly' : '')+' data-point-field="'+k+'" value="'+esc(point[k] == null ? '' : point[k])+'"></td>').join('') + '<td><select data-point-field="phase">'+Object.entries(phases).map(([v,l])=>'<option value="'+v+'"'+((point.phase || 'unspecified')===v?' selected':'')+'>'+l+'</option>').join('')+'</select></td>' + (official ? '<td>'+esc(C.fmt(C.toNumber(point.originalErrorPercent),3,'%'))+'</td><td>'+originalStatusHTML(point.originalStatus)+'</td>' : '');
  }
  function bindConfig() {
    document.addEventListener('click',async event=>{
      const root=event.target.closest('[data-manual-config]'); if(!root) return;
      try {
        if(event.target.closest('[data-add-component]')) { $('[data-components]',root).insertAdjacentHTML('beforeend',componentRow(null,'°C')); return; }
        if(event.target.closest('[data-remove-component]')) { event.target.closest('tr').remove();return; }
        if(event.target.closest('[data-standard-save]')) {
          const s=collect(root,global.TALab.active() || C.defaultSession()).standard;
          if(!s.id || !s.certificate) throw new Error('Identificação e certificado são obrigatórios no cadastro de padrão.');
          M.validateStandard(s); await Store.put('standards',{...s,id:s.id,updatedAt:C.nowISO()}); alert('Padrão salvo.');
        }
        if(event.target.closest('[data-standard-list]')) {
          const items=await Store.list('standards'); $('[data-standard-select]',root).innerHTML='<option value="">Selecione um padrão</option>'+items.map(s=>'<option value="'+esc(s.id)+'">'+esc(s.id+' — '+s.certificate)+'</option>').join('');
        }
        if(event.target.closest('[data-standard-apply]')) {
          const s=await Store.get('standards',$('[data-standard-select]',root).value); if(!s) throw new Error('Selecione um padrão cadastrado.');
          root.querySelectorAll('[data-m-field^="standard."]').forEach(el=>{const v=s[el.dataset.mField.split('.')[1]];el.value=v==null?'':v;});
        }
        if(event.target.closest('[data-standard-delete]')) {
          const id=$('[data-standard-select]',root).value;if(!id) throw new Error('Selecione um padrão.');
          if(confirm('Excluir apenas o cadastro do padrão '+id+'? Ensaios anteriores serão preservados.')) { await Store.remove('standards',id);$('[data-standard-select]',root).value=''; }
        }
      } catch(error) {alert(error.message || 'Não foi possível concluir a operação.');}
    });
  }
  function toolsHTML() {
    return '<div class="page-intro"><div><span class="eyebrow">Recursos do manual TA</span><h2>Ferramentas do laboratório</h2><p>Consulte os arquivos disponibilizados pelo calibrador na rede.</p></div></div>' +
      '<div class="card"><h2>Consultar arquivos pela rede</h2><p>Informe o endereço da página de relatórios/data logger do calibrador. O acesso abre uma nova aba. Baixe o arquivo e importe-o pelo fluxo normal. O manual não documenta API de controle.</p>' +
      input('network', 'url', 'Endereço http(s) do calibrador', 'http://192.168.0.100') +
      '<button type="button" class="btn btn-primary" id="networkOpen">Abrir consulta de leitura</button><p id="networkStatus" aria-live="polite"></p></div>';
  }
  const field = id => $('#' + id);
  async function guarded(status, fn) {
    try { await fn(); }
    catch (error) { messages(status, error.message || 'Não foi possível abrir a consulta.', true); }
  }
  function bindTools() {
    field('view-laboratorio').innerHTML = toolsHTML();
    field('networkOpen').onclick = () => guarded(field('networkStatus'), () => {
      const url = new URL(field('network-url').value);
      if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
        throw new Error('Use um endereço http(s), sem credenciais embutidas.');
      }
      global.open(url.href, '_blank', 'noopener,noreferrer');
      messages(field('networkStatus'), 'Consulta aberta. Baixe o relatório ou CSV e use Importar relatórios.');
    });
  }
  global.TAManualUI={configHTML,collect,summaryHTML,provenanceHTML,pointFields,nativeSummaryHTML};
  document.addEventListener('DOMContentLoaded',()=>{bindConfig();bindTools();});
})(window);
