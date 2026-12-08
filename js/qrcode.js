/*!
 * qrcode.js — 零依赖 QR Code 编码器（ES5 语法，可直接 <script> 引入）
 *
 * 目标环境：微信内置浏览器（Android X5 内核 / iOS WKWebView）等老内核。
 * 不使用任何外部库、CDN 或网络请求；不依赖浏览器内置的文本编码器等新 API。
 *
 * 用法：
 *   var qr = XMAS.QRCode.encode(text, { ecc: 'M' });
 *   XMAS.QRCode.toCanvas(canvasEl, qr, { size: 240, margin: 4 });
 *
 * 规范依据：ISO/IEC 18004。字节模式 + UTF-8，不写 ECI 头。
 */
var XMAS;
if (typeof window !== 'undefined') {
  XMAS = window.XMAS = window.XMAS || {};
} else {
  XMAS = {}; // Node 下仅通过 module.exports 导出，便于测试
}

(function (XMAS) {
  'use strict';

  // ------------------------------------------------------------------
  // 1. 数据表
  // ------------------------------------------------------------------

  // 纠错等级下标：L=0 M=1 Q=2 H=3
  var ECC_INDEX = { L: 0, M: 1, Q: 2, H: 3 };
  // 格式信息里表示纠错等级的 2 位值（不是 0..3 的自然顺序）
  var ECC_FORMAT_BITS = [1, 0, 3, 2];

  // 下标 = [纠错等级][版本 - 1]
  // 每个纠错块的纠错码字数（所有块相同）
  var ECC_PER_BLOCK = [
    /* L */ [7, 10, 15, 20, 26, 18, 20, 24, 30, 18, 20, 24, 26, 30, 22, 24, 28, 30, 28, 28, 28, 28, 30, 30, 26, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
    /* M */ [10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26, 26, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28],
    /* Q */ [13, 22, 18, 26, 18, 24, 18, 22, 20, 24, 28, 26, 24, 20, 30, 24, 28, 28, 26, 30, 28, 30, 30, 30, 30, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
    /* H */ [17, 28, 22, 16, 22, 28, 26, 26, 24, 28, 24, 28, 22, 24, 24, 30, 28, 28, 26, 28, 30, 24, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30]
  ];
  // 纠错块数量
  var NUM_BLOCKS = [
    /* L */ [1, 1, 1, 1, 1, 2, 2, 2, 2, 4, 4, 4, 4, 4, 6, 6, 6, 6, 7, 8, 8, 9, 9, 10, 12, 12, 12, 13, 14, 15, 16, 17, 18, 19, 19, 20, 21, 22, 24, 25],
    /* M */ [1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16, 17, 17, 18, 20, 21, 23, 25, 26, 28, 29, 31, 33, 35, 37, 38, 40, 43, 45, 47, 49],
    /* Q */ [1, 1, 2, 2, 4, 4, 6, 6, 8, 8, 8, 10, 12, 16, 12, 17, 16, 18, 21, 20, 23, 23, 25, 27, 29, 34, 34, 35, 38, 40, 43, 45, 48, 51, 53, 56, 59, 62, 65, 68],
    /* H */ [1, 1, 2, 4, 4, 4, 5, 6, 8, 8, 11, 11, 16, 16, 18, 16, 19, 21, 25, 25, 25, 34, 30, 32, 35, 37, 40, 42, 45, 48, 51, 54, 57, 60, 63, 66, 70, 74, 77, 81]
  ];

  // 掩码惩罚权重（规范 4 条规则）
  var PENALTY_N1 = 3;
  var PENALTY_N2 = 3;
  var PENALTY_N3 = 40;
  var PENALTY_N4 = 10;

  // ------------------------------------------------------------------
  // 2. 基础工具
  // ------------------------------------------------------------------

  /** 手工 UTF-8 编码（不依赖浏览器内置编码器，老 WebView 缺失）。孤立代理项按 U+FFFD 处理。 */
  function utf8Bytes(str) {
    var out = [];
    var i, c, c2, cp;
    for (i = 0; i < str.length; i++) {
      c = str.charCodeAt(i);
      cp = c;
      if (c >= 0xD800 && c <= 0xDBFF) {
        c2 = i + 1 < str.length ? str.charCodeAt(i + 1) : 0;
        if (c2 >= 0xDC00 && c2 <= 0xDFFF) {
          cp = (c - 0xD800) * 0x400 + (c2 - 0xDC00) + 0x10000;
          i++;
        } else {
          cp = 0xFFFD;
        }
      } else if (c >= 0xDC00 && c <= 0xDFFF) {
        cp = 0xFFFD;
      }
      if (cp < 0x80) {
        out.push(cp);
      } else if (cp < 0x800) {
        out.push(0xC0 | (cp >> 6), 0x80 | (cp & 0x3F));
      } else if (cp < 0x10000) {
        out.push(0xE0 | (cp >> 12), 0x80 | ((cp >> 6) & 0x3F), 0x80 | (cp & 0x3F));
      } else {
        out.push(0xF0 | (cp >> 18), 0x80 | ((cp >> 12) & 0x3F), 0x80 | ((cp >> 6) & 0x3F), 0x80 | (cp & 0x3F));
      }
    }
    return out;
  }

  /** 位写入器：按大端顺序追加 nbits 位。 */
  function BitWriter() {
    this.bytes = [];
    this.len = 0;
  }
  BitWriter.prototype.put = function (value, nbits) {
    for (var i = nbits - 1; i >= 0; i--) {
      var idx = this.len >> 3;
      if ((this.len & 7) === 0) {
        this.bytes[idx] = 0;
      }
      this.bytes[idx] |= ((value >>> i) & 1) << (7 - (this.len & 7));
      this.len++;
    }
  };

  // ------------------------------------------------------------------
  // 3. 功能图案（定位/校正/时序/格式/版本信息）
  // ------------------------------------------------------------------

  /**
   * 画出除数据以外的全部功能图案，同时标记 isFunc（数据区 = !isFunc）。
   * 格式信息先按 mask=0 写入占位，稍后在掩码阶段重写。
   */
  function buildFunctionPatterns(version) {
    var size = 17 + version * 4;
    var modules = new Uint8Array(size * size);
    var isFunc = new Uint8Array(size * size);
    var i, j, x, y, dx, dy;

    function setFunc(px, py, dark) {
      var k = py * size + px;
      modules[k] = dark ? 1 : 0;
      isFunc[k] = 1;
    }

    // 时序图案：第 6 行 / 第 6 列交替黑白。
    // 必须先画，探测图形会覆盖掉落在其区域内的时序模块。
    for (i = 0; i < size; i++) {
      setFunc(6, i, i % 2 === 0);
      setFunc(i, 6, i % 2 === 0);
    }

    // 三个探测图形（7x7）连同外侧 1 模块宽的白色分隔带：
    // 到中心的切比雪夫距离为 2 或 4 时为白，其余为黑。
    function drawFinder(cx, cy) {
      for (dy = -4; dy <= 4; dy++) {
        for (dx = -4; dx <= 4; dx++) {
          x = cx + dx;
          y = cy + dy;
          if (x < 0 || y < 0 || x >= size || y >= size) continue;
          var dist = Math.max(Math.abs(dx), Math.abs(dy));
          setFunc(x, y, dist !== 2 && dist !== 4);
        }
      }
    }
    drawFinder(3, 3);
    drawFinder(size - 4, 3);
    drawFinder(3, size - 4);

    // 校正图形（5x5）：外环与中心点为黑，其余为白
    function drawAlignment(cx, cy) {
      for (dy = -2; dy <= 2; dy++) {
        for (dx = -2; dx <= 2; dx++) {
          setFunc(cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
        }
      }
    }

    // 校正图形中心坐标（升序），版本 1 没有
    var align = alignmentPositions(version, size);
    for (i = 0; i < align.length; i++) {
      for (j = 0; j < align.length; j++) {
        // 与探测图形重叠的三个角不画
        if ((i === 0 && j === 0) || (i === 0 && j === align.length - 1) ||
            (i === align.length - 1 && j === 0)) continue;
        drawAlignment(align[i], align[j]);
      }
    }

    drawFormatBits(modules, isFunc, size, 0, 0); // 占位，稍后重写

    if (version >= 7) {
      drawVersionBits(modules, isFunc, size, version);
    }

    return { size: size, modules: modules, isFunc: isFunc };
  }

  /** 各版本校正图形中心坐标（升序，含首尾 6 与 size-7）。 */
  function alignmentPositions(version, size) {
    if (version < 2) return [];
    var numAlign = Math.floor(version / 7) + 2;
    // 相邻校正图形中心间距（取偶数）；版本 32 是规范里的特例
    var step = version === 32 ? 26
      : Math.floor((version * 4 + numAlign * 2 + 1) / (numAlign * 2 - 2)) * 2;
    var pos = [];
    var p = size - 7;
    for (var i = 0; i < numAlign - 1; i++) {
      pos.push(p);
      p -= step;
    }
    pos.push(6);
    return pos.reverse();
  }

  /**
   * 格式信息：BCH(15,5) 编码后与 0x5412 异或（掩码图样）。
   * 15 位分两份写入：左上角探测图形旁 + 右上/左下角。
   */
  function drawFormatBits(modules, isFunc, size, eccIndex, mask) {
    var data = (ECC_FORMAT_BITS[eccIndex] << 3) | mask;
    var rem = data;
    for (var i = 0; i < 10; i++) {
      rem = (rem << 1) ^ ((rem >>> 9) * 0x537); // 生成多项式 x^10+x^8+x^5+x^4+x^2+x+1
    }
    var bits = ((data << 10) | rem) ^ 0x5412;

    function put(px, py, bit) {
      var k = py * size + px;
      modules[k] = bit;
      isFunc[k] = 1;
    }

    // 第一份（左上）
    for (i = 0; i <= 5; i++) put(8, i, (bits >>> i) & 1);
    put(8, 7, (bits >>> 6) & 1);
    put(8, 8, (bits >>> 7) & 1);
    put(7, 8, (bits >>> 8) & 1);
    for (i = 9; i < 15; i++) put(14 - i, 8, (bits >>> i) & 1);

    // 第二份（右上 + 左下）
    for (i = 0; i < 8; i++) put(size - 1 - i, 8, (bits >>> i) & 1);
    for (i = 8; i < 15; i++) put(8, size - 15 + i, (bits >>> i) & 1);
    put(8, size - 8, 1); // 固定为黑
  }

  /** 版本信息（版本 >= 7）：BCH(18,6) 编码，右上与左下各一份。 */
  function drawVersionBits(modules, isFunc, size, version) {
    var rem = version;
    for (var i = 0; i < 12; i++) {
      rem = (rem << 1) ^ ((rem >>> 11) * 0x1F25); // 生成多项式 x^12+x^11+x^10+x^9+x^8+x^5+x^2+1
    }
    var bits = (version << 12) | rem;
    for (i = 0; i < 18; i++) {
      var bit = (bits >>> i) & 1;
      var a = size - 11 + (i % 3);
      var b = Math.floor(i / 3);
      var k1 = b * size + a;
      var k2 = a * size + b;
      modules[k1] = bit;
      isFunc[k1] = 1;
      modules[k2] = bit;
      isFunc[k2] = 1;
    }
  }

  // ------------------------------------------------------------------
  // 4. 容量
  // ------------------------------------------------------------------

  // 各版本总码字数（数据 + 纠错），懒计算并缓存
  var TOTAL_CODEWORDS = [0];

  function totalCodewords(version) {
    if (TOTAL_CODEWORDS[version]) return TOTAL_CODEWORDS[version];
    var base = buildFunctionPatterns(version);
    var free = 0;
    for (var i = 0; i < base.isFunc.length; i++) {
      if (!base.isFunc[i]) free++;
    }
    // 剩余不足 8 位的模块是规范的 remainder bits，不承载数据
    TOTAL_CODEWORDS[version] = Math.floor(free / 8);
    return TOTAL_CODEWORDS[version];
  }

  function dataCodewords(version, eccIndex) {
    return totalCodewords(version) - ECC_PER_BLOCK[eccIndex][version - 1] * NUM_BLOCKS[eccIndex][version - 1];
  }

  // ------------------------------------------------------------------
  // 5. Reed–Solomon 纠错
  // ------------------------------------------------------------------

  /** GF(256) 乘法，本原多项式 0x11D；不变量：z 始终 < 256。 */
  function gfMul(x, y) {
    var z = 0;
    for (var i = 7; i >= 0; i--) {
      z = (z << 1) ^ ((z >>> 7) * 0x11D);
      z ^= ((y >>> i) & 1) * x;
    }
    return z;
  }

  /** 生成多项式 (x-α^0)(x-α^1)...(x-α^(degree-1)) 的系数，最高次项省略（恒为 1）。 */
  function rsDivisor(degree) {
    var result = [];
    for (var i = 0; i < degree; i++) result[i] = 0;
    result[degree - 1] = 1;
    var root = 1;
    for (var d = 0; d < degree; d++) {
      for (var j = 0; j < result.length; j++) {
        result[j] = gfMul(result[j], root);
        if (j + 1 < result.length) result[j] ^= result[j + 1];
      }
      root = gfMul(root, 0x02);
    }
    return result;
  }

  /** 多项式除法取余：得到 degree 个纠错码字。 */
  function rsRemainder(data, divisor) {
    var result = [];
    for (var i = 0; i < divisor.length; i++) result[i] = 0;
    for (var k = 0; k < data.length; k++) {
      var factor = data[k] ^ result[0];
      for (var j = 0; j < result.length - 1; j++) result[j] = result[j + 1];
      result[result.length - 1] = 0;
      for (j = 0; j < result.length; j++) result[j] ^= gfMul(divisor[j], factor);
    }
    return result;
  }

  // ------------------------------------------------------------------
  // 6. 数据码字与交织
  // ------------------------------------------------------------------

  /** 字节模式：模式指示符 + 字符计数 + 数据 + 结束符 + 填充码字。 */
  function buildDataCodewords(bytes, version, eccIndex) {
    var capacityBits = dataCodewords(version, eccIndex) * 8;
    var w = new BitWriter();
    w.put(4, 4); // 字节模式 0100
    w.put(bytes.length, version < 10 ? 8 : 16);
    for (var i = 0; i < bytes.length; i++) w.put(bytes[i], 8);

    // 结束符：最多 4 个 0（空间不足 4 位时补满为止）
    w.put(0, Math.min(4, capacityBits - w.len));
    // 补齐到整字节
    while (w.len % 8 !== 0) w.put(0, 1);
    // 交替填充 0xEC / 0x11
    var pad = 0;
    while (w.len < capacityBits) {
      w.put(pad++ % 2 === 0 ? 0xEC : 0x11, 8);
    }
    return w.bytes;
  }

  /**
   * 分块 + RS + 交织，得到按规范顺序排列的全部码字。
   * 短块在前、长块在后；先交织数据码字，再交织纠错码字。
   */
  function buildCodewords(dataCw, version, eccIndex) {
    var total = totalCodewords(version);
    var numBlocks = NUM_BLOCKS[eccIndex][version - 1];
    var eccLen = ECC_PER_BLOCK[eccIndex][version - 1];
    var numLong = total % numBlocks; // 多一个码字的长块数量
    var shortLen = Math.floor(total / numBlocks);
    var divisor = rsDivisor(eccLen);

    var blocks = [];
    var offset = 0;
    var maxData = 0;
    for (var b = 0; b < numBlocks; b++) {
      var dataLen = (b < numBlocks - numLong ? shortLen : shortLen + 1) - eccLen;
      var d = [];
      for (var i = 0; i < dataLen; i++) d.push(dataCw[offset + i]);
      offset += dataLen;
      if (dataLen > maxData) maxData = dataLen;
      blocks.push({ data: d, ecc: rsRemainder(d, divisor) });
    }

    var out = [];
    var r, k;
    for (k = 0; k < maxData; k++) {
      for (r = 0; r < numBlocks; r++) {
        if (k < blocks[r].data.length) out.push(blocks[r].data[k]);
      }
    }
    for (k = 0; k < eccLen; k++) {
      for (r = 0; r < numBlocks; r++) out.push(blocks[r].ecc[k]);
    }
    return out;
  }

  /** 蛇形（Z 字）填充数据区：从右下角起，自下而上、自右向左两列一组。 */
  function placeCodewords(modules, isFunc, size, codewords) {
    var bitIndex = 0;
    var totalBits = codewords.length * 8;
    for (var right = size - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5; // 跳过纵向时序图案所在列
      for (var vert = 0; vert < size; vert++) {
        for (var j = 0; j < 2; j++) {
          var x = right - j;
          var upward = ((right + 1) & 2) === 0;
          var y = upward ? size - 1 - vert : vert;
          var k = y * size + x;
          if (!isFunc[k] && bitIndex < totalBits) {
            modules[k] = (codewords[bitIndex >> 3] >>> (7 - (bitIndex & 7))) & 1;
            bitIndex++;
          }
        }
      }
    }
  }

  // ------------------------------------------------------------------
  // 7. 掩码与惩罚评分
  // ------------------------------------------------------------------

  function maskTest(mask, x, y) {
    switch (mask) {
      case 0: return (x + y) % 2 === 0;
      case 1: return y % 2 === 0;
      case 2: return x % 3 === 0;
      case 3: return (x + y) % 3 === 0;
      case 4: return (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0;
      case 5: return (x * y) % 2 + (x * y) % 3 === 0;
      case 6: return ((x * y) % 2 + (x * y) % 3) % 2 === 0;
      default: return ((x + y) % 2 + (x * y) % 3) % 2 === 0;
    }
  }

  /** 只对数据区取反；连续执行两次即还原。 */
  function applyMask(modules, isFunc, size, mask) {
    for (var y = 0; y < size; y++) {
      for (var x = 0; x < size; x++) {
        var k = y * size + x;
        if (!isFunc[k] && maskTest(mask, x, y)) modules[k] = modules[k] ? 0 : 1;
      }
    }
  }

  // 规则 3 辅助：把一段同色 run 压入 7 格历史队列（首段补一段亮边）
  function pushRun(history, len, size) {
    if (history[0] === 0) len += size;
    for (var i = 6; i > 0; i--) history[i] = history[i - 1];
    history[0] = len;
  }

  // 规则 3 辅助：历史队列中是否存在 1:1:3:1:1 且一侧有 >=4 倍亮边
  function countFinderLike(history) {
    var n = history[1];
    var core = n > 0 && history[2] === n && history[3] === n * 3 && history[4] === n && history[5] === n;
    if (!core) return 0;
    return (history[0] >= n * 4 && history[6] >= n ? 1 : 0) +
           (history[6] >= n * 4 && history[0] >= n ? 1 : 0);
  }

  function penaltyScore(modules, size) {
    var score = 0;
    var pass, a, b, k, m;

    // 规则 1（连续同色 >=5）与规则 3（类探测图形），行、列各扫一遍
    for (pass = 0; pass < 2; pass++) {
      for (a = 0; a < size; a++) {
        var history = [0, 0, 0, 0, 0, 0, 0];
        var runColor = 0;
        var runLen = 0;
        for (b = 0; b < size; b++) {
          m = pass === 0 ? modules[a * size + b] : modules[b * size + a];
          if (m === runColor) {
            runLen++;
            if (runLen === 5) score += PENALTY_N1;
            else if (runLen > 5) score++;
          } else {
            pushRun(history, runLen, size);
            if (!runColor) score += countFinderLike(history) * PENALTY_N3;
            runColor = m;
            runLen = 1;
          }
        }
        if (runColor) {
          pushRun(history, runLen, size);
          runLen = 0;
        }
        pushRun(history, runLen + size, size); // 末尾补一段亮边
        score += countFinderLike(history) * PENALTY_N3;
      }
    }

    // 规则 2：2x2 同色块
    for (a = 0; a < size - 1; a++) {
      for (b = 0; b < size - 1; b++) {
        k = a * size + b;
        var c = modules[k];
        if (c === modules[k + 1] && c === modules[k + size] && c === modules[k + size + 1]) {
          score += PENALTY_N2;
        }
      }
    }

    // 规则 4：黑模块占比偏离 50% 的程度（每 5% 一个台阶）
    var dark = 0;
    for (k = 0; k < modules.length; k++) dark += modules[k];
    var total = size * size;
    var steps = Math.floor((Math.abs(dark * 20 - total * 10) + total - 1) / total) - 1;
    score += steps * PENALTY_N4;

    return score;
  }

  // ------------------------------------------------------------------
  // 8. 公开 API
  // ------------------------------------------------------------------

  function encode(text, opts) {
    opts = opts || {};
    var ecc = opts.ecc === undefined || opts.ecc === null ? 'M' : String(opts.ecc).toUpperCase();
    if (!(ecc in ECC_INDEX)) {
      throw new Error('qrcode: 未知的纠错等级 "' + opts.ecc + '"（可选 L/M/Q/H）');
    }
    var eccIndex = ECC_INDEX[ecc];
    var minVersion = opts.minVersion > 0 ? Math.max(1, opts.minVersion | 0) : 1;
    var maxVersion = opts.maxVersion > 0 ? Math.min(40, opts.maxVersion | 0) : 40;

    var bytes = utf8Bytes(text === undefined || text === null ? '' : String(text));

    // 选出版本范围内能装下数据的最小版本
    var version = 0;
    for (var v = minVersion; v <= maxVersion; v++) {
      var countBits = v < 10 ? 8 : 16;
      if (bytes.length >= (1 << countBits)) continue; // 字符计数位不够
      if (4 + countBits + bytes.length * 8 <= dataCodewords(v, eccIndex) * 8) {
        version = v;
        break;
      }
    }
    if (!version) {
      throw new Error('qrcode: 内容过长，版本 ' + minVersion + '~' + maxVersion +
        '（纠错 ' + ecc + '）放不下 ' + bytes.length + ' 字节');
    }

    var base = buildFunctionPatterns(version);
    var size = base.size;
    var modules = base.modules;
    var isFunc = base.isFunc;

    var codewords = buildCodewords(buildDataCodewords(bytes, version, eccIndex), version, eccIndex);
    placeCodewords(modules, isFunc, size, codewords);

    // 8 种掩码逐一评分，取惩罚最小者（格式信息一并写入后评分）
    var bestMask = 0;
    var bestScore = Infinity;
    for (var mask = 0; mask < 8; mask++) {
      applyMask(modules, isFunc, size, mask);
      drawFormatBits(modules, isFunc, size, eccIndex, mask);
      var s = penaltyScore(modules, size);
      if (s < bestScore) {
        bestScore = s;
        bestMask = mask;
      }
      applyMask(modules, isFunc, size, mask); // 还原
    }
    applyMask(modules, isFunc, size, bestMask);
    drawFormatBits(modules, isFunc, size, eccIndex, bestMask);

    return {
      version: version,
      size: size,
      ecc: ecc,
      modules: modules,
      get: function (x, y) {
        return x >= 0 && y >= 0 && x < size && y < size && modules[y * size + x] === 1;
      }
    };
  }

  // 圆角矩形路径（老内核没有 ctx.roundRect）
  function roundRectPath(ctx, x, y, w, h, r) {
    if (r <= 0) {
      ctx.rect(x, y, w, h);
      return;
    }
    r = Math.min(r, w / 2, h / 2);
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y);
    ctx.arcTo(x + w, y, x + w, y + r, r);
    ctx.lineTo(x + w, y + h - r);
    ctx.arcTo(x + w, y + h, x + w - r, y + h, r);
    ctx.lineTo(x + r, y + h);
    ctx.arcTo(x, y + h, x, y + h - r, r);
    ctx.lineTo(x, y + r);
    ctx.arcTo(x, y, x + r, y, r);
    ctx.closePath();
  }

  function toCanvas(canvas, qr, opts) {
    opts = opts || {};
    var cssSize = opts.size > 0 ? opts.size : 240;
    var margin = opts.margin === undefined || opts.margin === null ? 4 : Math.max(2, opts.margin);
    var dark = opts.dark || '#000000';
    var light = opts.light === undefined ? '#ffffff' : opts.light;
    var rounded = opts.rounded > 0 ? Math.min(1, opts.rounded) : 0;
    var logo = opts.logo || null;

    var dpr = (typeof window !== 'undefined' && window.devicePixelRatio) || 1;
    if (dpr > 3) dpr = 3;
    var px = Math.max(1, Math.round(cssSize * dpr));
    canvas.width = px;
    canvas.height = px;
    if (canvas.style) {
      canvas.style.width = cssSize + 'px';
      canvas.style.height = cssSize + 'px';
    }

    var ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, px, px);
    if (light) {
      ctx.fillStyle = light;
      ctx.fillRect(0, 0, px, px);
    }

    var scale = px / (qr.size + margin * 2); // 每个模块的像素边长
    var r = rounded * scale * 0.5;
    var x, y;

    ctx.fillStyle = dark;
    ctx.beginPath();
    for (y = 0; y < qr.size; y++) {
      for (x = 0; x < qr.size; x++) {
        if (qr.get(x, y)) {
          roundRectPath(ctx, (x + margin) * scale, (y + margin) * scale, scale, scale, r);
        }
      }
    }
    ctx.fill();

    if (r > 0) {
      // 圆角会在相邻黑模块之间留下缺口，补上接缝使其连成一体
      for (y = 0; y < qr.size; y++) {
        for (x = 0; x < qr.size; x++) {
          if (!qr.get(x, y)) continue;
          var ox = (x + margin) * scale;
          var oy = (y + margin) * scale;
          if (qr.get(x + 1, y)) {
            ctx.fillRect(ox + scale - r, oy, r * 2, r);
            ctx.fillRect(ox + scale - r, oy + scale - r, r * 2, r);
          }
          if (qr.get(x, y + 1)) {
            ctx.fillRect(ox, oy + scale - r, r, r * 2);
            ctx.fillRect(ox + scale - r, oy + scale - r, r, r * 2);
          }
        }
      }
    }

    if (logo && (qr.ecc === 'H' || qr.ecc === 'Q')) {
      var logoSize = Math.floor(qr.size * scale * 0.22);
      var pad = Math.max(2, Math.round(logoSize * 0.08));
      var plate = logoSize + pad * 2;
      var left = (px - plate) / 2;
      ctx.fillStyle = light || '#ffffff';
      ctx.beginPath();
      roundRectPath(ctx, left, left, plate, plate, plate * 0.12);
      ctx.fill();
      ctx.drawImage(logo, (px - logoSize) / 2, (px - logoSize) / 2, logoSize, logoSize);
    }

    return canvas;
  }

  XMAS.QRCode = {
    encode: encode,
    toCanvas: toCanvas
  };
})(XMAS);

if (typeof module !== 'undefined' && module.exports) {
  module.exports = XMAS.QRCode;
}
