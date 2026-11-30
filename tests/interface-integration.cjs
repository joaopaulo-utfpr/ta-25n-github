/* Integração de controladores com DOM e IndexedDB simulados; sem navegador. */
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'..');let passed=0;
const nodes={};
function node(id){return nodes[id] || (nodes[id]={innerHTML:'',textContent:'',value:'',classList:{toggle(){},add(){},remove(){}},insertAdjacentHTML(_,html){this.innerHTML+=html;},querySelector(){return null;},querySelectorAll(){return [];}});}
const document={readyState:'loading',addEventListener(){},querySelector(s){return s.startsWith('#')?nodes[s.slice(1)] || null:null;},querySelectorAll(){return [];},getElementById(id){return nodes[id] || null;}};
const ctx=vm.createContext({console:{warn(){},error(){},log(){}},setTimeout,clearTimeout,URL,AbortController,document});ctx.window=ctx;ctx.addEventListener=()=>{};
let fail=false,serialized;
ctx.localStorage={getItem(){return null;},setItem(_,value){if(fail) throw Error('quota');serialized=value;}};
for(const f of ['core','manual-core','charts','manual-ui'])vm.runInContext(fs.readFileSync(path.join(root,'assets/js',f+'.js'),'utf8'),ctx);
let source=fs.readFileSync(path.join(root,'assets/js/app.js'),'utf8').replace("  if (document.readyState === 'loading')",`  window.integration={set(a,id){archive=a;activeRecordId=id;},renderReport,renderAnalysisResults};
  if (document.readyState === 'loading')`);
vm.runInContext(source,ctx);
const C=ctx.TACore,s=C.defaultSession();s.id='T-1';s.instrument.tag='TT-1';s.environment.date='2026-11-13';s.points=[{ref:50,measured:12.16,expected:12,phase:'as_left',cycle:1,repetition:1,source:{page:2,line:3}}];s.measurement={mode:'linear',signalUnit:'mA',signalMin:4,signalMax:20};s.instrument.rangeMax=100;
const archive={lab:{name:'Teste',logo:null},records:[s]};ctx.integration.set(archive,s.id);
function test(name,fn){fn();passed++;console.log('OK '+name);}
test('relatório completo inclui configuração e sinal bruto em mA',()=>{node('report-paper');ctx.integration.renderReport();const html=node('report-paper').innerHTML;assert.ok(html.includes('12,1600 mA'));assert.ok(html.includes('Após ajuste'));assert.ok(html.includes('Configuração, fases'));assert.ok(!html.includes('undefined'));});
test('configuração permanece na prévia de importação, sem seção removida da análise',()=>{const html=ctx.TAManualUI.configHTML('preview',s);assert.ok(html.includes('data-manual-config="preview"'));assert.ok(html.includes('Callendar'));assert.ok(html.includes('data-standard-save'));assert.ok(html.includes('data-add-component'));assert.ok(!fs.readFileSync(path.join(root,'index.html'),'utf8').includes('manualRecordConfig'));});
test('atualização de configuração persiste e mantém revisão anterior',()=>{const next=JSON.parse(JSON.stringify(s));next.measurement.signalMax=21;ctx.TALab.update(next,'Teste de revisão');const saved=JSON.parse(serialized).records[0];assert.equal(saved.measurement.signalMax,21);assert.equal(saved.audit.length,1);assert.equal(saved.audit[0].previous.measurement.signalMax,20);});
test('falha de persistência reverte configuração e não acrescenta revisão',()=>{const old=archive.records[0],next=JSON.parse(JSON.stringify(old));next.measurement.signalMax=22;fail=true;assert.throws(()=>ctx.TALab.update(next,'Falha simulada'),/restaurada/);assert.equal(archive.records[0],old);assert.equal(archive.records[0].audit.length,1);fail=false;});
test('formulário de configuração recusa fator k ausente',()=>{const record=C.normalizeSession(s);const fields=[{dataset:{mField:'standard.k'},value:''}];const root={querySelectorAll(selector){return selector==='[data-m-field]'?fields:[];}};assert.throws(()=>ctx.TAManualUI.collect(root,record),/positivo/);});
test('formulário mantém leitura linear e componentes explícitos',()=>{const record=C.normalizeSession(s);const root={querySelectorAll(){return [];}};const result=ctx.TAManualUI.collect(root,record);assert.equal(result.measurement.signalUnit,'mA');assert.equal(result.uncertainty.components.length,0);});
test('CSV antigo com campos auxiliares preserva fase e precisão',()=>{const table=C.parseTable('sep=;\nReferencia;Medido;Fase;Ciclo;Repeticao\n50;50,123456789;As Found;2;3');const points=C.rowsToPoints(table,table.mapping);assert.equal(points[0].measured,50.123456789);assert.equal(points[0].phase,'as_found');assert.ok(!('cycle' in points[0]));assert.ok(!('repetition' in points[0]));assert.ok(!('source' in points[0]));});
test('PDF aceita somente sufixos de unidade explicitamente reconhecidos',()=>{const sections=ctx.TAManual.reportSections([{page:1,text:'Ponto;Esperado;Obtido;Erro\n50 °C;12 mA;12.16 mA;0.16 mA'}]);assert.equal(sections[0].points[0].rawSignalUnit,'mA');assert.equal(sections[0].points[0].measured,12.16);assert.throws(()=>ctx.TAManual.reportSections([{page:1,text:'Ponto;Esperado;Obtido;Erro\n50;12;12abc;0'}]),/inválida/);});
test('unidades incompatíveis exigem configuração antes de analisar',()=>{const record=C.defaultSession();record.points=[{ref:50,measured:12,rawSignalUnit:'mA'}];assert.throws(()=>C.evaluate(record),/Configure/);});
console.log('\n'+passed+' testes de integração passaram.');
