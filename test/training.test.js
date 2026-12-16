'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { webcrypto } = require('node:crypto');
if (!globalThis.crypto) globalThis.crypto = webcrypto;
const core = require('../game.js');
const XQ = require('../engine.js');
const { start, snapshot, act, canUndo, setLevel } = require('../public/training.js');

const red = { from: 54, to: 45 };
const black = { from: 27, to: 36 };

test('浏览器按顺序加载 XQ、LocalGame 和 Training 后可直接开局', () => {
  const context = vm.createContext({ crypto: webcrypto });
  for (const script of ['../engine.js', '../game.js', '../public/training.js']) {
    vm.runInContext(fs.readFileSync(require.resolve(script), 'utf8'), context);
  }
  const training = context.Training;
  const g = training.start({ side: 'b', level: 2 });
  assert.equal(training.snapshot(g).players.r, '电脑·初级');
  assert.equal(training.act(g, 'bot', red).turn, 'b');
  assert.equal(training.setLevel(g, 3).players.r, '电脑·中级');
});

test('四档电脑、玩家执色、随机执色和难度校验', () => {
  for (const [i, title] of ['入门', '初级', '中级', '高级'].entries()) {
    for (const side of ['r', 'b', 'random']) {
      const g = start({ name: '松林', level: i + 1, side, minutes: 20 }, 0);
      const s = snapshot(g, 0);
      assert.equal(g.level, i + 1);
      assert.ok(['r', 'b'].includes(g.me));
      if (side !== 'random') assert.equal(g.me, side);
      assert.equal(s.players[g.me], '松林');
      assert.equal(s.players[XQ.other(g.me)], '电脑·' + title);
      assert.equal(s.status, 'playing');
      assert.equal(s.turn, 'r');
      assert.deepEqual(s.clocks, { r: 1200000, b: 1200000 });
      assert.equal(canUndo(g), false);
    }
  }
  for (const level of [0, -1, 5, 1.5, '2', null]) {
    assert.throws(() => start({ level }), RangeError);
  }
});

test('双方必须轮流合法行棋，不允许传入未开放的操作', () => {
  const g = start({ side: 'r' });
  const first = snapshot(g);
  assert.throws(() => act(g, 'bot', red), { status: 409 });
  assert.throws(() => act(g, 'move', black), { status: 400 });
  assert.throws(() => act(g, 'move', { from: 54, to: 36 }), { status: 400 });
  for (const cmd of ['draw', 'rematch', 'leave', 'accept', 'flip']) {
    assert.throws(() => act(g, cmd), /不支持/);
  }
  assert.deepEqual(snapshot(g), first);
  const moved = act(g, 'move', red);
  assert.equal(first.history.length, 0);
  assert.equal(moved.history[0].text, '兵九进一');
  assert.throws(() => act(g, 'move', black), { status: 409 });
  const replied = act(g, 'bot', black);
  assert.equal(moved.history.length, 1);
  assert.equal(replied.history.length, 2);
  assert.equal(replied.turn, g.me);
});

test('电脑思考期间可立即悔棋，恢复被吃棋子，旧版本的电脑答复会被拒绝', () => {
  const g = start({ mode: 'classic', side: 'r', minutes: 10 }, 0);
  const first = snapshot(g, 0);
  const after = act(g, 'move', { from: 64, to: 1 }, 1000);
  assert.equal(after.history[0].capture, '马');
  assert.ok(canUndo(g));
  const back = act(g, 'undo', {}, 1500);
  assert.deepEqual(back.board, first.board);
  assert.equal(back.history.length, 0);
  assert.equal(after.history.length, 1);
  assert.equal(back.turn, 'r');
  assert.equal(back.offer, null);
  assert.deepEqual(back.clocks, { r: 599000, b: 599500 });
  assert.equal(canUndo(g), false);
  const current = act(g, 'move', red, 2000);
  assert.throws(() => act(g, 'bot', { ...black, version: after.version }, 2100), { status: 409 });
  assert.equal(act(g, 'bot', { ...black, version: current.version }, 2200).turn, 'r');
});

test('玩家执黑时不能撤回电脑首着，电脑应答后悔棋恰好撤回双方各一手', () => {
  const g = start({ mode: 'classic', side: 'b', minutes: 10 }, 0);
  const opening = act(g, 'bot', red, 500);
  assert.equal(canUndo(g), false);
  assert.throws(() => act(g, 'undo', {}, 500), { status: 409 });
  act(g, 'move', black, 1800);
  act(g, 'bot', { from: 45, to: 36 }, 2500);
  assert.ok(canUndo(g));
  const state = act(g, 'undo', {}, 3000);
  assert.deepEqual(state.board, opening.board);
  assert.deepEqual(state.history, opening.history);
  assert.equal(state.turn, 'b');
  assert.deepEqual(state.clocks, { r: 598800, b: 598200 });
  assert.equal(canUndo(g), false);
});

test('揭棋在电脑思考期间可撤回，吃掉的暗子与翻出的棋子恢复原身份，重走不重洗', () => {
  const g = start({ mode: 'hidden', side: 'r', minutes: 10 }, 0);
  const initial = snapshot(g, 0);
  const truth = structuredClone(g.room.board);
  assert.deepEqual(initial.board, XQ.visible(g.room.board));
  assert.equal(initial.board.filter(p => p?.down && p.t === null).length, 30);
  assert.ok(!('keys' in initial || 'previous' in initial || 'r' in initial || 'b' in initial));
  const capture = { from: 64, to: 1 };
  const moved = act(g, 'move', capture, 1000);
  assert.equal(moved.history[0].capture, '暗');
  assert.equal(moved.history[0].reveal, XQ.name(moved.board[1]));
  assert.ok(moved.board.every(p => !p?.down || p.t === null));
  assert.ok(canUndo(g));
  const back = act(g, 'undo', {}, 1500);
  assert.deepEqual(g.room.board, truth);
  assert.deepEqual(back.board, initial.board);
  assert.deepEqual(back.history, []);
  assert.deepEqual(back.clocks, { r: 599000, b: 599500 });
  assert.ok(back.version > moved.version);
  assert.equal(back.turn, 'r');
  assert.equal(canUndo(g), false);
  const replay = act(g, 'move', capture, 2000);
  assert.deepEqual(replay.board, moved.board);
  assert.deepEqual(replay.history, moved.history);
  assert.throws(() => act(g, 'bot', { ...black, version: moved.version }, 2100), { status: 409 });
  assert.deepEqual(g.room.previous, []);
  assert.deepEqual(Object.keys(replay), Object.keys(core.snapshot(g.room, g.me, 2100)));
});

test('揭棋执黑可连续悔棋，保留电脑开局、当前难度与双方耗时，撤销分支不参与判重', () => {
  const g = start({ mode: 'hidden', side: 'b', minutes: 10 }, 0);
  const opening = act(g, 'bot', red, 300);
  const firstKeys = g.room.keys.slice();
  assert.equal(canUndo(g), false);
  assert.throws(() => act(g, 'undo', {}, 300), { status: 409 });
  act(g, 'move', black, 700);
  const firstRound = act(g, 'bot', { from: 56, to: 47 }, 1600);
  const firstBoard = structuredClone(g.room.board);
  const firstRoundKeys = g.room.keys.slice();
  act(g, 'move', { from: 29, to: 38 }, 3000);
  setLevel(g, 4, 3500);
  act(g, 'bot', { from: 62, to: 53 }, 4000);
  const one = act(g, 'undo', {}, 5000);
  assert.deepEqual(one.history, firstRound.history);
  assert.deepEqual(g.room.keys, firstRoundKeys);
  assert.deepEqual(g.room.board, firstBoard);
  assert.deepEqual(one.clocks, { r: 597800, b: 597200 });
  assert.equal(one.players.r, '电脑·高级');
  assert.ok(canUndo(g));
  const two = act(g, 'undo', {}, 6500);
  assert.deepEqual(two.board, opening.board);
  assert.deepEqual(two.history, opening.history);
  assert.deepEqual(g.room.keys, firstKeys);
  assert.deepEqual(two.clocks, { r: 597800, b: 595700 });
  assert.equal(two.turn, 'b');
  assert.equal(g.level, 4);
  assert.equal(canUndo(g), false);
  assert.throws(() => act(g, 'undo', {}, 6500), { status: 409 });
  act(g, 'move', black, 6600);
  assert.deepEqual(g.room.keys, firstRoundKeys.slice(0, 3));
});

test('揭棋撤回被吃的应将子后恢复原有将军状态和无吃子步数', () => {
  const g = start({ mode: 'hidden', side: 'r' });
  const r = g.room;
  r.board = Array(90).fill(null);
  r.board[84] = { c: 'r', t: 'K', mask: 'K', down: false };
  r.board[4] = { c: 'b', t: 'K', mask: 'K', down: false };
  r.board[3] = { c: 'b', t: 'R', mask: 'R', down: false };
  r.board[58] = { c: 'r', t: 'P', mask: 'P', down: false };
  r.board[64] = { c: 'r', t: 'R', mask: 'C', down: true };
  r.quiet = 53;
  r.check = XQ.inCheck(r.board, 'r', 'hidden');
  r.keys = [XQ.key(r.board, 'r')];
  assert.ok(r.check);
  act(g, 'move', { from: 64, to: 66 });
  assert.equal(r.check, false);
  assert.equal(r.quiet, 54);
  const reply = act(g, 'bot', { from: 3, to: 66 });
  assert.equal(reply.history[1].capture, '车');
  assert.equal(r.quiet, 0);
  const restored = act(g, 'undo');
  assert.equal(restored.check, true);
  assert.equal(restored.board[64].t, null);
  assert.equal(r.board[64].t, 'R');
  assert.equal(r.quiet, 53);
  assert.deepEqual(r.keys, [XQ.key(r.board, 'r')]);
});

test('揭棋非法着法不留下撤回记录，过期请求无法撤回，超时优先于悔棋', () => {
  const g = start({ mode: 'hidden', side: 'r', minutes: 10 }, 0);
  assert.throws(() => act(g, 'move', black, 500), { status: 400 });
  assert.equal(canUndo(g), false);
  const moved = act(g, 'move', red, 1000);
  setLevel(g, 2, 2000);
  assert.throws(() => act(g, 'undo', { version: moved.version }, 2500), { status: 409 });
  assert.ok(canUndo(g));
  const end = act(g, 'undo', {}, 601000);
  assert.equal(end.reason, '超时');
  assert.equal(end.winner, 'r');
  assert.equal(end.history.length, 1);
  assert.equal(canUndo(g), false);
  assert.throws(() => act(g, 'undo', {}, 602000), { status: 409 });
});

test('换难度保留原始时间基准、昵称、暗子、棋局与棋谱，只更新难度、电脑名及版本', () => {
  const g = start({ mode: 'hidden', side: 'r', minutes: 10, level: 1, name: '清风' }, 100);
  const last = act(g, 'move', red, 1000);
  const saved = JSON.parse(JSON.stringify(g));
  assert.throws(() => setLevel(g, 7, 1200), RangeError);
  assert.deepEqual(g, saved);
  const next = setLevel(g, 4, 1500);
  saved.level = 4;
  saved.room.b.name = '电脑·高级';
  saved.room.version++;
  assert.deepEqual(g, saved);
  assert.deepEqual(next.players, { r: '清风', b: '电脑·高级' });
  assert.deepEqual(next.clocks, { r: 599100, b: 599500 });
  assert.deepEqual(next.board, last.board);
  assert.throws(() => act(g, 'bot', { ...black, version: last.version }, 1600), { status: 409 });
  assert.equal(act(g, 'bot', { ...black, version: next.version }, 1800).turn, 'r');
});

test('玩家可以在电脑行棋时认输。超时优先于落子，也可以由主界面单独触发', () => {
  const g = start({ side: 'b' }, 0);
  const end = act(g, 'resign', {}, 500);
  assert.equal(end.winner, 'r');
  assert.equal(end.reason, '认输');
  assert.throws(() => act(g, 'bot', red, 600), { status: 409 });
  const timed = start({ side: 'r', minutes: 10 }, 0);
  act(timed, 'move', red, 500);
  const timeout = act(timed, 'bot', black, 600500);
  assert.equal(timeout.winner, 'r');
  assert.equal(timeout.history.length, 1);
  assert.equal(timeout.reason, '超时');
  assert.equal(canUndo(timed), false);
  const idle = start({ side: 'r', minutes: 10 }, 100);
  assert.ok(core.timeout(idle.room, 600100));
  assert.equal(snapshot(idle, 600100).winner, 'b');
});

test('人机棋局沿用三次重复局面判和', () => {
  const g = start({ side: 'r' });
  for (let i = 0; i < 2; i++) {
    for (const [from, to] of [[82, 63], [1, 18], [63, 82], [18, 1]]) {
      act(g, g.room.turn === g.me ? 'move' : 'bot', { from, to });
    }
  }
  const end = snapshot(g);
  assert.equal(end.status, 'ended');
  assert.equal(end.winner, null);
  assert.equal(end.reason, '三次重复局面');
  assert.equal(canUndo(g), false);
});
