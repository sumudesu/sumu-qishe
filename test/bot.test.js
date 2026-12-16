'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const XQ = require('../engine.js');
const bot = require('../public/bot.js');

const rng = () => 0.31;
function position(spec) {
  const b = Array(90).fill(null);
  for (const [at, [c, t]] of Object.entries(spec)) b[at] = { c, t, mask: t, down: false };
  return b;
}

function assertLegal(board, side, mode, move) {
  assert.ok(move);
  assert.equal(board[move.from]?.c, side);
  assert.ok(XQ.legal(board, move.from, mode).includes(move.to));
  assert.deepEqual(Object.keys(move).sort(), ['from', 'to']);
}

test('双方四档均遵守普通象棋与揭棋的合法走法，且不修改公开棋盘', () => {
  for (const mode of ['classic', 'hidden']) {
    const b = XQ.visible(XQ.initial(mode, rng));
    for (const p of b) if (p) Object.freeze(p);
    Object.freeze(b);
    for (const color of ['b', 'r']) {
      for (let level = 1; level <= 4; level++) {
        const m = bot.choose(b, color, mode, level, { rng, timeMs: 40 });
        assertLegal(b, color, mode, m);
      }
    }
  }
});

test('揭棋计算不读取暗子真身，等价公开局面得出同一选择', () => {
  const a = XQ.initial('hidden', rng);
  const b = XQ.visible(a);
  for (const p of a) if (p?.down) {
    Object.defineProperty(p, 't', { get() { throw new Error('暗子真身不公开'); } });
  }
  const opts = { rng, timeMs: 1000, history: [{ from: 0, to: 9, capture: '暗' }] };
  const move = bot.choose(a, 'r', 'hidden', 3, opts);
  assert.deepEqual(move, bot.choose(b, 'r', 'hidden', 3, opts));
  assertLegal(b, 'r', 'hidden', move);
});

test('入门有失误，初级重子力，中级能预判黑车回吃红车', () => {
  const b = position({ 5: 'bK', 84: 'rK', 45: 'rR', 49: 'bN', 36: 'bP', 4: 'bR' });
  const beginner = bot.choose(b, 'r', 'classic', 1, { rng });
  assertLegal(b, 'r', 'classic', beginner);
  assert.equal(b[beginner.to], null);
  assert.deepEqual(bot.choose(b, 'r', 'classic', 2, { rng }), { from: 45, to: 49 });
  for (const level of [3, 4]) {
    assert.deepEqual(bot.choose(b, 'r', 'classic', level, { rng, timeMs: 180 }), { from: 45, to: 36 });
  }
});

test('高级可找到唯一的两步杀法，先跳马而不贪吃对方马', () => {
  const b = position({ 4: 'bK', 84: 'rK', 28: 'bN', 30: 'rR', 35: 'rN' });
  const move = bot.choose(b, 'r', 'classic', 4, { rng, timeMs: 500 });
  assert.deepEqual(move, { from: 35, to: 24 });
  const next = XQ.move(b, move.from, move.to, 'classic');
  assert.ok(XQ.hasMove(next, 'b'));
  next.forEach((p, from) => {
    if (p?.c !== 'b') return;
    for (const to of XQ.legal(next, from)) {
      const after = XQ.move(next, from, to);
      const last = bot.choose(after, 'r', 'classic', 4, { rng, timeMs: 180 });
      assert.ok(!XQ.hasMove(XQ.move(after, last.from, last.to), 'b'));
    }
  });
});

test('将死或困毙时返回 null，在被将军时必定应将', () => {
  const b = position({ 4: 'bK', 84: 'rK', 23: 'rR', 9: 'rR' });
  assert.ok(!XQ.inCheck(b, 'b'));
  assert.equal(bot.choose(b, 'b', 'classic', 1), null);
  b[40] = { c: 'r', t: 'R', mask: 'R', down: false };
  assert.ok(XQ.inCheck(b, 'b'));
  assert.equal(bot.choose(b, 'b', 'classic', 4), null);
  b[23] = null;
  for (const level of [1, 2, 3, 4]) {
    assert.deepEqual(bot.choose(b, 'b', 'classic', level), { from: 4, to: 5 });
  }
});

test('可选等价着法时避开近期的重复走法', () => {
  const b = XQ.initial();
  const m = bot.choose(b, 'r', 'classic', 3, { rng });
  const history = [m, { from: 7, to: 24 }, { from: m.to, to: m.from }, { from: 24, to: 7 }];
  const alt = bot.choose(b, 'r', 'classic', 3, { rng, history });
  assertLegal(b, 'r', 'classic', alt);
  assert.notDeepEqual(alt, m);
});

test('预算为零和短时预算均返回合法着法，搜索可按时中断', () => {
  for (const mode of ['classic', 'hidden']) {
    const b = XQ.visible(XQ.initial(mode, rng));
    for (const timeMs of [0, 60]) {
      const start = performance.now();
      const m = bot.choose(b, 'b', mode, 4, { rng, timeMs });
      assert.ok(performance.now() - start < timeMs + 450);
      assertLegal(b, 'b', mode, m);
    }
  }
});

test('无 CommonJS 的 Worker 环境使用全局 XQ 与 SumuBot', () => {
  const scope = {};
  const vm = require('node:vm');
  for (const file of ['../engine.js', '../public/bot.js']) {
    vm.runInNewContext(require('node:fs').readFileSync(require.resolve(file), 'utf8'), scope);
  }
  const b = scope.XQ.initial();
  const m = scope.SumuBot.choose(b, 'b', 'classic', 4, { timeMs: 30, rng });
  assertLegal(b, 'b', 'classic', m);
});
