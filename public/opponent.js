'use strict';
(() => {
  let worker = null;
  let task = null;
  let sequence = 0;
  let supportsWorker = typeof Worker === 'function';
  const XQ = globalThis.XQ;

  function stop() {
    if (task) {
      clearTimeout(task.watch);
      clearTimeout(task.wait);
      task = null;
    }
    worker?.terminate();
    worker = null;
  }

  function valid(job, move) {
    return move && job.board[move.from]?.c === job.turn &&
      XQ.legal(job.board, move.from, job.mode).includes(move.to);
  }

  // 浏览器限制后台线程或网络加载失败时，保留短时间的本机计算。
  function fallback(job) {
    if (task !== job) return;
    if (worker) { worker.terminate(); worker = null; }
    let move;
    try {
      move = globalThis.SumuBot.choose(job.board, job.turn, job.mode, job.level,
        { history: job.history, timeMs: Math.min(210, job.timeMs) });
    } catch (e) { console.warn('备用棋力计算失败', e); }
    if (!valid(job, move)) {
      for (let from = 0; from < job.board.length; from++) {
        if (job.board[from]?.c !== job.turn) continue;
        const to = XQ.legal(job.board, from, job.mode)[0];
        if (to !== undefined) { move = { from, to }; break; }
      }
    }
    finish(job, move);
  }

  function finish(job, move) {
    if (task !== job) return;
    clearTimeout(job.watch);
    job.wait = setTimeout(() => {
      if (task !== job) return;
      task = null;
      job.done(move);
    }, Math.max(0, job.ready - performance.now()));
  }

  function prepare() {
    if (worker || !supportsWorker) return;
    try {
      const thread = worker = new Worker('/think.js?v=4');
      thread.onmessage = ({ data }) => {
        const current = task;
        if (worker !== thread || !current || current.id !== data.id) return;
        if (!valid(current, data.move)) fallback(current);
        else finish(current, data.move);
      };
      thread.onerror = (e) => {
        if (worker !== thread) return;
        e.preventDefault();
        supportsWorker = false;
        if (task) fallback(task);
        else stop();
      };
    } catch { supportsWorker = false; }
  }

  function think(state, level, done) {
    if (task) stop();
    const available = state.minutes ? Math.max(0, state.clocks[state.turn] - 125) : Infinity;
    const timeMs = Math.min([0, 40, 100, 320, 1300][level], available);
    const delay = Math.min([0, 470, 560, 660, 760][level], available);
    const data = {
      id: ++sequence, board: XQ.visible(state.board), turn: state.turn,
      mode: state.mode, history: state.history, level, timeMs
    };
    const job = task = { ...data, ready: performance.now() + delay, done };
    prepare();
    if (worker) {
      try {
        worker.postMessage(data);
        job.watch = setTimeout(() => fallback(job), Math.max(3800, timeMs + 2800));
        return;
      } catch { supportsWorker = false; }
    }
    job.watch = setTimeout(() => fallback(job), 20);
  }
  globalThis.Opponent = Object.freeze({ think, stop, prepare });
})();
