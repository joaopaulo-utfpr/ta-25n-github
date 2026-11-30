'use strict';
// Ponte de arquivos para TA-25N LAB. Uso em rede depende de instalação protegida pela TI.
const http = require('node:http');
const fs = require('node:fs/promises');
const path = require('node:path');
const { pipeline } = require('node:stream/promises');
const { createReadStream } = require('node:fs');

const root = path.resolve(process.env.TA25N_ROOT || path.join(__dirname, '..'));
const input = path.resolve(process.env.TA25N_ENTRADA || path.join(root, 'entrada'));
const host = process.env.TA25N_HOST || '127.0.0.1';
const port = Number(process.env.TA25N_PORT || 8765);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error('Porta inválida.');
const allowed = new Set(['.pdf', '.csv', '.txt', '.tsv', '.json']);
const mime = { '.html':'text/html; charset=utf-8', '.js':'application/javascript; charset=utf-8', '.css':'text/css; charset=utf-8', '.png':'image/png', '.svg':'image/svg+xml', '.ico':'image/x-icon', '.pdf':'application/pdf', '.csv':'text/csv; charset=utf-8', '.txt':'text/plain; charset=utf-8', '.tsv':'text/tab-separated-values; charset=utf-8', '.json':'application/json; charset=utf-8' };
async function safeFile(base, parts) {
  if (!parts.length || parts.some(p => !p || p === '.' || p === '..' || p.includes('\\') || p.startsWith('.'))) return null;
  const baseReal = await fs.realpath(base);
  const filename = await fs.realpath(path.join(baseReal, ...parts));
  const relative = path.relative(baseReal, filename);
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) return null;
  return (await fs.stat(filename)).isFile() ? filename : null;
}
async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  try {
    if (!['GET','HEAD'].includes(req.method)) { res.writeHead(405, {Allow:'GET, HEAD'}); return res.end(); }
    const raw = new URL(req.url, 'http://localhost').pathname;
    const parts = raw.split('/').filter(Boolean).map(decodeURIComponent);
    if (parts.join('/') === 'api/arquivos') {
      const entries = await fs.readdir(input, {withFileTypes:true});
      const files = [];
      for (const entry of entries) {
        if (!entry.isFile() || !allowed.has(path.extname(entry.name).toLowerCase())) continue;
        const stat = await fs.stat(path.join(input, entry.name));
        files.push({nome:entry.name,tamanho:stat.size,modificado:stat.mtimeMs/1000,tipo:path.extname(entry.name).toLowerCase()});
      }
      files.sort((a,b)=>b.modificado-a.modificado);
      const body = Buffer.from(JSON.stringify({ok:true,pasta:'entrada',arquivos:files}));
      res.writeHead(200, {'Content-Type':'application/json; charset=utf-8','Content-Length':body.length});
      return res.end(req.method === 'HEAD' ? undefined : body);
    }
    let base, names;
    if (parts[0] === 'entrada' && parts.length === 2 && allowed.has(path.extname(parts[1]).toLowerCase())) {base=input; names=parts.slice(1);}
    else if (parts.length === 0 || (parts.length === 1 && ['index.html','logo-ta25n.png'].includes(parts[0])) || (parts[0] === 'assets' && parts.length >= 2)) {base=root; names=parts.length ? parts : ['index.html'];}
    else {res.writeHead(404);return res.end('Não encontrado');}
    const filename=await safeFile(base,names);
    if (!filename || !mime[path.extname(filename).toLowerCase()]) {res.writeHead(404);return res.end('Não encontrado');}
    const stat=await fs.stat(filename);
    res.writeHead(200, {'Content-Type':mime[path.extname(filename).toLowerCase()],'Content-Length':stat.size});
    if(req.method==='HEAD')return res.end();
    await pipeline(createReadStream(filename),res);
  } catch(error) {
    if (!res.headersSent) res.writeHead(error instanceof URIError ? 400 : 404);
    if (!res.writableEnded) res.end('Arquivo indisponível');
  }
}
async function main() {
  await fs.mkdir(input,{recursive:true});
  http.createServer(handler).listen(port,host,()=>console.log(`TA-25N LAB: http://${host}:${port}/\nPasta de entrada: ${input}`));
}
if (require.main===module) main().catch(e=>{console.error(e.message);process.exitCode=1;});
module.exports={handler};
