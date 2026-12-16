'use strict';

// 单进程房间服务。棋子真身、席位密钥和计时基准只保存在服务端。
const http = require('node:http');
const os = require('node:os');
const fs = require('node:fs/promises');
const path = require('node:path');
if (!globalThis.crypto) globalThis.crypto = require('node:crypto').webcrypto;
const { create, join, color, snapshot, timeout, act, newCode, remaining } = require('./game.js');

const TYPES = {
  html: 'text/html; charset=utf-8', css: 'text/css; charset=utf-8',
  js: 'text/javascript; charset=utf-8', mjs: 'text/javascript; charset=utf-8',
  json: 'application/json; charset=utf-8', webmanifest: 'application/manifest+json',
  svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg',
  webp: 'image/webp', avif: 'image/avif', ico: 'image/x-icon', gif: 'image/gif',
  ttf: 'font/ttf', woff: 'font/woff', woff2: 'font/woff2', otf: 'font/otf',
  mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg'
};
const PUBLIC = path.join(__dirname, 'public');
const LAN = /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/;
const DAY = 24 * 60 * 60_000;

function lanAddresses(interfaces = os.networkInterfaces()) {
  const found = [];
  for (const [name, list] of Object.entries(interfaces)) {
    const wireless = /wi-?fi|wlan|无线/i.test(name);
    const virtual = /vpn|virtual|hyper-v|vmware|docker|tailscale|wsl|tunnel|ikev2|vEthernet|虚拟/i.test(name);
    for (const a of list || []) {
      if (a.family !== 'IPv4' || a.internal || !LAN.test(a.address)) continue;
      found.push({ ip: a.address, score: virtual ? -1 : wireless ? 2 : 1 });
    }
  }
  return found.sort((a, b) => b.score - a.score).map(a => a.ip);
}

function inviteBase(req) {
  // 远程访问时由前端直接分享自己的域名，避免把服务器的内网地址泄露给访客。
  if (!/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(req.headers.host || '')) return '';
  if (!['::1', '127.0.0.1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress)) return '';
  const ip = lanAddresses()[0];
  return ip ? 'http://' + ip + ':' + req.socket.localPort : '';
}

function fail(status, message) {
  throw Object.assign(new Error(message), { status });
}
function json(res, status, value) {
  if (res.destroyed || res.writableEnded) return;
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(value));
}
async function readBody(req) {
  if (!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] || '')) fail(415, '请使用 JSON 请求。');
  if (Number(req.headers['content-length']) > 4096) fail(413, '请求过长。');
  const chunks = [];
  let length = 0;
  for await (const chunk of req) {
    length += chunk.length;
    if (length > 4096) fail(413, '请求过长。');
    chunks.push(chunk);
  }
  let data;
  try { data = JSON.parse(Buffer.concat(chunks).toString()); } catch {}
  if (!data || typeof data !== 'object' || Array.isArray(data)) fail(400, '请求格式错误。');
  return data;
}

async function staticFile(req, res, url) {
  let file;
  try { file = decodeURIComponent(url); } catch { fail(400, '地址格式错误。'); }
  if (file === '/') file = '/index.html';
  const parts = file.slice(1).split('/');
  if (!file.startsWith('/') || parts.some(p => !p || p.startsWith('.') || /[\\:\x00-\x1f]/.test(p))) {
    fail(404, '未找到文件。');
  }
  const ext = path.extname(file).slice(1).toLowerCase();
  if (!Object.hasOwn(TYPES, ext)) fail(404, '未找到文件。');
  const filename = ['/engine.js','/game.js'].includes(file) ? path.join(__dirname, file.slice(1)) : path.join(PUBLIC, ...parts);
  let data;
  try {
    if (!['/engine.js','/game.js'].includes(file)) {
      const actual = await fs.realpath(filename);
      if (!actual.startsWith(PUBLIC + path.sep)) fail(404, '未找到文件。');
    }
    data = await fs.readFile(filename);
  } catch { fail(404, '未找到文件。'); }
  res.writeHead(200, {
    'Content-Type': TYPES[ext], 'Content-Length': data.length,
    'Cache-Control': 'no-cache'
  });
  res.end(req.method === 'HEAD' ? undefined : data);
}

function createServer({ now = Date.now, pollMs = 12_000 } = {}) {
  const rooms = new Map();
  const limits = new Map();
  function limit(ip, route, time) {
    let stats = limits.get(ip);
    if (!stats || stats.start + 60_000 <= time) {
      stats = { start: time, all: 0, create: 0, join: 0 };
      limits.set(ip, stats);
    }
    if (++stats.all > 1800 || (route === 'create' && ++stats.create > 30) ||
        (route === 'join' && ++stats.join > 90)) fail(429, '请求过于频繁，请稍后再试。');
  }
  function reply(room, waiter, time) {
    clearTimeout(waiter.timer);
    room.polls.delete(waiter);
    const me = color(room, waiter.token);
    if (!rooms.has(room.code)) return json(waiter.res, 404, { error: '房间已关闭。' });
    if (!me) return json(waiter.res, 403, { error: '已退出房间。' });
    json(waiter.res, 200, { state: snapshot(room, me, time) });
  }
  function notify(room, time) {
    for (const waiter of room.polls) reply(room, waiter, time);
  }
  function checkTime(room, time) {
    if (timeout(room, time)) notify(room, time);
  }
  function watch(room, token, res, time) {
    if (room.polls.size >= 8) fail(429, '同时打开的页面过多，请关闭多余页面。');
    const waiter = { token, res };
    room.polls.add(waiter);
    const wait = room.minutes && room.status === 'playing'
      ? Math.min(pollMs, remaining(room, time)[room.turn]) : pollMs;
    waiter.timer = setTimeout(() => {
      const t = now();
      checkTime(room, t);
      if (room.polls.has(waiter)) reply(room, waiter, t);
    }, wait);
    res.once('close', () => {
      clearTimeout(waiter.timer);
      room.polls.delete(waiter);
    });
  }

  async function handle(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    res.setHeader('Content-Security-Policy', "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; script-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; object-src 'none'");
    const url = req.url.split('?')[0];
    if (url === '/api/info' && req.method === 'GET') return json(res, 200, { inviteBase: inviteBase(req) });
    if (!url.startsWith('/api/')) {
      if (!['GET', 'HEAD'].includes(req.method)) fail(405, '不支持的请求。');
      return staticFile(req, res, url);
    }
    const route = url.slice(5);
    if (!['state', 'action', 'create', 'join'].includes(route)) fail(404, '没有此接口。');
    if (req.method !== 'POST') fail(405, '请使用 POST 请求。');
    if (req.headers.origin) {
      let origin;
      try { origin = new URL(req.headers.origin); } catch {}
      if (!origin || origin.host !== req.headers.host?.toLowerCase() ||
          !['http:', 'https:'].includes(origin.protocol)) fail(403, '不允许跨站请求。');
    }
    limit(req.socket.remoteAddress, route, now());
    const body = await readBody(req);
    const time = now();
    if (route === 'create') {
      if (rooms.size >= 1000) fail(503, '房间已满，请稍后再试。');
      let code;
      do { code = newCode(); } while (rooms.has(code));
      const { room, me } = create(code, body, time);
      room.polls = new Set();
      rooms.set(code, room);
      return json(res, 200, { token: room[me].token, state: snapshot(room, me, time), inviteBase: inviteBase(req) });
    }

    const code = ['string', 'number'].includes(typeof body.code) ? String(body.code).trim() : '';
    const room = rooms.get(code);
    if (!room) fail(404, '房间不存在或已关闭。');
    if (route === 'join') {
      const me = join(room, body, time);
      notify(room, time);
      return json(res, 200, { token: room[me].token, state: snapshot(room, me, time), inviteBase: inviteBase(req) });
    }

    const me = color(room, body.token);
    if (!me) fail(403, '席位已失效，请重新加入。');
    room.seen = time;
    checkTime(room, time);
    if (route === 'state') {
      if (body.since === room.version) return watch(room, body.token, res, time);
      return json(res, 200, { state: snapshot(room, me, time) });
    }
    const current = act(room, me, body, time);
    if (!room.r && !room.b) rooms.delete(code);
    notify(room, time);
    json(res, 200, { state: snapshot(room, current, time) });
  }

  const server = http.createServer({ requestTimeout: 15_000, headersTimeout: 10_000 }, (req, res) => {
    handle(req, res).catch(err => {
      if (!err.status) console.error(err);
      json(res, err.status || 500, { error: err.status ? err.message : '服务器暂时不可用。' });
    });
  });
  const sweep = setInterval(() => {
    const time = now();
    for (const [ip, stats] of limits) if (time - stats.start >= 60_000) limits.delete(ip);
    for (const room of rooms.values()) {
      checkTime(room, time);
      const ttl = room.status === 'playing' ? DAY : 2 * 60 * 60_000;
      if (time - room.seen > ttl) {
        rooms.delete(room.code);
        notify(room, time);
      }
    }
  }, 60_000);
  sweep.unref();
  server.once('close', () => clearInterval(sweep));
  return server;
}

module.exports = { createServer, lanAddresses };
if (require.main === module) {
  const host = process.env.HOST || '0.0.0.0';
  const port = Number(process.env.PORT || 8787);
  const server = createServer();
  server.on('error', err => {
    console.error(err.code === 'EADDRINUSE' ? '端口已被占用，请检查是否已经启动，或更换 PORT。' : err.message);
    process.exitCode = 1;
  });
  server.listen(port, host, () => {
    const base = ip => 'http://' + ip + ':' + server.address().port;
    console.log('\n苏木棋社已启动');
    if (['0.0.0.0', '::', '127.0.0.1', 'localhost'].includes(host)) console.log('本机打开  ' + base('127.0.0.1'));
    const addresses = ['0.0.0.0', '::'].includes(host) ? lanAddresses() : [host];
    for (const ip of addresses) if (LAN.test(ip)) console.log('同网设备  ' + base(ip));
    console.log('保持窗口运行以便联机。按 Ctrl+C 关闭服务。\n');
  });
}
