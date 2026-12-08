/*
 * 动态点精灵特效：点击撒落的 3D 星光、划过夜空的流星。
 * 与烟花共用同一个「柔光点」着色器，粒子状态在 CPU 上模拟，每帧上传。
 */
(function (window) {
  'use strict';
  var XMAS = window.XMAS = window.XMAS || {};
  var U = XMAS.util;
  var TAU = U.TAU;

  var GLOW_VS = [
    'precision highp float;',
    'attribute vec3 a_pos;',
    'attribute vec4 a_color;',
    'attribute float a_size;',
    'uniform mat4 u_viewProj;',
    'uniform float u_pixelScale;',
    'varying vec4 v_color;',
    '',
    'void main() {',
    '  vec4 clip = u_viewProj * vec4(a_pos, 1.0);',
    '  gl_Position = clip;',
    '  gl_PointSize = clamp(a_size * u_pixelScale / max(clip.w, 0.1), 1.0, 64.0);',
    '  v_color = a_color;',
    '}'
  ].join('\n');

  var GLOW_FS = [
    XMAS.FS_PRECISION,
    'uniform float u_hdrScale;',
    'varying vec4 v_color;',
    '',
    'void main() {',
    '  vec2 p = gl_PointCoord * 2.0 - 1.0;',
    '  float rr = dot(p, p);',
    '  if (rr > 1.0) discard;',
    '  float glow = 0.95 * exp(-rr * 7.0) + 0.03 * exp(-rr * 2.0);',
    '  gl_FragColor = vec4(v_color.rgb * glow * v_color.a * u_hdrScale, 1.0);',
    '}'
  ].join('\n');

  var STRIDE = 8; // x, y, z, r, g, b, a, size

  /** 复用的点精灵池：begin -> push * n -> draw */
  function PointPool(glx, capacity) {
    this.glx = glx;
    this.capacity = capacity;
    this.data = new Float32Array(capacity * STRIDE);
    this.count = 0;
    this.program = null;
    this.buffer = null;
  }
  PointPool.prototype.initGL = function () {
    this.program = this.glx.program(GLOW_VS, GLOW_FS, ['a_pos', 'a_color', 'a_size']);
    this.buffer = this.glx.buffer(this.data, true);
  };
  PointPool.prototype.begin = function () { this.count = 0; };
  PointPool.prototype.push = function (x, y, z, r, g, b, a, size) {
    if (this.count >= this.capacity) return;
    var o = this.count * STRIDE;
    var d = this.data;
    d[o] = x; d[o + 1] = y; d[o + 2] = z;
    d[o + 3] = r; d[o + 4] = g; d[o + 5] = b; d[o + 6] = a;
    d[o + 7] = size;
    this.count++;
  };
  PointPool.prototype.draw = function (viewProj, pixelScale, hdrScale) {
    if (!this.count) return;
    var glx = this.glx;
    var gl = glx.gl;
    var prog = this.program.use();
    prog.m4('u_viewProj', viewProj);
    prog.f('u_pixelScale', pixelScale);
    prog.f('u_hdrScale', hdrScale);
    this.buffer.sub(this.data, this.count * STRIDE);
    glx.bindAttribs(prog, [
      { buffer: this.buffer, name: 'a_pos', size: 3, stride: STRIDE * 4, offset: 0 },
      { buffer: this.buffer, name: 'a_color', size: 4, stride: STRIDE * 4, offset: 12 },
      { buffer: this.buffer, name: 'a_size', size: 1, stride: STRIDE * 4, offset: 28 }
    ]);
    gl.drawArrays(gl.POINTS, 0, this.count);
    glx.unbindAttribs(prog);
  };
  PointPool.prototype.dispose = function () {
    if (this.buffer) this.buffer.dispose();
    if (this.program) this.program.dispose();
    this.buffer = null;
    this.program = null;
  };

  /* ---------- 点击星光 ---------- */
  function SparkBurst(glx, capacity) {
    this.glx = glx;
    this.cap = capacity || 520;
    this.pool = new PointPool(glx, this.cap);
    this.pos = new Float32Array(this.cap * 3);
    this.vel = new Float32Array(this.cap * 3);
    this.col = new Float32Array(this.cap * 3);
    this.life = new Float32Array(this.cap);
    this.maxLife = new Float32Array(this.cap);
    this.size = new Float32Array(this.cap);
    this.next = 0;
    this.alive = 0;
    this.pending = [];
  }
  SparkBurst.prototype.initGL = function () { this.pool.initGL(); };

  /** 在世界坐标 (x,y,z) 处撒落一簇星光 */
  SparkBurst.prototype.trigger = function (x, y, z, colors) {
    var count = 96;
    for (var i = 0; i < count; i++) {
      var idx = this.next;
      this.next = (this.next + 1) % this.cap;
      /* 球面均匀方向 */
      var u = Math.random() * 2 - 1;
      var theta = Math.random() * TAU;
      var s = Math.sqrt(1 - u * u);
      var speed = 1.2 + Math.random() * 4.6;
      this.pos[idx * 3] = x;
      this.pos[idx * 3 + 1] = y;
      this.pos[idx * 3 + 2] = z;
      this.vel[idx * 3] = s * Math.cos(theta) * speed;
      this.vel[idx * 3 + 1] = u * speed + 1.1;
      this.vel[idx * 3 + 2] = s * Math.sin(theta) * speed;
      var c = colors[Math.floor(Math.random() * colors.length)];
      var k = 0.75 + Math.random() * 0.5;
      this.col[idx * 3] = c[0] * k;
      this.col[idx * 3 + 1] = c[1] * k;
      this.col[idx * 3 + 2] = c[2] * k;
      this.maxLife[idx] = this.life[idx] = 0.75 + Math.random() * 0.95;
      this.size[idx] = 0.09 + Math.random() * 0.2;
    }
    this.alive = this.cap;
  };

  SparkBurst.prototype.update = function (dt) {
    if (!this.alive) return;
    var alive = 0;
    var drag = Math.exp(-dt * 1.9);
    for (var i = 0; i < this.cap; i++) {
      if (this.life[i] <= 0) continue;
      this.life[i] -= dt;
      if (this.life[i] <= 0) continue;
      alive++;
      var o = i * 3;
      this.vel[o] *= drag;
      this.vel[o + 1] = this.vel[o + 1] * drag - 2.4 * dt;
      this.vel[o + 2] *= drag;
      this.pos[o] += this.vel[o] * dt;
      this.pos[o + 1] += this.vel[o + 1] * dt;
      this.pos[o + 2] += this.vel[o + 2] * dt;
    }
    this.alive = alive;
  };

  SparkBurst.prototype.draw = function (viewProj, pixelScale, hdrScale) {
    if (!this.alive) return;
    this.pool.begin();
    for (var i = 0; i < this.cap; i++) {
      if (this.life[i] <= 0) continue;
      var o = i * 3;
      var t = this.life[i] / this.maxLife[i];
      var alpha = t * t * (3 - 2 * t);
      this.pool.push(this.pos[o], this.pos[o + 1], this.pos[o + 2],
        this.col[o], this.col[o + 1], this.col[o + 2], alpha * 1.25,
        this.size[i] * (0.55 + 0.45 * t));
    }
    this.pool.draw(viewProj, pixelScale, hdrScale);
  };

  /* ---------- 流星 ---------- */
  function ShootingStars(glx) {
    this.glx = glx;
    this.pool = new PointPool(glx, 3 * 26);
    this.stars = [
      { delay: 1.5, period: 9.5, duration: 1.5 },
      { delay: 4.0, period: 11.5, duration: 1.7 },
      { delay: 6.5, period: 13.5, duration: 1.35 }
    ];
    this.seed = 1;
    this.color = [2.6, 2.3, 2.4];
  }
  ShootingStars.prototype.initGL = function () { this.pool.initGL(); };

  /** 伪随机：同一颗流星每次出现的位置固定，避免闪烁 */
  ShootingStars.prototype._rand = function (n) {
    var x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
    return x - Math.floor(x);
  };

  ShootingStars.prototype.draw = function (time, intro, viewProj, pixelScale, hdrScale) {
    this.pool.begin();
    var trail = 24;
    var visible = U.smooth((intro - 0.35) / 0.4);
    if (visible <= 0.001) return;
    for (var s = 0; s < this.stars.length; s++) {
      var star = this.stars[s];
      var local = time - star.delay;
      if (local < 0) continue;
      var cycle = Math.floor(local / star.period);
      var phase = local - cycle * star.period;
      if (phase > star.duration) continue;
      var k = phase / star.duration;
      var r1 = this._rand(cycle * 7.13 + s * 3.7);
      var r2 = this._rand(cycle * 5.31 + s * 9.1);
      var r3 = this._rand(cycle * 2.77 + s * 5.3);
      /* 起点在画面高处，终点在画面另一侧低处 */
      var sx = (r1 < 0.5 ? -1 : 1) * (6 + r2 * 9);
      var sy = 13 + r3 * 6;
      var sz = -6 + r1 * 6;
      var dx = -Math.sign(sx) * (0.75 + r2 * 0.35);
      var dy = -(0.45 + r3 * 0.25);
      var dz = 0.12;
      var len = Math.sqrt(dx * dx + dy * dy + dz * dz);
      dx /= len; dy /= len; dz /= len;
      var travel = 15 * k;
      var fade = Math.sin(k * Math.PI);
      for (var i = 0; i < trail; i++) {
        var back = i * 0.34;
        var head = 1 - i / trail;
        this.pool.push(
          sx + dx * (travel - back),
          sy + dy * (travel - back),
          sz + dz * (travel - back),
          this.color[0], this.color[1], this.color[2],
          fade * head * head * visible * 1.3,
          0.06 + 0.26 * head
        );
      }
    }
    this.pool.draw(viewProj, pixelScale, hdrScale);
  };

  XMAS.PointPool = PointPool;
  XMAS.SparkBurst = SparkBurst;
  XMAS.ShootingStars = ShootingStars;
})(window);
