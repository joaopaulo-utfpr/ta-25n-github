const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path'),assert=require('node:assert/strict');
const data=new Map();let abort=false;
const db={close(){},transaction(store,mode){const tx={error:null,abort(){tx.error=Error('aborted');queueMicrotask(()=>tx.onabort());}};const api={
 put(record){const r={result:record.id};queueMicrotask(()=>{if(abort){tx.error=Error('quota');tx.onabort();}else{data.set(store+':'+record.id,structuredClone(record));tx.oncomplete();}});return r;},
 get(id){const r={result:structuredClone(data.get(store+':'+id))};queueMicrotask(()=>tx.oncomplete());return r;},
 getAll(){const r={result:[...data.entries()].filter(([k])=>k.startsWith(store+':')).map(([,v])=>structuredClone(v))};queueMicrotask(()=>tx.oncomplete());return r;},
 delete(id){queueMicrotask(()=>{data.delete(store+':'+id);tx.oncomplete();});return {};}
 };tx.objectStore=()=>api;return tx;}};
const ctx=vm.createContext({indexedDB:{open(){const r={result:db};queueMicrotask(()=>r.onsuccess());return r;}}});ctx.window=ctx;
vm.runInContext(fs.readFileSync(path.join(__dirname,'../assets/js/manual-store.js'),'utf8'),ctx);
(async()=>{const S=ctx.TASeriesStore;const samples=Array.from({length:1501},(_,i)=>({time:i,values:[i,i+1]}));await S.put('series',{id:'s1',samples});const r=await S.get('series','s1');assert.equal(r.samples.length,1501);assert.equal(r.samples[1500].values[1],1501);console.log('OK série completa após gravação e reabertura simuladas');
abort=true;await assert.rejects(S.put('series',{id:'s1',samples:[]}),/quota/);assert.equal((await S.get('series','s1')).samples.length,1501);console.log('OK aborto não substitui série anterior');
abort=false;await S.put('standards',{id:'P1',certificate:'C1'});await S.put('thermostats',{id:'T1',cycles:[1,2,3]});assert.equal((await S.list('standards')).length,1);assert.equal((await S.get('thermostats','T1')).cycles.length,3);console.log('OK padrões e termostatos em armazenamentos independentes');
await S.remove('series','s1');assert.equal((await S.list('series')).length,0);console.log('OK exclusão transacional simulada');console.log('\n4 testes de armazenamento passaram.');})().catch(e=>{console.error(e);process.exitCode=1;});
