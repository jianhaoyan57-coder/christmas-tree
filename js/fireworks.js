/*
 * 烟花秀：升空弹体 + 多种绽放形态（牡丹 / 光环 / 垂柳 / 噼啪 / 双色）+ 自动编排。
 * 粒子在 CPU 上模拟，绘制到 HDR 目标，因此会经过泛光。
 */
(function (window) {
  'use strict';
  var XMAS = window.XMAS = window.XMAS || {};
  var U = XMAS.util;
  var TAU = U.TAU;

  function Fireworks(glx, capacity) {
    this.glx = glx;
    this.cap = capacity || 2400;
    this.pool = new XMAS.PointPool(glx, this.cap);
    this.pos = new Float32Array(this.cap * 3);
    this.vel = new Float32Array(this.cap * 3);
    this.col = new Float32Array(this.cap * 3);
    this.life = new Float32Array(this.cap);
    this.maxLife = new Float32Array(this.cap);
    this.size = new Float32Array(this.cap);
    this.drag = new Float32Array(this.cap);
    this.grav = new Float32Array(this.cap);
    this.acc = new Float32Array(this.cap);
    this.flags = new Uint8Array(this.cap);
    this.cursor = 0;
    this.active = 0;
    this.shells = [];
    this.queue = [];
    this.playing = false;
    this.elapsed = 0;
    this.density = 1;
    this.colors = [[3.4, 2.5, 0.9], [1.2, 3.2, 1.7], [3.6, 1.3, 1.0], [3.2, 3.1, 2.6]];
    this.onEvent = null;
  }

  Fireworks.prototype.initGL = function () { this.pool.initGL(); };

  Fireworks.prototype.setColors = function (colors) {
    if (colors && colors.length) this.colors = colors;
  };

  Fireworks.prototype.setDensity = function (density) {
    this.density = density;
  };

  Fireworks.prototype._spawn = function (x, y, z, vx, vy, vz, r, g, b, life, size, drag, grav, flags) {
    var i = this.cursor;
    this.cursor = (this.cursor + 1) % this.cap;
    var o = i * 3;
    this.pos[o] = x; this.pos[o + 1] = y; this.pos[o + 2] = z;
    this.vel[o] = vx; this.vel[o + 1] = vy; this.vel[o + 2] = vz;
    this.col[o] = r; this.col[o + 1] = g; this.col[o + 2] = b;
    this.life[i] = life;
    this.maxLife[i] = life;
    this.size[i] = size;
    this.drag[i] = drag;
    this.grav[i] = grav;
    this.acc[i] = 0;
    this.flags[i] = flags || 0;
  };

  Fireworks.prototype._launch = function (item) {
    var angle = Math.random() * TAU;
    var radius = 2.4 + Math.random() * 6.2;
    var apex = item.height || (6.5 + Math.random() * 5.5);
    var fuse = 0.95 + Math.random() * 0.3;
    var shell = {
      x: Math.cos(angle) * radius,
      y: 0.4,
      z: Math.sin(angle) * radius,
      vx: (Math.random() - 0.5) * 1.0,
      vy: (apex + 0.5 * 5.2 * fuse * fuse) / fuse,
      vz: (Math.random() - 0.5) * 1.0,
      fuse: fuse,
      trail: 0,
      type: item.type,
      big: !!item.big,
      power: item.power || (item.big ? 10.2 : 8.2),
      count: Math.round((item.big ? 280 : 190) * this.density),
      color: item.color,
      color2: item.color2 || item.color
    };
    this.shells.push(shell);
    if (this.onEvent) this.onEvent('launch', { pan: U.clamp(shell.x / 12, -1, 1), big: shell.big });
  };

  Fireworks.prototype._burst = function (shell) {
    var type = shell.type;
    var count = shell.count;
    var willow = type === 'willow';
    /* 绽放瞬间的强光核心 */
    this._spawn(shell.x, shell.y, shell.z, 0, 0, 0,
      shell.color[0] * 1.6, shell.color[1] * 1.6, shell.color[2] * 1.6,
      0.22, shell.big ? 2.6 : 1.9, 0, 0, 4);
    for (var i = 0; i < count; i++) {
      var u = Math.random() * 2 - 1;
      var theta = Math.random() * TAU;
      var s = Math.sqrt(1 - u * u);
      if (type === 'ring') {
        u = (Math.random() - 0.5) * 0.14;
        s = Math.sqrt(1 - u * u);
      }
      var speed = shell.power * (0.82 + Math.random() * 0.3);
      var c = (type === 'double' && (i & 1)) ? shell.color2 : shell.color;
      var k = 0.8 + Math.random() * 0.45;
      this._spawn(
        shell.x, shell.y, shell.z,
        s * Math.cos(theta) * speed, u * speed, s * Math.sin(theta) * speed,
        c[0] * k, c[1] * k, c[2] * k,
        willow ? 1.9 + Math.random() * 0.9 : 1.05 + Math.random() * 0.7,
        willow ? 0.24 : 0.30,
        willow ? 1.15 : 2.1,
        willow ? 2.6 : 3.4,
        willow ? 1 : (type === 'crackle' ? 2 : 0)
      );
    }
    if (this.onEvent) {
      this.onEvent('burst', { pan: U.clamp(shell.x / 12, -1, 1), big: shell.big });
    }
  };

  /** 开始一场编排好的烟花秀（约 13 秒，结尾有齐射） */
  Fireworks.prototype.start = function (options) {
    var opts = options || {};
    var total = opts.count || 22;
    var palette = this.colors;
    var types = ['peony', 'peony', 'ring', 'willow', 'crackle', 'double'];
    this.queue = [];
    this.elapsed = 0;
    this.playing = true;
    var t = 0.12;
    for (var i = 0; i < total; i++) {
      var finale = i >= total - 7;
      var type = types[Math.floor(Math.random() * types.length)];
      var c1 = palette[Math.floor(Math.random() * palette.length)];
      var c2 = palette[Math.floor(Math.random() * palette.length)];
      this.queue.push({
        t: t,
        type: finale ? (Math.random() < 0.5 ? 'peony' : 'crackle') : type,
        big: finale || Math.random() < 0.3,
        color: c1,
        color2: c2,
        height: finale ? 8 + Math.random() * 3.5 : 6.5 + Math.random() * 4.5
      });
      t += finale ? 0.2 + Math.random() * 0.22 : (0.4 + Math.random() * 0.5) * (1 - 0.35 * i / total);
    }
  };

  Fireworks.prototype.stop = function (clearParticles) {
    this.playing = false;
    this.queue = [];
    this.shells = [];
    if (clearParticles) {
      for (var i = 0; i < this.cap; i++) this.life[i] = 0;
      this.active = 0;
    }
  };

  Fireworks.prototype.update = function (dt) {
    if (!this.playing && !this.shells.length && !this.active) return;

    if (this.playing) {
      this.elapsed += dt;
      while (this.queue.length && this.queue[0].t <= this.elapsed) {
        this._launch(this.queue.shift());
      }
    }

    var s;
    var shell;
    for (s = this.shells.length - 1; s >= 0; s--) {
      shell = this.shells[s];
      shell.vy -= 5.2 * dt;
      shell.x += shell.vx * dt;
      shell.y += shell.vy * dt;
      shell.z += shell.vz * dt;
      shell.fuse -= dt;
      shell.trail += dt;
      while (shell.trail > 0.028) {
        shell.trail -= 0.028;
        this._spawn(shell.x, shell.y, shell.z,
          (Math.random() - 0.5) * 0.5, -0.8, (Math.random() - 0.5) * 0.5,
          shell.color[0] * 0.45, shell.color[1] * 0.45, shell.color[2] * 0.45,
          0.32, 0.13, 1.5, 0.6, 4);
      }
      if (shell.fuse <= 0) {
        this._burst(shell);
        this.shells.splice(s, 1);
      }
    }

    var alive = 0;
    for (var i = 0; i < this.cap; i++) {
      var life = this.life[i];
      if (life <= 0) continue;
      life -= dt;
      this.life[i] = life;
      if (life <= 0) continue;
      alive++;
      var o = i * 3;
      var d = Math.exp(-this.drag[i] * dt);
      this.vel[o] *= d;
      this.vel[o + 1] = this.vel[o + 1] * d - this.grav[i] * dt;
      this.vel[o + 2] *= d;
      this.pos[o] += this.vel[o] * dt;
      this.pos[o + 1] += this.vel[o + 1] * dt;
      this.pos[o + 2] += this.vel[o + 2] * dt;

      var f = this.flags[i];
      if (f & 1) {
        /* 垂柳：沿轨迹留下逐渐熄灭的尾迹 */
        this.acc[i] += dt;
        if (this.acc[i] > 0.045) {
          this.acc[i] = 0;
          this._spawn(this.pos[o], this.pos[o + 1], this.pos[o + 2], 0, -0.2, 0,
            this.col[o] * 0.55, this.col[o + 1] * 0.55, this.col[o + 2] * 0.55,
            0.55, 0.1, 2.0, 1.0, 4);
        }
      }
      if (f & 2) {
        /* 噼啪：生命后半段随机迸出小火花 */
        if (life < this.maxLife[i] * 0.6 && Math.random() < dt * 16) {
          this._spawn(this.pos[o], this.pos[o + 1], this.pos[o + 2],
            (Math.random() - 0.5) * 3.2, (Math.random() - 0.5) * 3.2, (Math.random() - 0.5) * 3.2,
            3.6, 3.4, 2.8, 0.28 + Math.random() * 0.22, 0.09, 2.5, 1.2, 4);
        }
      }
    }
    this.active = alive;

    if (this.playing && !this.queue.length && !this.shells.length && alive === 0) {
      this.playing = false;
      if (this.onEvent) this.onEvent('end', {});
    }
  };

  Fireworks.prototype.draw = function (viewProj, pixelScale, hdrScale) {
    if (!this.active && !this.shells.length) return;
    this.pool.begin();
    for (var s = 0; s < this.shells.length; s++) {
      var sh = this.shells[s];
      this.pool.push(sh.x, sh.y, sh.z, sh.color[0], sh.color[1], sh.color[2], 1.4, 0.3);
    }
    for (var i = 0; i < this.cap; i++) {
      var life = this.life[i];
      if (life <= 0) continue;
      var o = i * 3;
      var t = life / this.maxLife[i];
      var alpha = this.flags[i] & 4 ? t * 0.7 : t * t * (3 - 2 * t) * 1.2;
      if (this.flags[i] & 2) alpha *= 0.75 + 0.25 * Math.sin(life * 60);
      this.pool.push(this.pos[o], this.pos[o + 1], this.pos[o + 2],
        this.col[o], this.col[o + 1], this.col[o + 2], alpha, this.size[i] * (0.5 + 0.5 * t));
    }
    this.pool.draw(viewProj, pixelScale, hdrScale);
  };

  XMAS.Fireworks = Fireworks;
})(window);
