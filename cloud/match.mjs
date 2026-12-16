import game from '../game.js';

const LIFETIME = 6 * 60 * 60_000;
const MAX_BYTES = 4096;
const CONFLICT = '棋局已更新，请同步后重试。';
const GONE = '房间不存在或已关闭。';
const buckets = new Map();

function fail(status, message) {
  throw Object.assign(new Error(message), { status });
}

function reply(value, status = 200) {
  return Response.json({ ...value, poll: 1100 }, {
    status,
    headers: {
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Cross-Origin-Resource-Policy': 'same-origin',
      'Referrer-Policy': 'no-referrer'
    }
  });
}

// 仅在本 Worker 实例内做短时限流。跨实例的总容量保护由建房 SQL 负责。
function limit(headers, route, now) {
  const key = headers.get('cf-connecting-ip') || headers.get('oai-authenticated-user-id') || 'shared';
  let bucket = buckets.get(key);
  if (!bucket || bucket.until <= now) {
    if (buckets.size >= 2048) buckets.delete(buckets.keys().next().value);
    bucket = { until: now + 60_000, all: 0, create: 0, join: 0 };
    buckets.set(key, bucket);
  }
  if (++bucket.all > 1200 || (route === 'create' && ++bucket.create > 12) ||
      (route === 'join' && ++bucket.join > 40)) {
    fail(429, '请求过于频繁，请稍后再试。');
  }
}

async function payload(request) {
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type') || '')) {
    fail(415, '请使用 JSON 请求。');
  }
  if (Number(request.headers.get('content-length')) > MAX_BYTES) fail(413, '请求过长。');
  if (!request.body) fail(400, '请求格式错误。');
  const reader = request.body.getReader();
  const bytes = new Uint8Array(MAX_BYTES);
  let offset = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (offset + value.length > MAX_BYTES) {
      await reader.cancel();
      fail(413, '请求过长。');
    }
    bytes.set(value, offset);
    offset += value.length;
  }
  let data;
  try { data = JSON.parse(new TextDecoder().decode(bytes.subarray(0, offset))); }
  catch { fail(400, '请求格式错误。'); }
  if (!data || typeof data !== 'object' || Array.isArray(data)) fail(400, '请求格式错误。');
  return data;
}

function seated(room, me, now) {
  return reply({ token: room[me].token, state: game.snapshot(room, me, now), inviteBase: '' });
}

async function createRoom(db, body) {
  const now = Date.now();
  const { room, me } = game.create(game.newCode(), body, now);
  // 过期后即禁止重连；新建房间时利用 expires 索引批量清理。
  await db.prepare('DELETE FROM game_rooms WHERE expires <= ?').bind(now).run();
  for (let i = 0; i < 4; i++) {
    if (i) room.code = game.newCode();
    const inserted = await db.prepare(`
      INSERT OR IGNORE INTO game_rooms (code, version, body, expires)
      SELECT ?, ?, ?, ? WHERE (SELECT COUNT(*) FROM game_rooms) < 1000
    `).bind(room.code, room.version, JSON.stringify(room), now + LIFETIME).run();
    if (inserted.meta.changes === 1) return seated(room, me, now);
  }
  fail(503, '房间已满，请稍后再试。');
}

// version 防止并发写入丢失。校验旧 expires，避免覆盖已删除并重新分配的同号房间。
async function commit(db, old, room, now) {
  const statement = !room.r && !room.b
    ? db.prepare('DELETE FROM game_rooms WHERE code = ? AND version = ? AND expires = ?')
      .bind(room.code, old.version, old.expires)
    : db.prepare(`UPDATE game_rooms SET version = ?, body = ?, expires = ?
                  WHERE code = ? AND version = ? AND expires = ?`)
      .bind(room.version, JSON.stringify(room), now + LIFETIME, room.code, old.version, old.expires);
  return (await statement.run()).meta.changes === 1;
}

async function updateRoom(db, route, body) {
  const code = ['string', 'number'].includes(typeof body.code) ? String(body.code).trim() : '';
  if (!/^[1-9]\d{5}$/.test(code)) fail(404, GONE);
  for (let attempt = 0; attempt < 2; attempt++) {
    const row = await db.prepare('SELECT version, body, expires FROM game_rooms WHERE code = ?')
      .bind(code).first();
    const now = Date.now();
    if (!row) fail(404, GONE);
    if (row.expires <= now) {
      await db.prepare('DELETE FROM game_rooms WHERE code = ? AND expires <= ?').bind(code, now).run();
      fail(404, GONE);
    }
    const room = JSON.parse(row.body);
    if (route === 'join') {
      const me = game.join(room, body, now);
      if (!await commit(db, row, room, now)) fail(409, '房间已变更，请重新加入。');
      return seated(room, me, now);
    }
    const me = game.color(room, body.token);
    if (!me) fail(403, '席位已失效，请重新加入。');
    if (game.timeout(room, now)) {
      // 两方可能同时看到超时，只有一个请求写入终局；另一方重新读取。
      if (!await commit(db, row, room, now)) continue;
      if (route === 'action') fail(409, CONFLICT);
    }
    if (route === 'state') {
      const state = body.since === room.version ? null : game.snapshot(room, me, now);
      return reply({ state });
    }
    const current = game.act(room, me, body, now);
    if (!await commit(db, row, room, now)) {
      if (body.action === 'rematch' || body.action === 'leave') continue;
      fail(409, CONFLICT);
    }
    return reply({ state: game.snapshot(room, current, now) });
  }
  fail(409, CONFLICT);
}

export async function handle(request, db) {
  try {
    const url = new URL(request.url);
    const origin = request.headers.get('origin');
    const site = request.headers.get('sec-fetch-site');
    if ((origin !== null && origin !== url.origin) || site === 'cross-site' || site === 'same-site') {
      fail(403, '不允许跨站请求。');
    }
    if (url.pathname === '/api/info' && request.method === 'GET') return reply({ inviteBase: '' });
    const route = /^\/api\/(create|join|state|action)$/.exec(url.pathname)?.[1];
    if (!route) fail(404, '没有此接口。');
    if (request.method !== 'POST') fail(405, '请使用 POST 请求。');
    limit(request.headers, route, Date.now());
    const body = await payload(request);
    if (!db) fail(503, '联机服务暂时不可用。');
    return await (route === 'create' ? createRoom(db, body) : updateRoom(db, route, body));
  } catch (error) {
    if ([400, 403, 404, 405, 409, 413, 415, 429, 503].includes(error?.status)) {
      return reply({ error: error.message }, error.status);
    }
    return reply({ error: '服务器暂时不可用。' }, 500);
  }
}
