'use strict';
importScripts('/engine.js','/bot.js');

// 主线程只发送双方都能看到的棋盘和记录，不传棋局对象或随机种子。
self.onmessage = ({ data: job }) => {
  const { id, board, turn, mode, level, history, timeMs } = job;
  const move = self.SumuBot.choose(board, turn, mode, level, { history, timeMs });
  self.postMessage({ id, move });
};
