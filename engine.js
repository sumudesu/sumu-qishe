// 苏木棋社 · 规则引擎。固定红方视角，左上角为 0，右下角为 89。
// 服务器持有完整棋盘，客户端只能收到 visible() 返回的局面。
(function () {
  'use strict';

  const labels = {
    r: { K: '帅', A: '仕', B: '相', N: '马', R: '车', C: '炮', P: '兵' },
    b: { K: '将', A: '士', B: '象', N: '马', R: '车', C: '炮', P: '卒' }
  };
  const col = i => i % 9;
  const row = i => Math.floor(i / 9);
  const other = color => color === 'r' ? 'b' : 'r';
  const role = piece => piece.down ? piece.mask : piece.t;
  const name = p => !p ? '' : p.down || !p.t ? '暗' : labels[p.c][p.t];
  const inPalace = (c, x, y) => x >= 3 && x <= 5 && (c === 'r' ? y >= 7 : y <= 2);
  const crossed = (c, y) => c === 'r' ? y <= 4 : y >= 5;

  function initial(mode = 'classic', rng = Math.random) {
    const board = Array(90).fill(null);
    for (const c of ['b', 'r']) {
      const covered = [];
      function put(x, homeRank, mask) {
        const i = (c === 'b' ? homeRank : 9 - homeRank) * 9 + x;
        const down = mode === 'hidden' && mask !== 'K';
        board[i] = { c, t: mask, down, mask };
        if (down) covered.push(board[i]);
      }
      for (let x = 0; x < 9; x++) put(x, 0, 'RNBAKABNR'[x]);
      for (const x of [1, 7]) put(x, 2, 'C');
      for (let x = 0; x < 9; x += 2) put(x, 3, 'P');

      // 双方各自独立洗牌，只交换真身，暗子所在位置的走法不变。
      for (let i = covered.length - 1; i > 0; i--) {
        const j = Math.floor(rng() * (i + 1));
        [covered[i].t, covered[j].t] = [covered[j].t, covered[i].t];
      }
    }
    return board;
  }

  function visible(board) {
    return board.map(p => p && ({ c: p.c, t: p.down ? null : p.t, down: p.down, mask: p.mask }));
  }

  // 仅用于同行或同列的两点，起止点均不计入。
  function screens(board, from, to) {
    const step = Math.sign(to - from) * (col(from) === col(to) ? 9 : 1);
    let count = 0;
    for (let i = from + step; i !== to; i += step) {
      if (board[i]) count++;
    }
    return count;
  }

  // 基本走法和攻击范围共用同一判定。这里只看棋形，不递归检查将军。
  function reaches(board, from, to, mode) {
    const p = board[from];
    const x = col(to), y = row(to);
    const dx = x - col(from), dy = y - row(from);
    const ax = Math.abs(dx), ay = Math.abs(dy);
    const free = mode === 'hidden' && !p.down;
    switch (role(p)) {
      case 'K':
        if (dx === 0 && board[to] && role(board[to]) === 'K') {
          return screens(board, from, to) === 0;
        }
        return ax + ay === 1 && inPalace(p.c, x, y);
      case 'A':
        return ax === 1 && ay === 1 && (free || inPalace(p.c, x, y));
      case 'B':
        return ax === 2 && ay === 2 && !board[(from + to) / 2] && (free || !crossed(p.c, y));
      case 'N':
        return ax * ay === 2 && !board[from + (ax === 2 ? Math.sign(dx) : 9 * Math.sign(dy))];
      case 'R':
        return (!dx || !dy) && screens(board, from, to) === 0;
      case 'C':
        return (!dx || !dy) && screens(board, from, to) === (board[to] ? 1 : 0);
      case 'P':
        return (!dx && dy === (p.c === 'r' ? -1 : 1)) ||
               (!dy && ax === 1 && crossed(p.c, row(from)));
      default:
        return false;
    }
  }

  function inCheck(board, color, mode) {
    const king = board.findIndex(p => p && p.c === color && role(p) === 'K');
    if (king === -1) return true;
    return board.some((p, i) => p && p.c !== color && reaches(board, i, king, mode));
  }

  // 调用方须先检查回合和 legal()。新棋盘可与旧棋盘共享未走动的棋子。
  function move(board, from, to, mode) {
    const next = board.slice();
    next[to] = { ...board[from], down: false };
    next[from] = null;
    return next;
  }

  function legal(board, from, mode) {
    const targets = [];
    if (!Number.isInteger(from) || from < 0 || from >= 90 || !board[from]) return targets;
    const color = board[from].c;
    for (let to = 0; to < 90; to++) {
      const target = board[to];
      if (target && (target.c === color || role(target) === 'K')) continue;
      if (!reaches(board, from, to, mode)) continue;
      // 暗子翻开后，对手能否攻击我方将帅只取决于占位，不需要暗子真身。
      if (!inCheck(move(board, from, to, mode), color, mode)) targets.push(to);
    }
    return targets;
  }

  function hasMove(board, color, mode) {
    return board.some((p, i) => p && p.c === color && legal(board, i, mode).length > 0);
  }

  // 暗子不可能在移动后继续盖着。判重只需记住暗子的位置和面具。
  function key(board, turn) {
    return turn + board.map(p => !p ? '.' : p.c + (p.down ? p.mask.toLowerCase() : p.t)).join('');
  }

  function notation(board, from, to, mode) {
    const p = board[from], type = role(p);
    const red = p.c === 'r';
    const digit = n => red ? '零一二三四五六七八九'[n] : String(n);
    const file = i => digit(red ? 9 - col(i) : col(i) + 1);
    const symbol = labels[p.c][type];
    let prefix = (p.down ? '暗' : '') + symbol + file(from);

    // 常规士象同线时通过进退即可区分，揭棋中的明士明象需要前后缀。
    if (!p.down && (mode === 'hidden' || !['A', 'B'].includes(type))) {
      const files = Array.from({ length: 9 }, () => []);
      for (let n = 0; n < 90; n++) {
        const i = red ? n : 89 - n;
        const q = board[i];
        if (q && q.c === p.c && !q.down && q.t === type) files[col(i)].push(i);
      }
      const stack = files[col(from)];
      if (stack.length > 1) {
        const rank = ['前后', '前中后', '前二三后', '前二三四后'][stack.length - 2];
        const multi = files.filter(f => f.length > 1).length > 1;
        prefix = rank[stack.indexOf(from)] + (multi ? file(from) : symbol);
      }
    }
    const dy = row(to) - row(from);
    const action = !dy ? '平' : (red ? dy < 0 : dy > 0) ? '进' : '退';
    const dest = col(from) === col(to) ? digit(Math.abs(dy)) : file(to);
    return prefix + action + dest;
  }

  const api = Object.freeze({ initial, legal, move, inCheck, hasMove, key, visible, name, notation, other });
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else globalThis.XQ = api;
}());
