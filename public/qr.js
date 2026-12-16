// 房间链接仅在本机编码。QR 字节模式，版本 2–6，四周保留四格静区。
(() => {
  'use strict';

  // 版本、块数、每块数据字节、每块纠错字节、纠错级别位（M 或 L）。
  const formats = [
    [2, 1, 28, 16, 0],
    [3, 1, 44, 26, 0],
    [4, 2, 32, 18, 0],
    [5, 2, 43, 24, 0],
    [6, 4, 27, 16, 0],
    [6, 2, 68, 18, 1]
  ];

  function multiply(a, b) {
    let result = 0;
    for (; b; b >>= 1) {
      if (b & 1) result ^= a;
      a = (a << 1) ^ ((a & 128) ? 0x11d : 0);
    }
    return result;
  }

  // 构造 Reed–Solomon 生成多项式，按块求余，再交织。
  function encode(url, count, dataSize, paritySize) {
    const data = new Uint8Array(count * dataSize);
    // 4 位字节模式 + 8 位长度。链接内容错开半字节写入，末尾留 4 位终止符。
    data[0] = 0x40 | (url.length >> 4);
    data[1] = url.length << 4;
    for (let i = 0; i < url.length; i++) {
      const code = url.charCodeAt(i);
      data[i + 1] |= code >> 4;
      data[i + 2] = code << 4;
    }
    for (let i = url.length + 2; i < data.length; i++) {
      data[i] = ((i - url.length) % 2) ? 0x11 : 0xec;
    }

    const poly = new Uint8Array(paritySize + 1);
    poly[0] = 1;
    for (let i = 1, root = 1; i <= paritySize; i++, root = multiply(root, 2)) {
      for (let j = i; j > 0; j--) poly[j] ^= multiply(poly[j - 1], root);
    }

    const output = new Uint8Array(count * (dataSize + paritySize));
    for (let block = 0; block < count; block++) {
      const remainder = new Uint8Array(dataSize + paritySize);
      remainder.set(data.subarray(block * dataSize, (block + 1) * dataSize));
      for (let i = 0; i < dataSize; i++) {
        output[i * count + block] = data[block * dataSize + i];
        const factor = remainder[i];
        for (let j = 1; j <= paritySize; j++) remainder[i + j] ^= multiply(factor, poly[j]);
      }
      for (let i = dataSize; i < remainder.length; i++) output[i * count + block] = remainder[i];
    }
    return output;
  }

  const masks = [
    (x, y) => (x + y) % 2,
    (x, y) => y % 2,
    (x, y) => x % 3,
    (x, y) => (x + y) % 3,
    (x, y) => (Math.floor(y / 2) + Math.floor(x / 3)) % 2,
    (x, y) => x * y % 2 + x * y % 3,
    (x, y) => (x * y % 2 + x * y % 3) % 2,
    (x, y) => ((x + y) % 2 + x * y % 3) % 2
  ];

  function matrix(n, bytes, level, mask) {
    const grid = Array.from({ length: n }, () => new Int8Array(n).fill(-1));
    function marker(cx, cy, radius) {
      for (let y = Math.max(0, cy - radius); y <= Math.min(n - 1, cy + radius); y++) {
        for (let x = Math.max(0, cx - radius); x <= Math.min(n - 1, cx + radius); x++) {
          const d = Math.max(Math.abs(x - cx), Math.abs(y - cy));
          grid[y][x] = radius === 4 ? +(d !== 4 && d !== 2) : +(d !== 1);
        }
      }
    }
    marker(3, 3, 4);
    marker(3, n - 4, 4);
    marker(n - 4, 3, 4);
    marker(n - 7, n - 7, 2);
    for (let i = 8; i < n - 8; i++) grid[i][6] = grid[6][i] = 1 - i % 2;
    grid[n - 8][8] = 1;

    // 两组格式信息，BCH(15,5) 编码。
    const header = (level << 3) | mask;
    let remainder = header << 10;
    for (let i = 14; i >= 10; i--) {
      if (remainder & (1 << i)) remainder ^= 0x537 << (i - 10);
    }
    const format = (header << 10) ^ remainder ^ 0x5412;
    for (let i = 0; i < 15; i++) {
      const bit = (format >> i) & 1;
      if (i < 8) {
        grid[i < 6 ? i : i + 1][8] = bit;
        grid[8][n - 1 - i] = bit;
      } else {
        grid[8][i === 8 ? 7 : 14 - i] = bit;
        grid[n - 15 + i][8] = bit;
      }
    }

    let pos = 0;
    let up = true;
    for (let right = n - 1; right > 0; right -= 2) {
      if (right === 6) right--;
      for (let row = 0; row < n; row++) {
        const y = up ? n - 1 - row : row;
        for (let x = right; x >= right - 1; x--) {
          if (grid[y][x] !== -1) continue;
          const bit = ((bytes[pos >> 3] || 0) >> (7 - pos % 8)) & 1;
          grid[y][x] = bit ^ +(masks[mask](x, y) === 0);
          pos++;
        }
      }
      up = !up;
    }
    return grid;
  }

  function penalty(grid) {
    const n = grid.length;
    let cost = 0, dark = 0;
    function line(values) {
      let run = 0, prev = -1, bits = 0;
      for (const value of values) {
        run = prev === value ? run + 1 : 1;
        prev = value;
        if (run >= 5) cost += run === 5 ? 3 : 1;
        bits = ((bits << 1) | value) & 0x7ff;
        if (bits === 0x05d || bits === 0x5d0) cost += 40;
      }
    }
    for (let y = 0; y < n; y++) {
      line(grid[y]);
      line(grid.map(row => row[y]));
      for (let x = 0; x < n; x++) {
        const v = grid[y][x];
        dark += v;
        if (x && y && grid[y - 1][x] === v && grid[y][x - 1] === v && grid[y - 1][x - 1] === v) cost += 3;
      }
    }
    return cost + Math.floor(Math.abs(20 * dark / (n * n) - 10)) * 10;
  }

  function makeQR(canvas, url) {
    if (typeof url !== 'string' || !/^[\x21-\x7e]+$/.test(url)) throw new TypeError('请使用已转义的邀请链接');
    const spec = formats.find(([, count, size]) => count * size >= url.length + 2);
    if (!spec) throw new RangeError('链接过长，请复制链接邀请');
    const [version, count, size, parity, level] = spec;
    const bytes = encode(url, count, size, parity);
    const n = 17 + 4 * version;
    let best, lowest = Infinity;
    for (let mask = 0; mask < masks.length; mask++) {
      const grid = matrix(n, bytes, level, mask);
      const score = penalty(grid);
      if (score < lowest) {
        best = grid;
        lowest = score;
      }
    }
    const scale = 8;
    canvas.width = canvas.height = (n + 8) * scale;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('暂时无法显示二维码，请复制链接邀请');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = '#10251f';
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < n; x++) {
        if (best[y][x]) ctx.fillRect((x + 4) * scale, (y + 4) * scale, scale, scale);
      }
    }
    return canvas;
  }

  if (typeof module !== 'undefined' && module.exports) module.exports = makeQR;
  else globalThis.makeQR = makeQR;
})();
