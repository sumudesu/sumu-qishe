// 人机练习只负责对局流程。电脑和玩家的着法均由相同的房间规则校验。
(function () {
  'use strict';
  const commonJS = typeof module !== 'undefined' && !!module.exports;
  const core = commonJS ? require('../game.js') : globalThis.LocalGame;
  const XQ = commonJS ? require('../engine.js') : globalThis.XQ;
  const levels = ['入门', '初级', '中级', '高级'];
  // 仅本机人机揭棋保留暗子历史。回退记录不进入房间数据、公开快照或电脑的输入。
  const hiddenTurns = new WeakMap();

  function botName(level) {
    if (!Number.isInteger(level) || level < 1 || level > levels.length) {
      throw new RangeError('请选择有效的电脑难度。');
    }
    return '电脑·' + levels[level - 1];
  }

  function start({ mode = 'classic', minutes = 0, side = 'r', level = 1, name } = {}, now = Date.now()) {
    const computer = botName(level);
    const { room, me } = core.create('', { mode, minutes, side, name }, now);
    core.join(room, { name: computer }, now);
    return { room, me, level };
  }

  function snapshot({ room, me }, now = Date.now()) {
    const state = core.snapshot(room, me, now);
    // 房间原地更新棋谱。保留独立副本，供界面比较相邻两帧、判断落子和悔棋。
    state.history = state.history.map(entry => ({ ...entry }));
    state.rematch = { ...state.rematch };
    return state;
  }

  function setLevel(game, level, now = Date.now()) {
    const { room, me } = game;
    room[XQ.other(me)].name = botName(level);
    game.level = level;
    room.version++;
    return snapshot(game, now);
  }

  function canUndo({ room, me }) {
    if (room.status !== 'playing') return false;
    if (room.mode === 'hidden') return hiddenTurns.has(room);
    return room.mode === 'classic' && room.history.length >= (room.turn === me ? 2 : 1);
  }

  function undoHidden(game, version, now) {
    const { room, me } = game;
    if (version !== room.version || !canUndo(game)) {
      throw Object.assign(new Error('当前无法悔棋。'), { status: 409 });
    }
    const saved = hiddenTurns.get(room);
    // 先按撤回前的行棋方扣时。保留最新难度与版本，重新轮到玩家。
    room.clocks = core.remaining(room, now);
    room.tick = room.seen = now;
    room.turn = me;
    room.board = saved.board;
    room.check = saved.check;
    room.quiet = saved.quiet;
    room.history.length = saved.plies;
    room.keys.length = saved.keyCount;
    room.version++;
    if (saved.previous) hiddenTurns.set(room, saved.previous);
    else hiddenTurns.delete(room);
  }

  function act(game, action, args = {}, now = Date.now()) {
    const { room, me } = game;
    if (core.timeout(room, now)) return snapshot(game, now);
    const bot = XQ.other(me);
    // 可传入计算开始时的版本，防止电脑在悔棋重走后提交旧答案。
    const version = args.version ?? room.version;
    switch (action) {
      case 'move':
      case 'bot': {
        // XQ.move 总是返回新棋盘，保留玩家走前的原盘即可精确恢复暗子和被吃子。
        const before = action === 'move' && room.mode === 'hidden' ? {
          board: room.board, check: room.check, quiet: room.quiet,
          plies: room.history.length, keyCount: room.keys.length, previous: hiddenTurns.get(room)
        } : null;
        core.act(room, action === 'move' ? me : bot,
          { action: 'move', version, from: args.from, to: args.to }, now);
        if (before) hiddenTurns.set(room, before);
        break;
      }
      case 'undo':
        if (room.mode === 'hidden') {
          undoHidden(game, version, now);
          break;
        }
        // 电脑随即接受。核心按当前轮次撤回一手或两手，保留双方实际耗时。
        core.act(room, me, { action: 'undo', version }, now);
        core.act(room, bot, { action: 'accept', version: room.version }, now);
        break;
      case 'resign':
        core.act(room, me, { action: 'resign', version }, now);
        break;
      default:
        throw new Error('人机练习不支持此操作。');
    }
    return snapshot(game, now);
  }

  const api = Object.freeze({ start, snapshot, act, canUndo, setLevel });
  if (commonJS) module.exports = api;
  else globalThis.Training = api;
}());
