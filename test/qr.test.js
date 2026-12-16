'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const makeQR = require('../public/qr.js');

function render(url) {
  const canvas = {
    getContext(type) {
      assert.equal(type, '2d');
      return this;
    },
    fillRect(x, y, w, h) {
      if (!this.grid) {
        assert.equal(this.fillStyle, '#fff');
        assert.equal(this.width, this.height);
        assert.deepEqual([x, y, w, h], [0, 0, this.width, this.height]);
        this.n = this.width / 8 - 8;
        this.grid = Buffer.alloc(this.n * this.n);
        return;
      }
      assert.deepEqual([w, h, x % 8, y % 8], [8, 8, 0, 0]);
      assert.ok(x >= 32 && y >= 32 && x + w <= this.width - 32 && y + h <= this.height - 32);
      this.grid[(y / 8 - 4) * this.n + x / 8 - 4] = 1;
    }
  };
  makeQR(canvas, url);
  return createHash('sha256').update(canvas.grid).digest('hex');
}

test('邀请二维码与独立编码器逐格一致，保留四格静区', () => {
  // 参考值为 ReportLab QR8bitByte 在相同版本、纠错级别、掩码下的矩阵哈希。
  const vectors = [
    [26, 'af0812bac4fe556d35976901971f29d83cc3afae70ed9f1ad8f16d99f71ea845'], // 2-M, 2
    [42, '2191d465e6cd78195b7bfdef879c79aa3b6eae1530d3c46b0369f755906941c9'], // 3-M, 3
    [62, 'd4c3c5d71d20336f9dbb67d9ba692d105e0a8f826a4f80db709283ea62704750'], // 4-M, 2
    [84, '36acf25e455a9c1cdf2c61595af79337bad0143e2262312550954e81cd1d07db'], // 5-M, 2
    [106, '47ffacec39838ae784d3e6dea0486aa113784d9630e56bfdac4fa6af8c16aca7'], // 6-M, 2
    [134, '2bebc40fedfe7a8c5eb3ef923c564107a848074e2fa8837835c2d2cacbad8c3d'] // 6-L, 2
  ];
  for (const [length, expected] of vectors) {
    assert.equal(render('https://test.demo/'.padEnd(length, '1')), expected);
  }
});

test('拒绝无效或过长的邀请链接，不截断信息', () => {
  for (const bad of ['', null, undefined, 'https://苏木.test', 'a b']) {
    assert.throws(() => render(bad), TypeError);
  }
  assert.throws(() => render('https://test.demo/'.padEnd(135, 'x')), RangeError);
});
