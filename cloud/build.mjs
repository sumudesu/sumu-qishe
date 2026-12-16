// 从本地版共享源码生成包含全部静态资源的单文件 Worker。
import { readFileSync, readdirSync, mkdirSync, writeFileSync } from 'node:fs';
import { strict as assert } from 'node:assert';
const root = new URL('../', import.meta.url);
const file = name => new URL(name, root);
const read = name => readFileSync(file(name), 'utf8');
const types = {
  js: 'text/javascript; charset=utf-8', html: 'text/html; charset=utf-8', css: 'text/css; charset=utf-8',
  txt: 'text/plain; charset=utf-8', svg: 'image/svg+xml', webp: 'image/webp', woff2: 'font/woff2'
};
const files = {};
const client = readdirSync(file('public/')).map(name=>'public/'+name);
for (const path of ['engine.js','game.js', ...client]) {
  const name = path.split('/').at(-1);
  const mime = types[name.split('.').at(-1)];
  assert(mime, '未知资源类型 '+path);
  let data = readFileSync(file(path));
  if (name === 'think.js') {
    // 电脑计算在浏览器的 Web Worker 完成。打包依赖以减少移动网络请求。
    const worker = data.toString('utf8').replace("importScripts('/engine.js','/bot.js');",
      () => read('engine.js')+'\n'+read('public/bot.js'));
    assert(!worker.includes('importScripts('));
    data = Buffer.from(worker);
  }
  files['/'+name]=[mime, data.toString('base64')];
}
const wrap = (path, imports='') => '(function(){ const module={exports:{}};'+imports+'\n'+read(path)+'\nreturn module.exports; })();\n';
const out = 'const engine='+wrap('engine.js')+
  'const game='+wrap('game.js','const require=()=>engine;')+
  read('cloud/match.mjs').replace("import game from '../game.js';",'').replace('export async function handle','async function handle')+
  '\nconst assets='+JSON.stringify(files)+';\n'+read('cloud/web.mjs');
mkdirSync(file('dist/'),{recursive:true});
writeFileSync(file('dist/worker.mjs'),out);
const { default: app } = await import(file('dist/worker.mjs'));
const page = await app.fetch(new Request('https://localhost/'),{});
assert.equal(page.status,200);
assert((await page.text()).includes('苏木棋社'));
assert.equal((await app.fetch(new Request('https://localhost/api/info'),{})).status,200);
console.log('已生成 dist/worker.mjs');
