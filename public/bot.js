// 苏木棋社的离线对手。入口只接收公开局面，在 Worker 中运行。
(function () {
  'use strict';
  const XQ = typeof module === 'undefined' ? globalThis.XQ : require('../engine.js');
  const value = { K: 0, R: 980, N: 438, C: 462, B: 210, A: 210, P: 100 };
  const clock = () => typeof performance !== 'undefined' ? performance.now() : Date.now();

  // 以本方底线为第 0 行。鼓励出动大子、开马路和过河兵。
  function bonus(type, color, pos) {
    const x = Math.abs(pos % 9 - 4);
    const y = color === 'r' ? 9 - (pos / 9 | 0) : (pos / 9 | 0);
    switch (type) {
      case 'N': return 51 - 6 * x - (y === 0 ? 30 : 0) - 5 * Math.abs(y - 5);
      case 'R': return 35 - 4 * x - (y === 0 && x === 4 ? 25 : 0) - 2 * Math.abs(y - 6);
      case 'C': return 20 - x * 3 - Math.abs(y - 3) * 2 + (x === 0 ? 10 : 0);
      case 'P': return y < 5 ? (y === 4 ? 18 : 0) : 98 - x * 14 - (y === 9 ? 55 : 0);
      case 'K': return -12 * x - y * 18;
      case 'A': return y === 1 && x === 0 ? 8 : 0;
      case 'B': return x === 0 ? 13 : 0;
      default: return 0;
    }
  }

  // 被吃的暗子也不公开。只从总数中扣除仍在场或已被吃掉的明子。
  function inventory(board, turn, history) {
    const pools = { r: { R: 2, N: 2, C: 2, B: 2, A: 2, P: 5 }, b: { R: 2, N: 2, C: 2, B: 2, A: 2, P: 5 } };
    const names = { 车: 'R', 马: 'N', 炮: 'C', 相: 'B', 象: 'B', 仕: 'A', 士: 'A', 兵: 'P', 卒: 'P' };
    for (const p of board) if (p && !p.down && pools[p.c][p.t]) pools[p.c][p.t]--;
    for (let i = history.length - 1; i >= 0; i--) {
      const t = names[history[i].capture];
      const c = (history.length - 1 - i) % 2 ? XQ.other(turn) : turn;
      if (pools[c][t]) pools[c][t]--;
    }
    for (const c of ['r', 'b']) {
      const list = [];
      for (const [t, n] of Object.entries(pools[c])) {
        for (let i = 0; i < n; i++) list.push(t);
      }
      if (!list.length) list.push('P');
      pools[c] = { list, mean: list.reduce((sum, t) => sum + value[t], 0) / list.length };
    }
    return pools;
  }

  function repeatCost(m, history) {
    if (m.take) return 0;
    let penalty = 0;
    for (let n = 2; n <= 10 && n <= history.length; n += 2) {
      const old = history[history.length - n];
      if (old.from === m.from && old.to === m.to) penalty += 48;
      if (n === 2 && old.to === m.from && old.from === m.to) penalty += 32;
    }
    return penalty;
  }

  function development(p, from, to) {
    const column = Math.abs(to % 9 - 4);
    const rank = p.c === 'r' ? 9 - (from / 9 | 0) : (from / 9 | 0);
    if (p.t === 'N' && rank === 0 && column === 2) return 17;
    if (p.t === 'P' && rank === 3 && column === 2) return 9;
    if (p.t === 'C' && rank === 2) {
      if (column === 0) return 19;
      if (column === 2 && Math.abs(from - to) === 1) return -14;
    }
    if (p.t === 'R' && rank === 0 && column === 3) return 12;
    return 0;
  }

  function choose(board, turn, mode, level, options = {}) {
    level = Math.max(1, Math.min(4, Number(level) | 0));
    const ms = Number.isFinite(options.timeMs) ? options.timeMs : [0, 0, 0, 260, 1150][level];
    const until = clock() + Math.max(0, Math.min(1800, ms));
    const rng = options.rng || Math.random;
    const history = options.history || [];
    if (mode === 'hidden') board = XQ.visible(board);
    const opening = mode === 'classic' && history.length < 14 && board.filter(Boolean).length >= 28;
    const pool = inventory(board, turn, history);
    const candidates = [];
    for (let from = 0; from < 90; from++) {
      const p = board[from];
      if (p?.c !== turn) continue;
      for (const to of XQ.legal(board, from, mode)) {
        const q = board[to];
        const take = q ? q.down ? pool[q.c].mean : value[q.t] : 0;
        const m = { from, to, take };
        const gain = p.down ? 17 + (4 - Math.abs(to % 9 - 4)) * 4 :
          bonus(p.t, turn, to) - bonus(p.t, turn, from);
        m.cost = repeatCost(m, history) - Math.floor(rng() * [0, 320, 68, 18, 5][level]);
        if (opening) m.cost -= development(p, from, to);
        m.score = gain + take - m.cost;
        candidates.push(m);
      }
    }
    if (!candidates.length) return null;
    const pick = m => ({ from: m.from, to: m.to });
    if (level === 1 && rng() < 0.72) return pick(candidates[Math.floor(rng() * candidates.length) % candidates.length]);
    candidates.sort((a, b) => b.score - a.score);
    if (level < 3 || candidates.length === 1 || clock() >= until) return pick(candidates[0]);
    const quick = fallback(board, turn, mode, candidates, pool, until);
    if (quick.win || clock() >= until) return pick(quick);
    return pick(search(board, turn, mode, level, candidates, pool, until, quick));
  }

  function fallback(board, turn, mode, candidates, pool, until) {
    const opponent = XQ.other(turn);
    let best = candidates[0], score = -Infinity;
    for (const m of candidates) {
      if (clock() >= until) break;
      const next = XQ.move(board, m.from, m.to, mode);
      let loss = 0, stuck = true;
      for (let i = 0; i < 90; i++) {
        if (next[i]?.c !== opponent) continue;
        for (const to of XQ.legal(next, i, mode)) {
          stuck = false;
          const p = next[to];
          if (p) loss = Math.max(loss, p.down || !p.t ? pool[turn].mean : value[p.t]);
        }
      }
      if (stuck) { m.win = true; return m; }
      const v = m.score - loss + (XQ.inCheck(next, opponent, mode) ? 16 : 0);
      m.score = v;
      if (v > score) { best = m; score = v; }
    }
    return best;
  }

  // 搜索内部用正负号表示红黑，低三位是走法，第 4 位表示盖着。
  // 对外的候选着法始终来自 XQ.legal。预计算两点间的马腿、象眼和直线路径。
  const K = 1, R = 2, N = 3, C = 4, B = 5, A = 6, P = 7, UNKNOWN = 8;
  const types = ['', 'K', 'R', 'N', 'C', 'B', 'A', 'P'];
  const rays = [], steps = Array.from({ length: 26 }, () => []);
  const horses = Array.from({ length: 90 }, () => []);
  const inside = (x, y) => x >= 0 && x < 9 && y >= 0 && y < 10;
  const directions = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  const diagonals = [[1, 1], [-1, 1], [-1, -1], [1, -1]];
  for (let i = 0; i < 90; i++) {
    const x = i % 9, y = i / 9 | 0;
    rays[i] = directions.map(([dx, dy]) => {
      const line = [];
      for (let f = x + dx, r = y + dy; inside(f, r); f += dx, r += dy) line.push(r * 9 + f);
      return line;
    });
    const leaps = [], guards = [], bishops = [], adjacent = [];
    for (const [dx, dy] of diagonals) {
      if (inside(x + dx, y + dy)) guards.push((127 << 7) + i + dx + 9 * dy);
      if (inside(x + 2 * dx, y + 2 * dy)) {
        bishops.push(((i + dx + 9 * dy) << 7) + i + 2 * dx + 18 * dy);
      }
      for (const [hx, hy, leg] of [[dx * 2, dy, dx], [dx, dy * 2, dy * 9]]) {
        if (!inside(x + hx, y + hy)) continue;
        const to = i + hx + hy * 9;
        leaps.push(((i + leg) << 7) + to);
        horses[to].push(((i + leg) << 7) + i);
      }
    }
    for (const line of rays[i]) if (line.length) adjacent.push((127 << 7) + line[0]);
    steps[24][i] = guards;
    steps[25][i] = bishops;
    for (const s of [1, -1]) {
      const base = (s + 1) * 8;
      const home = t => s === 1 ? (t & 127) >= 45 : (t & 127) < 45;
      const palace = t => Math.abs((t & 127) % 9 - 4) <= 1 &&
        (s === 1 ? (t & 127) >= 63 : (t & 127) < 27);
      steps[base + K][i] = adjacent.filter(palace);
      steps[base + N][i] = leaps;
      steps[base + A][i] = guards.filter(palace);
      steps[base + B][i] = bishops.filter(home);
      steps[base + P][i] = adjacent.filter(t => (t & 127) === i - 9 * s ||
        (!home(i) && Math.abs((t & 127) - i) === 1));
    }
  }

  // 两组相互独立的 32 位局面校验值，走子和退子都只需更新三个格子。
  function randomTable(seed) {
    return Int32Array.from({ length: 32 * 128 }, () => {
      seed ^= seed << 13;
      seed ^= seed >>> 17;
      seed ^= seed << 5;
      return seed;
    });
  }
  const z1 = randomTable(0x1def2c03), z2 = randomTable(0xad660931);
  const MATE = 30000, INF = 32000;
  const offset = (p, i) => (p + 15) * 128 + i;

  function search(board, turn, mode, level, candidates, pool, until, quick) {
    const hidden = mode === 'hidden', root = turn === 'r' ? 1 : -1;
    const hard = level === 4;
    const b = new Int8Array(128), king = new Int8Array(3);
    const points = new Int16Array(32 * 128);
    const worth = new Int16Array(32);
    const choices = [], unknown = new Int8Array(3);
    for (const s of [1, -1]) {
      const c = s === 1 ? 'r' : 'b';
      const hand = pool[c];
      const freq = new Map();
      for (const type of hand.list) freq.set(type, (freq.get(type) || 0) + 1);
      if (s === root) for (const [type, n] of freq) choices.push([s * types.indexOf(type), n]);
      unknown[s + 1] = s * (freq.size === 1 ? types.indexOf(hand.list[0]) : UNKNOWN);
      for (let n = 1; n <= 15; n++) {
        const type = types[n & 7], piece = n * s;
        const val = n >= UNKNOWN ? Math.round(hand.mean) : value[type];
        worth[piece + 15] = val;
        for (let i = 0; i < 90; i++) {
          let extra = bonus(type, c, i);
          if (n > UNKNOWN) extra = Math.floor(extra * 0.3) - 12;
          if (n === UNKNOWN) extra = 15 - Math.abs(i % 9 - 4) * 3;
          points[offset(piece, i)] = s * (val + extra);
        }
      }
    }
    let score = 0, hash = 0, lock = 0;
    for (let i = 0; i < 90; i++) {
      const p = board[i];
      if (!p) continue;
      const s = p.c === 'r' ? 1 : -1;
      b[i] = s * (p.down ? 8 + types.indexOf(p.mask) : types.indexOf(p.t));
      if (b[i] === K * s) king[1 + s] = i;
      const j = offset(b[i], i);
      score += points[j];
      hash ^= z1[j];
      lock ^= z2[j];
    }

    function checked(s) {
      const k = king[1 + s];
      const enemy = i => b[i] * s < 0 ? Math.abs(b[i]) & 7 : 0;
      if (enemy(k - s * 9) === P || enemy(k - 1) === P || enemy(k + 1) === P) return true;
      const list = horses[k];
      for (let j = 0; j < list.length; j++) {
        const t = list[j];
        if (enemy(t & 127) === N && !b[t >> 7]) return true;
      }
      for (let d = 0; d < 4; d++) {
        const line = rays[k][d];
        let screen = false;
        for (let j = 0; j < line.length; j++) {
          const to = line[j];
          if (!b[to]) continue;
          const role = enemy(to);
          if (screen) {
            if (role === C) return true;
            break;
          }
          if (role === R || (role === K && d >= 2)) return true;
          screen = true;
        }
      }
      if (hidden) {
        for (const t of steps[24][k]) if (b[t & 127] === -s * A) return true;
        for (const t of steps[25][k]) if (b[t & 127] === -s * B && !b[t >> 7]) return true;
      }
      return false;
    }

    function change(from, to, p, q, after, dir) {
      const a = offset(p, from), v = offset(q, to), t = offset(after, to);
      score += dir * (points[t] - points[a] - points[v]);
      hash ^= z1[t] ^ z1[a] ^ (q ? z1[v] : 0);
      lock ^= z2[t] ^ z2[a] ^ (q ? z2[v] : 0);
      b[from] = dir === 1 ? 0 : p;
      b[to] = dir === 1 ? after : q;
      if (Math.abs(p) === K) king[p + 1] = dir === 1 ? to : from;
    }

    function evaluate(s) {
      let total = score;
      // 受阻的马和困在角落的车缺少机动性。额外计入中炮对空头的牵制。
      for (let i = 0; i < 90; i++) {
        const p = b[i], t = Math.abs(p);
        if (t !== N && t !== R && t !== C) continue;
        const side = p > 0 ? 1 : -1;
        let mobility = 0;
        if (t === N) {
          const targets = steps[N][i];
          for (let j = 0; j < targets.length; j++) {
            const m = targets[j];
            if (!b[m >> 7] && b[m & 127] * side <= 0) mobility++;
          }
          total += side * (mobility - 4) * 6;
        } else {
          for (let d = 0; d < 4; d++) {
            const line = rays[i][d];
            for (let j = 0; j < line.length; j++) {
              const v = b[line[j]] * side;
              if (!v) { mobility++; continue; }
              if (v < 0) mobility++;
              if (t === C && v === -K) total += side * 48;
              break;
            }
          }
          total += side * (mobility - 6) * (t === R ? 4 : 1);
        }
      }
      return total * s;
    }

    const lists = Array.from({ length: 36 }, () => []);
    const killers = new Int16Array(36), history = new Int32Array(32768);
    const path = new Int32Array(36), locks = new Int32Array(36);
    const table = new Array(hard ? 65536 : 4096);
    function generate(s, ply, captures, pv) {
      const out = lists[ply];
      out.length = 0;
      function add(from, to, p, q) {
        if (q * s > 0 || q === -s * K || (!q && captures)) return;
        const m = (from << 7) + to;
        let rank;
        if (m === pv) rank = 100000;
        else if (q) rank = 30000 + 16 * worth[q + 15] - worth[p + 15];
        else if (m === killers[ply]) rank = 20000;
        else rank = history[(s > 0 ? 16384 : 0) + m] +
          s * (points[offset(p, to)] - points[offset(p, from)]);
        out.push((rank + 1024) * 16384 + m);
      }
      for (let i = 0; i < 90; i++) {
        const p = b[i], n = p * s;
        if (n <= 0 || n === UNKNOWN) continue;
        const t = n & 7;
        if (t === R || t === C) {
          for (let d = 0; d < 4; d++) {
            const line = rays[i][d];
            let screen = false;
            for (let j = 0; j < line.length; j++) {
              const to = line[j], q = b[to];
              if (!q) {
                if (!screen && !captures) add(i, to, p, q);
              } else if (t === R || screen) {
                add(i, to, p, q);
                break;
              } else screen = true;
            }
          }
        } else {
          let index = (s + 1) * 8 + t;
          if (hidden && n < 8 && (t === A || t === B)) index = t === A ? 24 : 25;
          const list = steps[index][i];
          for (let j = 0; j < list.length; j++) {
            const move = list[j], to = move & 127;
            if (!b[move >> 7]) add(i, to, p, b[to]);
          }
        }
      }
      return out.sort((a, b) => b - a);
    }

    let nodes = 0;
    const stop = {};
    function checkTime() { if (clock() >= until) throw stop; }
    path[0] = hash;
    locks[0] = lock;
    function negamax(s, depth, alpha, beta, ply, extensions) {
      if ((++nodes & 127) === 0) checkTime();
      for (let i = ply - 4; i >= 0; i -= 2) {
        if (path[i] === hash && locks[i] === lock) return 0;
      }
      path[ply] = hash;
      locks[ply] = lock;
      const check = checked(s);
      if (check && depth >= 0 && extensions > 0) { depth++; extensions--; }
      const slot = (hash ^ (s < 0 ? -1 : 0)) & (table.length - 1);
      const hit = table[slot];
      let pv = 0;
      if (hit && hit.hash === hash && hit.lock === lock && hit.side === s) {
        pv = hit.move;
        if (hit.depth >= depth && (hit.bound === 0 || (hit.bound > 0 ? hit.v >= beta : hit.v <= alpha))) {
          return hit.v;
        }
      }
      const quiet = depth <= 0 && !check;
      let best = -INF, bestMove = 0;
      const start = alpha;
      if (quiet || depth < (hard ? -6 : -2) || ply >= 32) {
        best = evaluate(s);
        if (!quiet || best >= beta || depth <= (hard ? -6 : -2) || ply >= 32) return best;
        if (best > alpha) alpha = best;
      }
      const moves = generate(s, ply, quiet, pv);
      let count = 0;
      for (let i = 0; i < moves.length; i++) {
        const m = moves[i] & 16383;
        const from = m >> 7, to = m & 127, p = b[from], q = b[to];
        const after = p * s > 8 ? unknown[s + 1] : p;
        change(from, to, p, q, after, 1);
        if (!checked(s)) {
          count++;
          let v;
          if (count === 1 || depth <= 1) {
            v = -negamax(-s, depth - 1, -beta, -alpha, ply + 1, extensions);
          } else {
            // 晚出现的安静着法先缩短一层，出现更强变化时按原深度重搜。
            const reduce = !check && !q && depth >= 3 && count > 6 && !checked(-s) ? 1 : 0;
            v = -negamax(-s, depth - 1 - reduce, -alpha - 1, -alpha, ply + 1, extensions);
            if (v > alpha && (reduce || v < beta)) {
              v = -negamax(-s, depth - 1, -beta, -alpha, ply + 1, extensions);
            }
          }
          change(from, to, p, q, after, -1);
          if (v > best) { best = v; bestMove = m; }
          if (v > alpha) alpha = v;
          if (alpha >= beta) {
            if (!q && depth > 0) {
              killers[ply] = m;
              const key = (s > 0 ? 16384 : 0) + m;
              history[key] = Math.min(12000, history[key] + depth * depth);
            }
            break;
          }
        } else change(from, to, p, q, after, -1);
      }
      if (!count && !quiet) return -MATE + ply;
      if (depth > 0 && Math.abs(best) < MATE - 64) {
        table[slot] = { hash, lock, side: s, move: bestMove, v: best, depth,
          bound: best >= beta ? 1 : best <= start ? -1 : 0 };
      }
      return best;
    }

    // 根节点按剩余棋子频数穷举翻开身份。更远的暗子在翻开前仍按位置行动，
    // 翻开后用池中均值和占位近似，只有身份唯一时才预测具体走法。
    let answer = quick;
    const maxDepth = hard ? 10 : 2;
    try {
      for (let depth = 1; depth <= maxDepth; depth++) {
        candidates.sort((a, b) => b.score - a.score);
        let best = -INF, selected = answer;
        for (const m of candidates) {
          checkTime();
          const { from, to } = m;
          const p = b[from], q = b[to];
          let v = 0;
          if (Math.abs(p) > 8) {
            for (const [after, n] of choices) {
              change(from, to, p, q, after, 1);
              const raw = -negamax(-root, depth - 1, -INF, INF, 1, hard ? 1 : 0);
              change(from, to, p, q, after, -1);
              const center = root * score;
              v += n * (choices.length === 1 ? raw :
                Math.max(center - 2400, Math.min(center + 2400, raw)));
            }
            v /= pool[turn].list.length;
          } else {
            change(from, to, p, q, p, 1);
            v = -negamax(-root, depth - 1, -INF, -Math.floor(best + m.cost), 1, hard ? 1 : 0);
            change(from, to, p, q, p, -1);
          }
          m.score = Math.abs(v) > MATE - 64 ? v : v - m.cost;
          if (m.score > best) { best = m.score; selected = m; }
        }
        answer = selected;
        if (best > MATE - 64) break;
      }
    } catch (e) {
      // 未结束的一轮不参与比较，返回最近一次完整搜索的结果。
      if (e !== stop) throw e;
    }
    return answer;
  }

  const api = Object.freeze({ choose });
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else globalThis.SumuBot = api;
}());
