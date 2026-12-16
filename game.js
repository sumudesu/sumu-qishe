'use strict';

// 与传输层无关的房间逻辑。room 可保存为 JSON，客户端只接收 snapshot()。
(function(){
const XQ = typeof module === 'undefined' ? globalThis.XQ : require('./engine.js');
const random = () => globalThis.crypto.getRandomValues(new Uint32Array(1))[0] / 2 ** 32;
const newCode = () => String(100000 + Math.floor(random() * 900000));
function newToken() {
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(24));
  return Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
}

function fail(status, message) {
  throw Object.assign(new Error(message), { status });
}
function player(name) {
  const cleaned = typeof name === 'string'
    ? name.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069<>]/gu, '').trim()
    : '';
  return { name: Array.from(cleaned).slice(0, 10).join('') || '棋友', token: newToken() };
}
function begin(room, now) {
  room.board = XQ.initial(room.mode, random);
  room.turn = 'r';
  room.status = room.r && room.b ? 'playing' : 'waiting';
  room.check = false;
  room.offer = null;
  room.rematch = { r: false, b: false };
  room.history = [];
  room.previous = [];
  room.keys = [XQ.key(room.board, room.turn)];
  room.quiet = 0;
  room.winner = null;
  room.reason = '';
  room.clocks = { r: room.minutes * 60_000, b: room.minutes * 60_000 };
  room.tick = now;
}
function finish(room, winner, reason) {
  room.status = 'ended';
  room.winner = winner;
  room.reason = reason;
  room.offer = null;
}
function color(room, token) {
  if (!token || typeof token !== 'string') return null;
  return room.r?.token === token ? 'r' : room.b?.token === token ? 'b' : null;
}
function remaining(room, now) {
  const left = { ...room.clocks };
  if (room.minutes && room.status === 'playing') {
    left[room.turn] = Math.max(0, left[room.turn] - Math.max(0, now - room.tick));
  }
  return left;
}
function snapshot(room, me, now) {
  return {
    code: room.code, mode: room.mode, minutes: room.minutes, me,
    players: { r: room.r?.name || null, b: room.b?.name || null },
    version: room.version, status: room.status, board: XQ.visible(room.board),
    turn: room.turn, check: room.check, history: room.history,
    offer: room.offer, rematch: room.rematch, winner: room.winner, reason: room.reason,
    clocks: remaining(room, now)
  };
}

function playMove(room, me, { from, to }) {
  if (room.turn !== me) fail(409, '请等待对手行棋。');
  const { board, mode } = room;
  if (![from, to].every(i => Number.isInteger(i) && i >= 0 && i < 90) ||
      board[from]?.c !== me || !XQ.legal(board, from, mode).includes(to)) {
    fail(400, '这一步不符合规则。');
  }
  const entry = { from, to, text: XQ.notation(board, from, to, mode) };
  const next = XQ.move(board, from, to, mode);
  if (board[to]) entry.capture = board[to].down ? '暗' : XQ.name(board[to]);
  if (board[from].down) entry.reveal = XQ.name(next[to]);
  if (mode === 'classic') {
    room.previous.push({ captured: board[to], check: room.check, quiet: room.quiet });
  }
  room.board = next;
  room.turn = XQ.other(me);
  room.history.push(entry);
  room.offer = null;
  room.check = XQ.inCheck(next, room.turn, mode);
  room.quiet = board[to] ? 0 : room.quiet + 1;
  const key = XQ.key(next, room.turn);
  room.keys.push(key);
  if (!XQ.hasMove(next, room.turn, mode)) finish(room, me, room.check ? '将死' : '困毙');
  else if (room.keys.filter(k => k === key).length >= 3) finish(room, null, '三次重复局面');
  else if (room.quiet >= 120) finish(room, null, '连续 120 步未吃子');
}
function undo(room, requester) {
  // 撤回到提议者上一手之前。棋钟继续计费，不能借悔棋获得额外时间。
  const count = room.turn === requester ? 2 : 1;
  if (room.mode !== 'classic' || room.history.length < count) fail(409, '当前无法悔棋。');
  room.board = room.board.slice();
  for (let i = 0; i < count; i++) {
    const { from, to } = room.history.pop();
    const before = room.previous.pop();
    room.board[from] = room.board[to];
    room.board[to] = before.captured;
    room.check = before.check;
    room.quiet = before.quiet;
    room.turn = XQ.other(room.turn);
    room.keys.pop();
  }
}
function applyAction(room, me, body, now) {
  const { action } = body;
  const other = XQ.other(me);
  // 两人几乎同时点“再来一局”时，后到的一条请求可直接接受前一条邀请。
  const simultaneous = action === 'rematch' && room.status === 'ended' &&
    room.rematch[other] && !room.rematch[me] && body.version === room.version - 1;
  const exiting = action === 'leave' && room.status === 'ended' && body.version === room.version - 1;
  if (body.version !== room.version && !simultaneous && !exiting) fail(409, '棋局已更新，请同步后重试。');
  room.clocks = remaining(room, now);
  room.tick = now;
  if (action === 'leave') {
    if (room.status === 'playing') finish(room, other, '对手离开');
    room[me] = null;
    room.rematch = { r: false, b: false };
    return;
  }
  if (action === 'rematch') {
    if (room.status !== 'ended') fail(409, '本局尚未结束。');
    if (!room[other]) fail(409, '对手已离开房间。');
    if (room.rematch[me]) fail(409, '已邀请对手再来一局。');
    room.rematch[me] = true;
    if (room.rematch[other]) {
      [room.r, room.b] = [room.b, room.r];
      begin(room, now);
    }
    return;
  }
  if (room.status !== 'playing') fail(409, '现在不能进行此操作。');
  switch (action) {
    case 'move':
      playMove(room, me, body);
      break;
    case 'resign':
      finish(room, other, '认输');
      break;
    case 'draw':
    case 'undo':
      if (room.offer) fail(409, '已有请求等待处理。');
      if (action === 'undo') {
        if (room.mode !== 'classic') fail(409, '揭棋翻开后无法悔棋。');
        if (room.history.length < (room.turn === me ? 2 : 1)) fail(409, '你还没有走过棋。');
      }
      room.offer = { type: action, by: me };
      break;
    case 'accept':
    case 'decline':
      if (room.offer?.by !== other) fail(409, '没有可处理的请求。');
      if (action === 'accept') {
        if (room.offer.type === 'draw') finish(room, null, '双方议和');
        else undo(room, other);
      }
      room.offer = null;
      break;
    default: fail(400, '操作无效。');
  }
}

function create(code, body, now) {
  const { mode, side = 'random', minutes = 0 } = body;
  if (!['classic', 'hidden'].includes(mode) || !['r', 'b', 'random'].includes(side) ||
      ![0, 10, 20, 30].includes(minutes)) fail(400, '房间选项有误。');
  const me = side === 'random' ? (random() < 0.5 ? 'r' : 'b') : side;
  const room = { code, mode, minutes, version: 1, r: null, b: null, seen: now };
  room[me] = player(body.name);
  begin(room, now);
  return { room, me };
}
function join(room, body, now) {
  if (room.status !== 'waiting') fail(409, '房间已满或棋局已结束。');
  const me = room.r ? 'b' : 'r';
  room[me] = player(body.name);
  room.status = 'playing';
  room.tick = room.seen = now;
  room.version++;
  return me;
}
function timeout(room, now) {
  if (room.status !== 'playing' || !room.minutes || remaining(room, now)[room.turn] > 0) return false;
  room.clocks[room.turn] = 0;
  finish(room, XQ.other(room.turn), '超时');
  room.version++;
  return true;
}
function act(room, me, body, now) {
  if (!['r', 'b'].includes(me) || !room[me]) fail(403, '席位已失效，请重新加入。');
  const token = room[me].token;
  applyAction(room, me, body, now);
  room.version++;
  room.seen = now;
  return color(room, token) || me;
}
const api = { create, join, color, snapshot, timeout, act, newCode, remaining };
if (typeof module !== 'undefined') module.exports = api;
else globalThis.LocalGame = api;
})();
