import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { handle } from '../cloud/match.mjs';
import { readFileSync } from 'node:fs';

let id = 0;
const host = 'https://sumu.example';
const classic = { mode: 'classic', side: 'r', name: '红方' };
const opening = { action: 'move', from: 54, to: 45 };

function fixture(t) {
  const ip = '192.0.2.' + (++id);
  const sqlite = new DatabaseSync(':memory:');
  t.after(() => sqlite.close());
  sqlite.exec(readFileSync(new URL('../cloud/schema.sql', import.meta.url), 'utf8'));
  const db = {
    prepare(sql) {
      const statement = sqlite.prepare(sql);
      return {
        bind(...args) {
          return {
            async first() { return statement.get(...args) || null; },
            async run() { return { meta: statement.run(...args) }; }
          };
        }
      };
    }
  };
  async function request(route, payload, headers = {}, method = 'POST') {
    const req = new Request(host + '/api/' + route, {
      method,
      headers: { 'cf-connecting-ip': ip, 'content-type': 'application/json', origin: host, ...headers },
      body: typeof payload === 'string' ? payload : JSON.stringify(payload)
    });
    const response = await handle(req, db);
    assert.equal(response.headers.get('Cache-Control'), 'no-store');
    const result = await response.json();
    assert.equal(result.poll, 1100);
    return { status: response.status, ...result };
  }
  async function play(options) {
    const red = await request('create', options);
    assert.equal(red.status, 200);
    const { code } = red.state;
    const black = await request('join', { code, name: '黑方' });
    assert.equal(black.status, 200);
    return { code, r: { code, token: red.token }, b: { code, token: black.token } };
  }
  return { request, sqlite, play };
}

test('创建、加入、同步和揭棋保密', async t => {
  const { request } = fixture(t);
  const info = await request('info', undefined, {}, 'GET');
  assert.deepEqual(info, { status: 200, inviteBase: '', poll: 1100 });
  const a = await request('create', { ...classic, mode: 'hidden' });
  assert.equal(a.inviteBase, '');
  assert.equal(a.state.status, 'waiting');
  assert.match(a.token, /^[a-f0-9]{48}$/);
  const { code } = a.state;
  assert.match(code, /^[1-9]\d{5}$/);
  const red = { code, token: a.token };
  const unchanged = await request('state', { ...red, since: 1 });
  assert.equal(unchanged.state, null);
  const b = await request('join', { code: Number(code), name: '黑方' });
  assert.equal(b.inviteBase, '');
  assert.equal(b.state.status, 'playing');
  assert.equal(b.state.me, 'b');
  assert.equal(JSON.stringify(b).includes(a.token), false);
  assert.equal(b.state.board.filter(p => p?.down && p.t === null).length, 30);
  assert.equal((await request('state', { code, token: 'invalid' })).status, 403);
  const joined = await request('state', { ...red, since: 1 });
  assert.equal(joined.state.version, 2);
  assert.equal(joined.state.players.b, '黑方');
  const moved = await request('action', { ...red, ...opening, version: 2 });
  assert.equal(moved.state.board[45].down, false);
  const sync = await request('state', { code, token: b.token, since: 2 });
  assert.deepEqual(sync.state.board, moved.state.board);
  assert.equal(sync.state.board.filter(p => p?.down && p.t === null).length, 29);
  assert.equal(sync.state.history.length, 1);
});

test('两个加入请求和两次提交竞争同一版本时只能成功一次', async t => {
  const { request, sqlite } = fixture(t);
  const red = await request('create', classic);
  const { code } = red.state;
  const joins = await Promise.all(['甲', '乙'].map(name => request('join', { code, name })));
  assert.deepEqual(joins.map(x => x.status).sort(), [200, 409]);
  const [black] = joins.filter(x => x.status === 200);
  const auth = { code, token: red.token };
  const moves = await Promise.all([54, 56].map(from =>
    request('action', { ...auth, action: 'move', from, to: from - 9, version: 2 })));
  assert.deepEqual(moves.map(x => x.status).sort(), [200, 409]);
  assert.equal(sqlite.prepare('SELECT version FROM game_rooms').get().version, 3);
  const sync = await request('state', { code, token: black.token });
  assert.equal(sync.state.history.length, 1);
  assert.equal(sync.state.players.b, black.state.players.b);
  assert.equal((await request('action', { ...auth, ...opening, version: 2 })).status, 409);
});

test('并发轮询只结算一次超时，超时后不可落子', async t => {
  const { request, sqlite, play } = fixture(t);
  const { r, b } = await play({ ...classic, minutes: 10 });
  sqlite.exec("UPDATE game_rooms SET body = json_set(body, '$.tick', 0)");
  const results = await Promise.all([r, b].map(a => request('state', { ...a, since: 2 })));
  for (const { state } of results) {
    assert.equal(state.winner, 'b');
    assert.equal(state.reason, '超时');
    assert.equal(state.version, 3);
    assert.equal(state.clocks.r, 0);
  }
  assert.equal((await request('action', { ...r, ...opening, version: 3 })).status, 409);
  assert.equal((await request('state', { ...b, since: 3 })).state, null);
});

test('悔棋、认输、换色再战和双方离开', async t => {
  const { request, sqlite, play } = fixture(t);
  const { r, b } = await play(classic);
  let version = 2;
  async function act(who, action, extra) {
    const value = await request('action', { ...who, version, action, ...extra });
    assert.equal(value.status, 200);
    assert.equal(value.state.version, ++version);
    return value.state;
  }
  await act(r, 'move', opening);
  await act(r, 'undo');
  assert.equal((await act(b, 'accept')).history.length, 0);
  await act(r, 'resign');
  await act(b, 'rematch');
  assert.equal((await act(r, 'rematch')).me, 'b');
  assert.equal((await act(b, 'leave')).winner, 'b');
  assert.equal((await request('state', b)).status, 403);
  await act(r, 'leave');
  assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM game_rooms').get().n, 0);
});

test('六小时过期，过期房不再可用，建房清理过期记录并原子限制容量', async t => {
  const { request, sqlite } = fixture(t);
  const now = Date.now();
  const match = await request('create', classic);
  const { expires } = sqlite.prepare('SELECT expires FROM game_rooms').get();
  assert.ok(expires >= now + 21_600_000 && expires <= Date.now() + 21_600_000);
  sqlite.exec('UPDATE game_rooms SET expires = 1');
  assert.equal((await request('join', { code: match.state.code })).status, 404);
  await request('create', classic);
  sqlite.exec('UPDATE game_rooms SET expires = 1');
  await request('create', classic);
  assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM game_rooms').get().n, 1);
  sqlite.exec(`WITH RECURSIVE seq(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM seq WHERE i<999)
               INSERT INTO game_rooms SELECT 'X'||i, 1, '{}', 9999999999999 FROM seq`);
  assert.equal((await request('create', classic)).status, 503);
  assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM game_rooms').get().n, 1000);
});

test('拦截跨站请求、无效格式、过长请求和频繁建房', async t => {
  const { request } = fixture(t);
  assert.equal((await request('create', classic, { origin: 'https://other.example' })).status, 403);
  assert.equal((await request('create', classic, { 'sec-fetch-site': 'cross-site' })).status, 403);
  assert.equal((await request('state', undefined, {}, 'GET')).status, 405);
  assert.equal((await request('state', {}, { 'content-type': 'text/plain' })).status, 415);
  assert.equal((await request('state', '[]')).status, 400);
  assert.equal((await request('state', '{')).status, 400);
  assert.equal((await request('state', '测'.repeat(1400))).status, 413);
  for (let i = 0; i < 12; i++) assert.equal((await request('create', classic)).status, 200);
  assert.equal((await request('create', classic)).status, 429);
});
