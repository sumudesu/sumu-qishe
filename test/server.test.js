'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { createServer, lanAddresses } = require('../server.js');
const game = require('../game.js');
const XQ = require('../engine.js');

async function fixture(t) {
  let time = 1_000_000;
  const server = createServer({ now: () => time, pollMs: 500 });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => {
    server.close();
    server.closeAllConnections();
  });
  const origin = 'http://127.0.0.1:' + server.address().port;
  async function send(api, data, expected = 200, headers = {}) {
    const response = await fetch(origin + '/api/' + api, {
      method: 'POST', headers: { origin, 'content-type': 'application/json', ...headers },
      body: JSON.stringify(data)
    });
    const body = await response.json();
    assert.equal(response.status, expected, body.error);
    if (expected !== 200) assert.ok(body.error && !body.state);
    return body;
  }
  async function pair(mode = 'classic', minutes = 0) {
    const host = await send('create', { mode, side: 'r', name: '红方', minutes });
    const code = host.state.code;
    const guest = await send('join', { code, name: '黑方' });
    const r = { code, token: host.token };
    const b = { code, token: guest.token };
    async function act(seat, version, action, attrs = {}, expected = 200) {
      return (await send('action', { ...seat, version, action, ...attrs }, expected)).state;
    }
    return { r, b, host, guest, act };
  }
  return { origin, send, pair, advance: ms => { time += ms; } };
}

test('优先选择无线局域网，静态资源只开放客户端目录和规则文件', async t => {
  const { origin, send } = await fixture(t);
  const nic = address => [{ address, family: 'IPv4', internal: false }];
  assert.deepEqual(lanAddresses({ VPN: nic('10.0.0.3'), wlan: nic('192.168.3.4'),
    Ethernet: nic('172.16.0.2'), other: nic('169.254.1.1') }),
  ['192.168.3.4', '172.16.0.2', '10.0.0.3']);
  const info = await (await fetch(origin + '/api/info')).json();
  assert.equal(typeof info.inviteBase, 'string');
  for (const file of ['/server.js', '/test/server.test.js', '/..%2fserver.js']) {
    assert.equal((await fetch(origin + file)).status, 404);
  }
  assert.equal((await fetch(origin + '/game.js')).status, 200);
  const engine = await fetch(origin + '/engine.js');
  assert.equal(engine.status, 200);
  assert.match(engine.headers.get('content-type'), /javascript/);
  assert.ok(engine.headers.get('content-security-policy'));
  await send('create', { mode: 'classic' }, 403, { origin: 'https://other.invalid' });
  await send('create', { mode: 'classic' }, 415, { 'content-type': 'text/plain' });
  await send('create', { mode: 'classic', name: '字'.repeat(4096) }, 413);
  await send('create', { mode: 'classic', minutes: -1 }, 400);
  await send('create', { mode: 'other' }, 400);
});

test('双方在同一版本上同时邀请再战，或同时离开结算页', async t => {
  const { pair, send } = await fixture(t);
  const { r, b, guest, act } = await pair();
  const end = await act(r, guest.state.version, 'resign');
  const games = await Promise.all([r,b].map(seat=>act(seat, end.version, 'rematch')));
  const latest = games.find(g=>g.status==='playing');
  assert.ok(latest);
  const again = await act(r, latest.version, 'resign');
  await Promise.all([r,b].map(seat=>act(seat, again.version, 'leave')));
  await send('state', r, 404);
});

test('电脑建房、手机加入，长轮询同步，重连保留席位，错误凭证及第三方入座被拒', async t => {
  const { send, advance } = await fixture(t);
  const host = await send('create', { mode: 'classic', side: 'b', minutes: 10, name: '松林' });
  const { code, version } = host.state;
  assert.match(code, /^[1-9]\d{5}$/);
  assert.equal(host.state.status, 'waiting');
  assert.equal(host.state.me, 'b');
  assert.deepEqual(host.state.players, { r: null, b: '松林' });
  const black = { code, token: host.token };
  await send('state', { code }, 403);
  await send('state', { code, token: 'bad' }, 403);
  await send('state', { code: '000000', token: host.token }, 404);
  await send('action', { ...black, version, action: 'resign' }, 409);
  advance(999_999);
  const waiting = send('state', { ...black, since: version });
  const guest = await send('join', { code, name: '山风' });
  const both = (await waiting).state;
  assert.equal(both.status, 'playing');
  assert.equal(both.version, version + 1);
  assert.deepEqual(both.players, { r: '山风', b: '松林' });
  assert.deepEqual(both.clocks, { r: 600_000, b: 600_000 });
  assert.equal(guest.state.me, 'r');
  assert.notEqual(guest.token, host.token);
  assert.deepEqual(guest.state, { ...both, me: 'r' });
  assert.ok(!JSON.stringify(both).includes(guest.token));
  assert.ok(!JSON.stringify(both).includes(host.token));
  assert.deepEqual((await send('state', black)).state, both);
  await send('join', { code, name: '旁观者' }, 409);
});

test('服务端验证回合和走法，并发或旧版本走棋只能成功一次', async t => {
  const { send, pair, origin } = await fixture(t);
  const { r, b, act } = await pair();
  await act(b, 2, 'move', { from: 27, to: 36 }, 409);
  await act(r, 2, 'move', { from: 27, to: 36 }, 400);
  await act(r, 2, 'move', { from: 54, to: 36 }, 400);
  await act(r, 2, 'move', { from: '54', to: 45 }, 400);
  const poll = send('state', { ...b, since: 2 });
  const result = await act(r, 2, 'move', { from: 54, to: 45 });
  await act(b, 2, 'move', { from: 27, to: 36 }, 409);
  assert.equal(result.version, 3);
  assert.equal(result.turn, 'b');
  assert.equal(result.history[0].text, '兵九进一');
  assert.deepEqual((await poll).state, { ...result, me: 'b' });
  assert.deepEqual((await send('state', r)).state, result);
  assert.deepEqual((await send('state', { ...r, since: 3 })).state, result);
  const copies = await Promise.all([27, 29].map(from => fetch(origin + '/api/action', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ ...b, version: 3, action: 'move', from, to: from + 9 })
  })));
  assert.deepEqual(copies.map(res => res.status).sort(), [200, 409]);
  assert.equal((await send('state', r)).state.history.length, 2);
});

test('揭棋双方看不到暗子，吃暗子只记“暗”，无悔棋', async t => {
  const { send, pair } = await fixture(t);
  const { host, guest, r, b, act } = await pair('hidden');
  for (const seat of [host, guest]) {
    const hidden = seat.state.board.filter(p => p?.down);
    assert.equal(hidden.length, 30);
    assert.ok(hidden.every(p => p.t === null));
    for (const key of ['keys', 'previous', 'r', 'b', 'tick']) assert.ok(!(key in seat.state));
  }
  const state = await act(r, 2, 'move', { from: 64, to: 1 });
  const entry = state.history[0];
  assert.equal(state.board[1].down, false);
  assert.equal(entry.capture, '暗');
  assert.equal(entry.reveal, XQ.name(state.board[1]));
  assert.equal(state.board.filter(p => p?.down).length, 28);
  assert.deepEqual((await send('state', b)).state.board, state.board);
  await act(r, 3, 'undo', {}, 409);
});

test('双方同意后悔棋，支持回退一手或两手，吃子恢复，耗时不返还', async t => {
  const { pair, advance } = await fixture(t);
  const { r, b, guest, act } = await pair('classic', 10);
  const start = guest.state.board;
  await act(r, 2, 'undo', {}, 409);
  advance(1234);
  await act(r, 2, 'move', { from: 64, to: 1 });
  await act(b, 3, 'undo', {}, 409);
  await act(r, 3, 'undo');
  await act(r, 4, 'accept', {}, 409);
  advance(789);
  const back = await act(b, 4, 'accept');
  assert.deepEqual(back.board, start);
  assert.equal(back.turn, 'r');
  assert.equal(back.history.length, 0);
  assert.deepEqual(back.clocks, { r: 600_000 - 1234, b: 600_000 - 789 });
  await act(r, 5, 'move', { from: 54, to: 45 });
  await act(b, 6, 'move', { from: 27, to: 36 });
  await act(r, 7, 'undo');
  const again = await act(b, 8, 'accept');
  assert.deepEqual(again.board, start);
  assert.equal(again.turn, 'r');
  assert.equal(again.history.length, 0);
});

test('提和、拒和、议和、再战换色、认输和退出', async t => {
  const { pair, send } = await fixture(t);
  const { r, b, act } = await pair();
  assert.deepEqual((await act(r, 2, 'draw')).offer, { type: 'draw', by: 'r' });
  assert.equal((await act(b, 3, 'decline')).offer, null);
  await act(b, 4, 'draw');
  const tie = await act(r, 5, 'accept');
  assert.equal(tie.status, 'ended');
  assert.equal(tie.winner, null);
  assert.equal(tie.reason, '双方议和');
  await act(r, 6, 'move', { from: 54, to: 45 }, 409);
  const ready = await act(r, 6, 'rematch');
  assert.deepEqual(ready.rematch, { r: true, b: false });
  const poll = send('state', { ...r, since: 7 });
  const next = await act(b, 7, 'rematch');
  assert.equal(next.status, 'playing');
  assert.equal(next.me, 'r');
  assert.equal((await poll).state.me, 'b');
  assert.deepEqual(next.players, { r: '黑方', b: '红方' });
  assert.equal(next.turn, 'r');
  const end = await act(b, 8, 'resign');
  assert.equal(end.winner, 'b');
  assert.equal(end.reason, '认输');
  await act(b, 9, 'leave');
  await send('state', b, 403);
  await act(r, 10, 'rematch', {}, 409);
  await act(r, 10, 'leave');
  await send('state', r, 404);
});

test('创建者取消房间，进行中的对局主动离开判负', async t => {
  const { pair, send } = await fixture(t);
  const host = await send('create', { mode: 'classic' });
  const { code, version } = host.state;
  await send('action', { code, token: host.token, version, action: 'leave' });
  await send('join', { code }, 404);
  const { b, r, act } = await pair();
  await act(r, 2, 'leave');
  const end = (await send('state', b)).state;
  assert.equal(end.winner, 'b');
  assert.equal(end.status, 'ended');
  assert.equal(end.players.r, null);
});

test('服务端判超时，重新连接不能重置计时', async t => {
  const { pair, send, advance } = await fixture(t);
  const { r, b, act } = await pair('classic', 10);
  advance(501);
  assert.deepEqual((await send('state', r)).state.clocks, { r: 599499, b: 600000 });
  await act(r, 2, 'move', { from: 54, to: 45 });
  advance(600_001);
  await act(b, 3, 'move', { from: 27, to: 36 }, 409);
  const state = (await send('state', r)).state;
  assert.equal(state.winner, 'r');
  assert.equal(state.reason, '超时');
  assert.equal(state.version, 4);
  assert.deepEqual(state.clocks, { r: 599499, b: 0 });
});

test('跨 JSON 保存和恢复棋局，三次重复自动和棋', () => {
  let { room } = game.create(game.newCode(), { mode: 'classic', side: 'r' }, 1000);
  const token = room.r.token;
  assert.equal(game.join(room, {}, 2000), 'b');
  for (let cycle = 0; cycle < 2; cycle++) {
    for (const [from, to] of [[82, 63], [1, 18], [63, 82], [18, 1]]) {
      room = JSON.parse(JSON.stringify(room));
      game.act(room, room.turn, { action: 'move', version: room.version, from, to }, 3000);
    }
  }
  assert.equal(game.color(room, token), 'r');
  assert.equal(room.status, 'ended');
  assert.equal(room.winner, null);
  assert.equal(room.reason, '三次重复局面');
});

test('将死与困毙均判无合法着法一方负', () => {
  for (const mate of [true, false]) {
    const { room } = game.create(game.newCode(), { mode: 'classic', side: 'r' }, 1000);
    game.join(room, {}, 2000);
    const board = room.board = Array(90).fill(null);
    board[84] = { c: 'r', t: 'K', mask: 'K', down: false };
    board[4] = { c: 'b', t: 'K', mask: 'K', down: false };
    board[mate ? 14 : 23] = { c: 'r', t: 'R', mask: 'R', down: false };
    board[mate ? 9 : 18] = { c: 'r', t: 'R', mask: 'R', down: false };
    room.keys = [XQ.key(board, 'r')];
    game.act(room, 'r', {
      action: 'move', version: room.version, from: mate ? 9 : 18, to: mate ? 0 : 9
    }, 3000);
    assert.equal(room.status, 'ended');
    assert.equal(room.winner, 'r');
    assert.equal(room.reason, mate ? '将死' : '困毙');
  }
});
