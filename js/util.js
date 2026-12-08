/*
 * 通用工具：数学、随机数、矩阵、DOM、存储、环境检测、性能计时。
 * 语法保持 ES6 级别（不使用可选链 / 空值合并 / 对象展开），兼容较老的微信 X5 内核。
 */
(function (window) {
  'use strict';
  var XMAS = window.XMAS = window.XMAS || {};
  var TAU = Math.PI * 2;
  var U = {};

  /* ---------- 数学 ---------- */
  U.TAU = TAU;
  U.clamp = function (x, a, b) { return x < a ? a : (x > b ? b : x); };
  U.lerp = function (a, b, t) { return a + (b - a) * t; };
  U.smooth = function (x) {
    var t = U.clamp(x, 0, 1);
    return t * t * (3 - 2 * t);
  };
  U.easeOut = function (t) {
    t = U.clamp(t, 0, 1);
    return 1 - Math.pow(1 - t, 3);
  };
  /** 与帧率无关的指数趋近系数 */
  U.damp = function (rate, dt) { return 1 - Math.exp(-rate * dt); };

  /* ---------- 确定性随机数（xorshift32 + Box-Muller） ---------- */
  function RNG(seed) { this.s = (seed | 0) || 1; }
  RNG.prototype.rand = function () {
    var x = this.s;
    x ^= x << 13; x ^= x >>> 17; x ^= x << 5;
    this.s = x;
    return (x >>> 0) / 4294967296;
  };
  RNG.prototype.between = function (a, b) { return a + (b - a) * this.rand(); };
  RNG.prototype.int = function (n) { return Math.floor(this.rand() * n); };
  RNG.prototype.normal = function (mean, std) {
    var u1 = Math.max(1e-7, this.rand());
    var u2 = this.rand();
    return (mean || 0) + (std === undefined ? 1 : std) * Math.sqrt(-2 * Math.log(u1)) * Math.cos(TAU * u2);
  };
  RNG.prototype.pick = function (arr, weights) {
    if (!weights) return arr[this.int(arr.length)];
    var r = this.rand();
    for (var i = 0; i < arr.length; i++) {
      r -= weights[i];
      if (r <= 0) return arr[i];
    }
    return arr[arr.length - 1];
  };
  U.RNG = RNG;

  /* ---------- 4x4 矩阵（列主序 Float32Array） ---------- */
  var M = {};
  M.create = function () {
    var m = new Float32Array(16);
    m[0] = m[5] = m[10] = m[15] = 1;
    return m;
  };
  M.perspective = function (out, fovy, aspect, near, far) {
    var f = 1 / Math.tan(fovy / 2);
    var nf = 1 / (near - far);
    out[0] = f / aspect; out[1] = 0; out[2] = 0; out[3] = 0;
    out[4] = 0; out[5] = f; out[6] = 0; out[7] = 0;
    out[8] = 0; out[9] = 0; out[10] = (far + near) * nf; out[11] = -1;
    out[12] = 0; out[13] = 0; out[14] = 2 * far * near * nf; out[15] = 0;
    return out;
  };
  M.lookAt = function (out, eye, center, up) {
    var zx = eye[0] - center[0], zy = eye[1] - center[1], zz = eye[2] - center[2];
    var len = Math.sqrt(zx * zx + zy * zy + zz * zz) || 1;
    zx /= len; zy /= len; zz /= len;
    var xx = up[1] * zz - up[2] * zy;
    var xy = up[2] * zx - up[0] * zz;
    var xz = up[0] * zy - up[1] * zx;
    len = Math.sqrt(xx * xx + xy * xy + xz * xz) || 1;
    xx /= len; xy /= len; xz /= len;
    var yx = zy * xz - zz * xy;
    var yy = zz * xx - zx * xz;
    var yz = zx * xy - zy * xx;
    out[0] = xx; out[1] = yx; out[2] = zx; out[3] = 0;
    out[4] = xy; out[5] = yy; out[6] = zy; out[7] = 0;
    out[8] = xz; out[9] = yz; out[10] = zz; out[11] = 0;
    out[12] = -(xx * eye[0] + xy * eye[1] + xz * eye[2]);
    out[13] = -(yx * eye[0] + yy * eye[1] + yz * eye[2]);
    out[14] = -(zx * eye[0] + zy * eye[1] + zz * eye[2]);
    out[15] = 1;
    return out;
  };
  /** out = a * b（允许 out 与 a 或 b 相同） */
  M.mul = function (out, a, b) {
    var t = M._tmp || (M._tmp = new Float32Array(16));
    for (var c = 0; c < 4; c++) {
      var b0 = b[c * 4], b1 = b[c * 4 + 1], b2 = b[c * 4 + 2], b3 = b[c * 4 + 3];
      t[c * 4] = a[0] * b0 + a[4] * b1 + a[8] * b2 + a[12] * b3;
      t[c * 4 + 1] = a[1] * b0 + a[5] * b1 + a[9] * b2 + a[13] * b3;
      t[c * 4 + 2] = a[2] * b0 + a[6] * b1 + a[10] * b2 + a[14] * b3;
      t[c * 4 + 3] = a[3] * b0 + a[7] * b1 + a[11] * b2 + a[15] * b3;
    }
    for (var i = 0; i < 16; i++) out[i] = t[i];
    return out;
  };
  /** 世界坐标 -> 屏幕像素坐标；返回 {x, y, w, behind} */
  M.project = function (viewProj, x, y, z, width, height, out) {
    var cx = viewProj[0] * x + viewProj[4] * y + viewProj[8] * z + viewProj[12];
    var cy = viewProj[1] * x + viewProj[5] * y + viewProj[9] * z + viewProj[13];
    var cw = viewProj[3] * x + viewProj[7] * y + viewProj[11] * z + viewProj[15];
    out = out || {};
    out.behind = cw <= 0.0001;
    out.w = cw;
    var iw = cw > 0.0001 ? 1 / cw : 0;
    out.x = (cx * iw * 0.5 + 0.5) * width;
    out.y = (1 - (cy * iw * 0.5 + 0.5)) * height;
    return out;
  };
  U.mat4 = M;

  /* ---------- DOM ---------- */
  U.$ = function (sel, root) { return (root || document).querySelector(sel); };
  U.$$ = function (sel, root) {
    return Array.prototype.slice.call((root || document).querySelectorAll(sel));
  };
  U.on = function (el, type, fn, opts) {
    if (el) el.addEventListener(type, fn, opts === undefined ? false : opts);
  };
  U.show = function (el, visible) {
    if (!el) return;
    if (visible) el.classList.remove('hidden');
    else el.classList.add('hidden');
  };
  U.setText = function (el, text) {
    if (el && el.textContent !== text) el.textContent = text;
  };
  var toastTimer = 0;
  U.toast = function (message, ms) {
    var box = U.$('#toast');
    if (!box) return;
    box.textContent = message;
    box.classList.add('visible');
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(function () {
      box.classList.remove('visible');
    }, ms || 2200);
  };

  /* ---------- 本地存储（隐私模式下自动降级为内存） ---------- */
  var memoryStore = {};
  U.store = {
    get: function (key, fallback) {
      try {
        var raw = window.localStorage.getItem('xmas.' + key);
        return raw === null ? fallback : JSON.parse(raw);
      } catch (e) {
        return key in memoryStore ? memoryStore[key] : fallback;
      }
    },
    set: function (key, value) {
      memoryStore[key] = value;
      try {
        window.localStorage.setItem('xmas.' + key, JSON.stringify(value));
        return true;
      } catch (e) {
        return false;
      }
    },
    del: function (key) {
      delete memoryStore[key];
      try { window.localStorage.removeItem('xmas.' + key); } catch (e) { /* 忽略 */ }
    }
  };

  /* ---------- 运行环境 ---------- */
  var ua = (window.navigator && window.navigator.userAgent) || '';
  var coarse = !!(window.matchMedia && window.matchMedia('(pointer: coarse)').matches);
  U.env = {
    ua: ua,
    isWeChat: /MicroMessenger/i.test(ua),
    isIOS: /iPhone|iPad|iPod/i.test(ua) ||
      (window.navigator && window.navigator.platform === 'MacIntel' && (window.navigator.maxTouchPoints || 0) > 1),
    isAndroid: /Android|HarmonyOS/i.test(ua),
    isMobile: coarse || /Android|iPhone|iPad|iPod|Mobile|HarmonyOS/i.test(ua),
    supportsVibration: typeof window.navigator !== 'undefined' && typeof window.navigator.vibrate === 'function'
  };

  /* ---------- 性能计时 ---------- */
  var t0 = (window.performance && window.performance.now) ? window.performance.now() : Date.now();
  U.now = function () {
    return (window.performance && window.performance.now) ? window.performance.now() : Date.now();
  };
  U.perf = {
    bootAt: t0,
    marks: {},
    mark: function (name) { this.marks[name] = U.now(); },
    since: function (name) { return U.now() - (this.marks[name] || t0); },
    sinceBoot: function () { return U.now() - t0; }
  };

  XMAS.util = U;
})(window);
