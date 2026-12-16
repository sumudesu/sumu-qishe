'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const XQ = require('../engine.js');

const at = (x, y) => 9 * y + x;
const piece = (c, t, mask) => ({ c, t, down: !!mask, mask: mask || t });
function setup(red = 3, black = 5) {
  const b = Array(90).fill(null);
  b[at(red, 9)] = piece('r', 'K');
  b[at(black, 0)] = piece('b', 'K');
  return b;
}

function perft(board, side, depth) {
  let count = 0;
  for (let from = 0; from < 90; from++) {
    if (board[from]?.c !== side) continue;
    const moves = XQ.legal(board, from, 'classic');
    if (depth === 1) count += moves.length;
    else {
      for (const to of moves) {
        count += perft(XQ.move(board, from, to, 'classic'), XQ.other(side), depth - 1);
      }
    }
  }
  return count;
}

test('经典开局走法树', () => {
  const b = XQ.initial('classic');
  assert.equal(b.length, 90);
  assert.equal(b.filter(Boolean).length, 32);
  assert.equal(b.slice(0, 9).map(XQ.name).join(''), '车马象士将士象马车');
  assert.equal(b.slice(81).map(XQ.name).join(''), '车马相仕帅仕相马车');
  // 交叉校验参考 https://talkchess.com/viewtopic.php?t=26837
  assert.equal(perft(b, 'r', 1), 44);
  assert.equal(perft(b, 'r', 2), 1920);
  assert.equal(perft(b, 'r', 3), 79666);
});

test('空格、非法索引、己方棋子和对方将帅不能作为可吃的目标', () => {
  const b = setup();
  for (const i of [undefined, null, 0, '5', 1.1, -1, 90]) assert.deepEqual(XQ.legal(b, i), []);
  b[at(5, 6)] = piece('r', 'R');
  b[at(5, 7)] = piece('r', 'P');
  const moves = XQ.legal(b, at(5, 6));
  assert.ok(!moves.includes(at(5, 0)));
  assert.ok(!moves.includes(at(5, 7)));
  assert.ok(!moves.includes(at(5, 8)));
  assert.ok(moves.includes(at(5, 1)));
});

test('蹩马腿和塞象眼只阻挡对应方向', () => {
  const b = setup();
  b[at(2, 5)] = piece('r', 'N');
  b[at(1, 5)] = piece('b', 'P');
  const horse = XQ.legal(b, at(2, 5));
  assert.ok(!horse.includes(at(0, 4)) && !horse.includes(at(0, 6)));
  assert.ok(horse.includes(at(1, 3)) && horse.includes(at(4, 6)));
  b[at(4, 2)] = piece('b', 'B');
  b[at(3, 3)] = piece('b', 'P');
  const elephant = XQ.legal(b, at(4, 2));
  assert.ok(!elephant.includes(at(2, 4)));
  assert.ok(elephant.includes(at(6, 4)));
});

test('炮不能隔子走空位，吃子必须且只能隔一个炮架', () => {
  const b = setup();
  b[at(0, 5)] = piece('r', 'C');
  b[at(2, 5)] = piece('b', 'P');
  b[at(5, 5)] = piece('b', 'R');
  b[at(8, 5)] = piece('b', 'P');
  const moves = XQ.legal(b, at(0, 5)).filter(i => Math.floor(i / 9) === 5);
  assert.deepEqual(moves, [at(1, 5), at(5, 5)]);
});

test('兵卒过河后才可横走，不能后退或绕到另一侧', () => {
  const b = setup();
  b[at(0, 5)] = piece('r', 'P');
  b[at(8, 4)] = piece('b', 'P');
  assert.deepEqual(XQ.legal(b, at(0, 5)), [at(0, 4)]);
  assert.deepEqual(XQ.legal(b, at(8, 4)), [at(8, 5)]);
  const next = XQ.move(XQ.move(b, at(0, 5), at(0, 4)), at(8, 4), at(8, 5));
  assert.deepEqual(XQ.legal(next, at(0, 4)), [at(0, 3), at(1, 4)]);
  assert.deepEqual(XQ.legal(next, at(8, 5)), [at(7, 5), at(8, 6)]);
});

test('九宫边界、将帅禁照面以及挡将棋子不能闪开', () => {
  const b = setup(3, 4);
  assert.deepEqual(XQ.legal(b, at(3, 9)), [at(3, 8)]);
  b[at(5, 9)] = piece('r', 'A');
  assert.deepEqual(XQ.legal(b, at(5, 9)), [at(4, 8)]);
  const facing = setup(4, 4);
  assert.ok(XQ.inCheck(facing, 'r') && XQ.inCheck(facing, 'b'));
  facing[at(4, 4)] = piece('r', 'P');
  assert.ok(!XQ.inCheck(facing, 'r') && !XQ.inCheck(facing, 'b'));
  assert.deepEqual(XQ.legal(facing, at(4, 4)), [at(4, 3)]);
});

test('被将后只能应将，困毙和将死均无合法着法', () => {
  const b = setup();
  b[at(3, 0)] = piece('b', 'R');
  b[at(2, 5)] = piece('r', 'R');
  assert.ok(XQ.inCheck(b, 'r'));
  assert.deepEqual(XQ.legal(b, at(2, 5)), [at(3, 5)]);
  const end = setup(3, 4);
  end[at(5, 2)] = piece('r', 'R');
  end[at(0, 1)] = piece('r', 'R');
  assert.ok(!XQ.inCheck(end, 'b'));
  assert.ok(!XQ.hasMove(end, 'b'));
  end[at(4, 4)] = piece('r', 'R');
  assert.ok(XQ.inCheck(end, 'b'));
  assert.ok(!XQ.hasMove(end, 'b'));
});

test('揭棋双方各洗 15 枚，真身数量不变，位置走法一样，明将不参与洗牌', () => {
  const a = XQ.initial('hidden', () => 0);
  const b = XQ.initial('hidden', () => 0.999);
  assert.notDeepEqual(a, b);
  assert.deepEqual(XQ.visible(a), XQ.visible(b));
  for (const color of ['b', 'r']) {
    const own = a.filter(p => p?.c === color);
    assert.deepEqual(own.filter(p => !p.down), [piece(color, 'K')]);
    assert.equal(own.map(p => p.t).sort().join(''), 'AABBCCKNNPPPPPRR');
  }
  assert.equal(XQ.name(a[0]), '暗');
  assert.equal(XQ.visible(a)[0].t, null);
});

test('暗子按位置走第一步，揭开后按真身走，不修改原棋盘', () => {
  const b = XQ.initial('hidden', () => 0);
  Object.freeze(b[81]);
  Object.freeze(b);
  assert.equal(b[81].t, 'N');
  assert.deepEqual(XQ.legal(b, 81, 'hidden'), [63, 72]);
  const next = XQ.move(b, 81, 72, 'hidden');
  assert.equal(next[81], null);
  assert.equal(XQ.name(next[72]), '马');
  assert.equal(XQ.name(b[81]), '暗');
  assert.ok(XQ.legal(next, 72, 'hidden').includes(65));
  assert.ok(!XQ.legal(next, 72, 'hidden').includes(63));
});

test('揭棋的明士、明象能过河，暗士仍受九宫限制', () => {
  const b = setup();
  const from = at(2, 5);
  b[from] = piece('r', 'A');
  assert.ok(XQ.legal(b, from, 'hidden').includes(at(3, 4)));
  assert.ok(!XQ.legal(b, from, 'classic').includes(at(3, 4)));
  b[from] = piece('r', 'B');
  assert.ok(XQ.legal(b, from, 'hidden').includes(at(4, 3)));
  assert.ok(!XQ.legal(b, from, 'classic').includes(at(4, 3)));
  b[at(5, 9)] = piece('r', 'R', 'A');
  assert.deepEqual(XQ.legal(b, at(5, 9), 'hidden'), [at(4, 8)]);
});

test('暗炮按炮位将军，揭开的真车立刻将军', () => {
  const b = setup();
  b[at(3, 2)] = piece('b', 'N', 'C');
  b[at(3, 5)] = piece('r', 'P');
  assert.ok(XQ.inCheck(XQ.visible(b), 'r', 'hidden'));
  assert.ok(XQ.inCheck(b, 'r', 'hidden'));
  const c = setup(3, 4);
  c[at(4, 6)] = piece('r', 'R', 'P');
  assert.ok(!XQ.inCheck(c, 'b', 'hidden'));
  assert.ok(XQ.inCheck(XQ.move(c, at(4, 6), at(4, 5), 'hidden'), 'b', 'hidden'));
});

test('记谱区分前后、红黑与暗子，吃暗子时记录不依赖被吃子身份', () => {
  const b = XQ.initial();
  assert.equal(XQ.notation(b, 70, 67, 'classic'), '炮二平五');
  assert.equal(XQ.notation(b, 7, 24, 'classic'), '马8进7');
  const doubled = setup();
  doubled[at(0, 1)] = doubled[at(0, 7)] = piece('r', 'R');
  assert.equal(XQ.notation(doubled, at(0, 7), at(0, 8), 'classic'), '后车退一');
  const covered = XQ.initial('hidden', () => 0);
  assert.equal(XQ.notation(covered, 70, 7, 'hidden'), '暗炮二进七');
  assert.equal(XQ.notation(XQ.visible(covered), 70, 7, 'hidden'), '暗炮二进七');
  const before = XQ.move(covered, 70, 7, 'hidden');
  covered[7].t = 'R';
  assert.deepEqual(XQ.move(covered, 70, 7, 'hidden'), before);
});

test('完整局面与客户端局面的合法走法、将军、判重和棋谱始终一致', () => {
  let seed = 113;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  let board = XQ.initial('hidden', random);
  let side = 'r';
  for (let turn = 0; turn < 80; turn++) {
    const view = XQ.visible(board);
    assert.equal(XQ.key(view, side), XQ.key(board, side));
    assert.notEqual(XQ.key(view, side), XQ.key(board, XQ.other(side)));
    assert.equal(XQ.inCheck(view, side, 'hidden'), XQ.inCheck(board, side, 'hidden'));
    const choices = [];
    for (let i = 0; i < 90; i++) {
      if (board[i]?.c !== side) continue;
      const moves = XQ.legal(board, i, 'hidden');
      assert.deepEqual(XQ.legal(view, i, 'hidden'), moves);
      for (const to of moves) choices.push([i, to]);
    }
    if (!choices.length) break;
    const [from, to] = choices[Math.floor(random() * choices.length)];
    assert.equal(XQ.notation(view, from, to, 'hidden'), XQ.notation(board, from, to, 'hidden'));
    board = XQ.move(board, from, to, 'hidden');
    assert.ok(!XQ.inCheck(board, side, 'hidden'));
    side = XQ.other(side);
  }
});

test('以浏览器脚本形式加载时提供同样的 XQ 接口', () => {
  const scope = {};
  const source = require('node:fs').readFileSync(require.resolve('../engine.js'), 'utf8');
  require('node:vm').runInNewContext(source, scope);
  assert.deepEqual(Object.keys(scope.XQ), Object.keys(XQ));
  assert.equal(scope.XQ.key(scope.XQ.initial(), 'r'), XQ.key(XQ.initial(), 'r'));
});
