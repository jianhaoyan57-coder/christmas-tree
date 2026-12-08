/*
 * 渲染器：相机、画质与自适应、主题过渡、开场 / 形态切换 / 倒计时 / 烟花的状态机，
 * 以及每帧的绘制顺序（HDR 场景 -> 泛光合成 -> 照片图层）。
 */
(function (window) {
  'use strict';
  var XMAS = window.XMAS = window.XMAS || {};
  var U = XMAS.util;
  var M = U.mat4;
  var TAU = U.TAU;

  var FOV = 47 * Math.PI / 180;
  var INTRO_DURATION = 3.6;
  var COUNTDOWN_SECONDS = 3;
  var COUNTDOWN_RESTORE = 0.5;

  function Renderer(canvas) {
    this.canvas = canvas;
    this.mobile = U.env.isMobile;
    this.glx = new XMAS.GLX(canvas);
    this.post = new XMAS.PostFX(this.glx);
    this.tree = new XMAS.TreeScene(this.glx);
    this.sparks = new XMAS.SparkBurst(this.glx, 520);
    this.shootingStars = new XMAS.ShootingStars(this.glx);
    this.fireworks = new XMAS.Fireworks(this.glx, this.mobile ? 1400 : 2400);
    this.photoStore = new XMAS.PhotoStore();
    this.photos = new XMAS.PhotoWall(this.glx, this.photoStore);
    this.fireworks.setDensity(this.mobile ? 0.55 : 1);
    this.sparks.initGL();
    this.shootingStars.initGL();
    this.fireworks.initGL();

    this.view = M.create();
    this.proj = M.create();
    this.viewProj = M.create();
    this.camPos = [0, 0, 0];
    this.right = [1, 0, 0];
    this.up = [0, 1, 0];
    this.fwd = [0, 0, -1];
    this.aspect = 1;
    this.renderW = 0;
    this.renderH = 0;
    this.pixelScale = 500;

    this.yaw = -Math.PI * 0.85;
    this.pitch = 0.20;
    this.distance = this._defaultDistance() * 1.22;
    this.targetYaw = -Math.PI / 2;
    this.targetPitch = 0.36;
    this.targetDistance = this._defaultDistance();

    this.mode = 'TREE';
    this.scatterFactor = 0;
    this.photoFocusId = null;
    this.autoRotate = true;
    this.dragging = 0;

    this.introElapsed = 0;
    this.introProgress = 0;
    this.introCompleted = false;
    this.introStarBurst = false;
    this.introRevealed = false;

    this.countdown = -1;
    this.countdownRestore = 0;
    this.countdownPending = false;
    this.countdownDigit = -1;
    this.fireworksPending = false;

    this.elapsed = 0;
    this.themeId = XMAS.THEMES[XMAS.CONFIG.defaultTheme] ? XMAS.CONFIG.defaultTheme : XMAS.THEME_ORDER[0];
    this.theme = XMAS.THEMES[this.themeId];
    this.lerp = {
      palette: new Float32Array(15),
      starBody: new Float32Array(3),
      starCore: new Float32Array(3),
      skyBase: new Float32Array(3),
      skyGlow: new Float32Array(3),
      floorHaze: new Float32Array(3)
    };
    this._snapTheme();

    this.qualityId = 'medium';
    this.auto = true;
    this.renderScale = 1;
    this.particleScale = 1;
    this.fps = 60;
    this._adaptFrames = 0;
    this._adaptTime = 0;
    this._adaptHold = 0;
    this._goodWindows = 0;

    this.onSpark = null;
    this.onModeChange = null;
    this.onIntroStart = null;
    this.onIntroReveal = null;
    this.onIntroComplete = null;
    this.onFirstFrame = null;
    this.onCountdownDigit = null;
    this.onFireworksEvent = null;
    this.onFireworksState = null;
    this._firstFrame = false;

    var self = this;
    this.fireworks.onEvent = function (type, detail) {
      if (type === 'end' && self.onFireworksState) self.onFireworksState(false);
      if (self.onFireworksEvent) self.onFireworksEvent(type, detail);
    };
    this.glx.onLost = function () {
      self.tree.dispose();
      self.sparks.pool.dispose();
      self.shootingStars.pool.dispose();
      self.fireworks.pool.dispose();
      self.photos.disposeGL();
      self.post.dispose();
    };
    this.glx.onRestore = function () {
      self.post.initGL();
      self.tree.initGL();
      self.sparks.initGL();
      self.shootingStars.initGL();
      self.fireworks.initGL();
      self.photos.initGL();
      self.renderW = 0;
      self.resize();
    };

    this.frame = {
      view: this.view,
      proj: this.proj,
      viewProj: this.viewProj,
      camPos: this.camPos,
      right: this.right,
      up: this.up,
      fwd: this.fwd,
      pixelScale: 500,
      hdrScale: 1,
      time: 0,
      intro: 1,
      scatter: 0,
      countdown: -1,
      countdownRestore: 0,
      digitCenterY: 5.43
    };

    var initStart = U.now();
    this.setQuality(XMAS.CONFIG.quality === 'auto' ? 'medium' : XMAS.CONFIG.quality, XMAS.CONFIG.quality === 'auto');
    this.resize();
    this.initMs = U.now() - initStart;
  }

  /* ---------- 相机 ---------- */
  Renderer.prototype._isPortraitPhone = function () {
    return this.mobile && this.canvas.clientHeight > this.canvas.clientWidth * 1.1;
  };
  Renderer.prototype._defaultDistance = function () {
    return this._isPortraitPhone() ? 22.0 : 23.0;
  };

  Renderer.prototype._updateCamera = function () {
    var cp = Math.cos(this.pitch);
    var sp = Math.sin(this.pitch);
    var cy = Math.cos(this.yaw);
    var sy = Math.sin(this.yaw);
    var targetY = this._isPortraitPhone() ? 5.15 : 4.25;
    var wide = (!this.mobile && window.innerWidth > 820)
      ? U.clamp((this.aspect - 1.1) / 0.45, 0, 1)
      : 0;
    var dist = this.distance / (1 + 0.12 * wide * (1 - this.scatterFactor));
    this.camPos[0] = dist * cp * cy;
    this.camPos[1] = targetY + dist * sp;
    this.camPos[2] = dist * cp * sy;
    M.lookAt(this.view, this.camPos, [0, targetY, 0], [0, 1, 0]);
    M.perspective(this.proj, FOV, this.aspect, 0.1, 180);
    M.mul(this.viewProj, this.proj, this.view);
    var v = this.view;
    this.right[0] = v[0]; this.right[1] = v[4]; this.right[2] = v[8];
    this.up[0] = v[1]; this.up[1] = v[5]; this.up[2] = v[9];
    this.fwd[0] = -v[2]; this.fwd[1] = -v[6]; this.fwd[2] = -v[10];
    this.pixelScale = (this.renderH * 0.5) / Math.tan(FOV / 2);
  };

  Renderer.prototype.rotateBy = function (dx, dy) {
    this.targetYaw += dx;
    this.targetPitch = U.clamp(this.targetPitch + dy, -0.08, 1.12);
  };
  Renderer.prototype.zoomBy = function (delta) {
    this.targetDistance = U.clamp(this.targetDistance + delta, 12, 36);
  };
  Renderer.prototype.resetView = function () {
    this.photoFocusId = null;
    this.targetYaw = -Math.PI / 2;
    this.targetPitch = 0.36;
    this.targetDistance = this._defaultDistance();
    this.setMode('TREE');
  };

  /* ---------- 主题 ---------- */
  Renderer.prototype._snapTheme = function () {
    var t = this.theme;
    var l = this.lerp;
    for (var i = 0; i < 5; i++) {
      l.palette[i * 3] = t.palette[i][0];
      l.palette[i * 3 + 1] = t.palette[i][1];
      l.palette[i * 3 + 2] = t.palette[i][2];
    }
    for (var k = 0; k < 3; k++) {
      l.starBody[k] = t.starBody[k];
      l.starCore[k] = t.starCore[k];
      l.skyBase[k] = t.skyBase[k];
      l.skyGlow[k] = t.skyGlow[k];
      l.floorHaze[k] = t.floorHaze[k];
    }
    this._applyTheme();
  };
  Renderer.prototype._applyTheme = function () {
    var l = this.lerp;
    this.tree.setTheme(l.palette, l.starBody, l.starCore, l.skyGlow);
    this.post.skyBase = l.skyBase;
    this.post.skyGlow = l.skyGlow;
    this.post.floorHaze = l.floorHaze;
    this.shootingStars.color = [
      (l.starBody[0] + l.starCore[0] * 0.1) * 0.7,
      (l.starBody[1] + l.starCore[1] * 0.1) * 0.7,
      (l.starBody[2] + l.starCore[2] * 0.1) * 0.7
    ];
    this.fireworks.setColors(this.theme.fireworkColors);
    this.photos.setAccent(this.theme.accent);
  };
  Renderer.prototype._lerpTheme = function (dt) {
    var k = U.damp(5.2, dt);
    var t = this.theme;
    var l = this.lerp;
    for (var i = 0; i < 5; i++) {
      l.palette[i * 3] += (t.palette[i][0] - l.palette[i * 3]) * k;
      l.palette[i * 3 + 1] += (t.palette[i][1] - l.palette[i * 3 + 1]) * k;
      l.palette[i * 3 + 2] += (t.palette[i][2] - l.palette[i * 3 + 2]) * k;
    }
    for (var j = 0; j < 3; j++) {
      l.starBody[j] += (t.starBody[j] - l.starBody[j]) * k;
      l.starCore[j] += (t.starCore[j] - l.starCore[j]) * k;
      l.skyBase[j] += (t.skyBase[j] - l.skyBase[j]) * k;
      l.skyGlow[j] += (t.skyGlow[j] - l.skyGlow[j]) * k;
      l.floorHaze[j] += (t.floorHaze[j] - l.floorHaze[j]) * k;
    }
    this._applyTheme();
  };
  Renderer.prototype.setTheme = function (id) {
    if (!XMAS.THEMES[id] || id === this.themeId) return;
    this.themeId = id;
    this.theme = XMAS.THEMES[id];
  };

  /* ---------- 画质 ---------- */
  Renderer.prototype.setQuality = function (id, auto) {
    if (!XMAS.QUALITY[id]) id = 'medium';
    this.qualityId = id;
    this.auto = !!auto;
    this.renderScale = 1;
    this.particleScale = 1;
    this._rebuildParticles();
    this.resize();
  };

  Renderer.prototype._rebuildParticles = function () {
    var preset = XMAS.QUALITY[this.qualityId];
    var scale = preset.scale * (this.mobile ? XMAS.MOBILE_SCALE : 1);
    this.tree.rebuild(scale, preset.sizeBoost);
    this.tree.setDrawFraction(this.particleScale);
  };

  Renderer.prototype.resize = function () {
    var cssW = Math.max(1, this.canvas.clientWidth || window.innerWidth);
    var cssH = Math.max(1, this.canvas.clientHeight || window.innerHeight);
    var preset = XMAS.QUALITY[this.qualityId];
    var dpr = Math.min(window.devicePixelRatio || 1,
      this.mobile ? Math.min(1.2, preset.dpr) : preset.dpr);
    var maxDim = this.mobile ? Math.min(960, preset.maxDim) : preset.maxDim;
    var w = Math.max(1, Math.round(cssW * dpr * this.renderScale));
    var h = Math.max(1, Math.round(cssH * dpr * this.renderScale));
    var cap = Math.min(1, maxDim / Math.max(w, h));
    w = Math.max(1, Math.round(w * cap));
    h = Math.max(1, Math.round(h * cap));

    var portrait = this._isPortraitPhone();
    if (portrait !== this._lastPortrait) {
      this._lastPortrait = portrait;
      this.targetDistance = this._defaultDistance();
    }
    if (w === this.renderW && h === this.renderH) return;
    this.renderW = w;
    this.renderH = h;
    this.canvas.width = w;
    this.canvas.height = h;
    this.aspect = w / h;
    this.post.resize(w, h);
  };

  /** 帧率自适应：先降渲染分辨率，再降粒子数量；稳定后再逐步回升 */
  Renderer.prototype._adapt = function (dt) {
    this._adaptFrames++;
    this._adaptTime += dt;
    if (this._adaptTime < 1) return;
    var fps = this._adaptFrames / this._adaptTime;
    this.fps = fps;
    this._adaptFrames = 0;
    this._adaptTime = 0;
    if (this.elapsed < 1.5) return;

    if (!this.auto) {
      /* 固定档位只保留兜底：连续 3 秒低于 24 FPS 就自动降一档 */
      if (fps < 24) this._lowWindows = (this._lowWindows || 0) + 1;
      else this._lowWindows = 0;
      if (this._lowWindows >= 3) {
        this._lowWindows = 0;
        var order = XMAS.QUALITY_ORDER;
        var index = order.indexOf(this.qualityId);
        if (index > 0) {
          this.setQuality(order[index - 1], false);
          if (this.onAutoDowngrade) this.onAutoDowngrade(order[index - 1]);
        }
      }
      return;
    }
    this._lowWindows = 0;
    if (this._adaptHold > 0) {
      this._adaptHold--;
      return;
    }
    if (fps < 38) {
      this._goodWindows = 0;
      if (this.renderScale > 0.62) {
        this.renderScale = Math.max(0.6, this.renderScale * 0.85);
        this.resize();
        this._adaptHold = 1;
      } else if (this.particleScale > 0.52) {
        this.particleScale = Math.max(0.5, this.particleScale * 0.8);
        this.tree.setDrawFraction(this.particleScale);
        this._adaptHold = 2;
      }
      this._lastDrop = this.elapsed;
    } else if (fps > 57) {
      this._goodWindows++;
      if (this._goodWindows >= 3 && this.renderScale < 1 &&
        (!this._lastDrop || this.elapsed - this._lastDrop > 10)) {
        this.renderScale = Math.min(1, this.renderScale * 1.08);
        this.resize();
        this._goodWindows = 0;
      }
    } else {
      this._goodWindows = 0;
    }
  };

  /* ---------- 形态与演出 ---------- */
  Renderer.prototype.setMode = function (mode) {
    var next = mode === 'SCATTER' ? 'SCATTER' : 'TREE';
    if (next !== this.mode) {
      this.mode = next;
      this.photoFocusId = null;
      if (this.onModeChange) this.onModeChange(this.mode);
    }
  };
  Renderer.prototype.toggleMode = function () {
    this.setMode(this.mode === 'TREE' ? 'SCATTER' : 'TREE');
    return this.mode;
  };

  Renderer.prototype.replayIntro = function () {
    this.cancelShow();
    this.photoFocusId = null;
    this.mode = 'TREE';
    if (this.onModeChange) this.onModeChange(this.mode);
    this.introElapsed = 0;
    this.introProgress = 0;
    this.introStarBurst = false;
    this.introRevealed = false;
    this.introCompleted = false;
    this.scatterFactor = 0;
    this.yaw = -Math.PI * 0.85;
    this.pitch = 0.20;
    this.distance = this._defaultDistance() * 1.22;
    this.targetYaw = -Math.PI / 2;
    this.targetPitch = 0.36;
    this.targetDistance = this._defaultDistance();
    if (this.onIntroStart) this.onIntroStart();
  };

  Renderer.prototype.isShowRunning = function () {
    return this.countdownPending || this.countdown >= 0 || this.fireworksPending || this.fireworks.playing;
  };

  /** 开始「3-2-1 倒计时 + 烟花秀」 */
  Renderer.prototype.startShow = function () {
    if (this.isShowRunning()) return false;
    if (this.mode !== 'TREE') this.setMode('TREE');
    this.photoFocusId = null;
    this.countdownPending = true;
    this.fireworksPending = true;
    if (this.onFireworksState) this.onFireworksState(true);
    return true;
  };

  Renderer.prototype.cancelShow = function () {
    this.countdownPending = false;
    this.fireworksPending = false;
    this.countdown = -1;
    this.countdownRestore = 0;
    this.countdownDigit = -1;
    if (this.fireworks.playing) this.fireworks.stop(false);
    if (this.onFireworksState) this.onFireworksState(false);
  };

  /* ---------- 点击 ---------- */
  /** 屏幕坐标 -> 树体所在平面上的世界坐标 */
  Renderer.prototype._hitPoint = function (clientX, clientY, out) {
    var rect = this.canvas.getBoundingClientRect();
    var nx = (clientX - rect.left) / Math.max(1, rect.width) * 2 - 1;
    var ny = 1 - (clientY - rect.top) / Math.max(1, rect.height) * 2;
    var th = Math.tan(FOV / 2);
    var dx = nx * th * this.aspect;
    var dy = ny * th;
    var dir = [
      this.fwd[0] + this.right[0] * dx + this.up[0] * dy,
      this.fwd[1] + this.right[1] * dx + this.up[1] * dy,
      this.fwd[2] + this.right[2] * dx + this.up[2] * dy
    ];
    var len = Math.sqrt(dir[0] * dir[0] + dir[1] * dir[1] + dir[2] * dir[2]) || 1;
    dir[0] /= len; dir[1] /= len; dir[2] /= len;
    var centerY = this._isPortraitPhone() ? 5.15 : 4.35;
    var denom = dir[0] * this.fwd[0] + dir[1] * this.fwd[1] + dir[2] * this.fwd[2];
    var t = denom > 1e-4
      ? ((0 - this.camPos[0]) * this.fwd[0] + (centerY - this.camPos[1]) * this.fwd[1] +
        (0 - this.camPos[2]) * this.fwd[2]) / denom
      : 20;
    out[0] = U.clamp(this.camPos[0] + dir[0] * t, -8, 8);
    out[1] = U.clamp(this.camPos[1] + dir[1] * t, 0.3, 10.6);
    out[2] = U.clamp(this.camPos[2] + dir[2] * t, -8, 8);
    return out;
  };

  Renderer.prototype.triggerSparkAtClient = function (clientX, clientY) {
    var hit = this._hitPoint(clientX, clientY, [0, 0, 0]);
    this.sparks.trigger(hit[0], hit[1], hit[2], this.theme.sparkColors);
    this.tree.triggerPulse(hit[0], hit[1], hit[2]);
    if (this.onSpark) this.onSpark(hit[0], hit[1], hit[2]);
  };

  /**
   * 处理一次点击：优先命中照片（散开形态），否则撒落星光。
   * 返回 'photo' | 'spark'
   */
  Renderer.prototype.handleTap = function (clientX, clientY) {
    if (this.photos.shouldRender() && this.introProgress >= 0.72) {
      var rect = this.canvas.getBoundingClientRect();
      if (this.photoFocusId) {
        this.photoFocusId = null;
        return 'photo';
      }
      var hit = this.photos.pick(clientX - rect.left, clientY - rect.top, this.frame,
        rect.width, rect.height, 8);
      if (hit) {
        this.photoFocusId = hit;
        return 'photo';
      }
    }
    this.triggerSparkAtClient(clientX, clientY);
    return 'spark';
  };

  Renderer.prototype.focusNearestPhoto = function () {
    if (!this.photos.shouldRender()) return null;
    var rect = this.canvas.getBoundingClientRect();
    var id = this.photos.nearest(rect.width / 2, rect.height / 2, this.frame, rect.width, rect.height);
    if (id) this.photoFocusId = id;
    return id;
  };

  /* ---------- 每帧 ---------- */
  Renderer.prototype.render = function (dt) {
    if (this.glx.lost) return;
    this.elapsed += dt;

    /* 开场生长 */
    if (this.introProgress < 1) {
      this.introElapsed += dt;
      this.introProgress = Math.min(1, this.introElapsed / INTRO_DURATION);
      if (!this.introStarBurst && this.introProgress >= 0.74) {
        this.introStarBurst = true;
        var crown = XMAS.TREE_GEOMETRY.STAR_Y;
        this.sparks.trigger(0, crown, 0, this.theme.sparkColors);
        this.tree.triggerPulse(0, crown, 0);
      }
      if (!this.introRevealed && this.introProgress >= 0.72) {
        this.introRevealed = true;
        if (this.onIntroReveal) this.onIntroReveal();
      }
      if (this.introProgress >= 1 && !this.introCompleted) {
        this.introCompleted = true;
        if (this.onIntroComplete) this.onIntroComplete();
      }
    }

    /* 自动旋转 */
    if (!this.dragging && this.autoRotate && !this.photoFocusId) {
      this.targetYaw += dt * (this.mode === 'SCATTER' ? 0.045 : 0.08);
    }
    var camDamp = U.damp(this.introProgress < 0.9 ? 3.2 : 11.0, dt);
    this.yaw += (this.targetYaw - this.yaw) * camDamp;
    this.pitch += (this.targetPitch - this.pitch) * camDamp;
    this.distance += (this.targetDistance - this.distance) * camDamp;

    /* 形态插值 */
    var targetScatter = this.mode === 'SCATTER' ? 1 : 0;
    this.scatterFactor += (targetScatter - this.scatterFactor) * U.damp(3.4, dt);
    if (Math.abs(targetScatter - this.scatterFactor) < 0.001) this.scatterFactor = targetScatter;

    /* 倒计时 -> 烟花 */
    var treeReady = this.introCompleted && this.scatterFactor < 0.03;
    if (this.countdownPending && treeReady) {
      this.countdownPending = false;
      this.countdown = 0;
      this.countdownDigit = -1;
    }
    if (this.countdown >= 0) {
      this.countdown += dt;
      var digit = Math.min(2, Math.floor(this.countdown));
      if (digit !== this.countdownDigit && this.countdown < COUNTDOWN_SECONDS) {
        this.countdownDigit = digit;
        if (this.onCountdownDigit) this.onCountdownDigit(3 - digit);
      }
      this.countdownRestore = U.smooth((this.countdown - COUNTDOWN_SECONDS) / COUNTDOWN_RESTORE);
      if (this.countdown >= COUNTDOWN_SECONDS + COUNTDOWN_RESTORE) {
        this.countdown = -1;
        this.countdownRestore = 0;
        this.countdownDigit = -1;
        if (this.fireworksPending) {
          this.fireworksPending = false;
          this.fireworks.start({ count: this.mobile ? 16 : 22 });
        }
      }
    }

    this._lerpTheme(dt);
    this._updateCamera();
    this._adapt(dt);

    var frame = this.frame;
    frame.pixelScale = this.pixelScale;
    frame.hdrScale = this.post.hdrScale;
    frame.time = this.elapsed;
    frame.intro = this.introProgress;
    frame.scatter = this.scatterFactor;
    frame.countdown = this.countdown;
    frame.countdownRestore = this.countdownRestore;

    this.tree.update(dt);
    this.sparks.update(dt);
    this.fireworks.update(dt);
    this.photos.update(dt, this.elapsed, this.scatterFactor, this.photoFocusId);

    var self = this;
    this.post.render(function () {
      self.tree.draw(frame);
      self.sparks.draw(self.viewProj, self.pixelScale, self.post.hdrScale);
      self.shootingStars.draw(self.elapsed, self.introProgress, self.viewProj,
        self.pixelScale, self.post.hdrScale);
      self.fireworks.draw(self.viewProj, self.pixelScale, self.post.hdrScale);
    }, function () {
      self.photos.draw(frame);
    }, this.elapsed, this.aspect);

    if (!this._firstFrame) {
      this._firstFrame = true;
      if (this.onFirstFrame) this.onFirstFrame();
    }
  };

  /** 抓取当前画面（用于分享海报 / 截图），可临时指定机位与输出尺寸 */
  Renderer.prototype.capture = function (options) {
    var opts = options || {};
    var saved = {
      yaw: this.yaw, pitch: this.pitch, distance: this.distance,
      targetYaw: this.targetYaw, targetPitch: this.targetPitch, targetDistance: this.targetDistance,
      scatter: this.scatterFactor, mode: this.mode, intro: this.introProgress,
      introElapsed: this.introElapsed, introCompleted: this.introCompleted,
      introStarBurst: this.introStarBurst, introRevealed: this.introRevealed,
      dither: this.post.dither, elapsed: this.elapsed
    };
    var result = null;
    try {
      if (opts.size) {
        this.renderW = opts.size.w;
        this.renderH = opts.size.h;
        this.canvas.width = this.renderW;
        this.canvas.height = this.renderH;
        this.aspect = this.renderW / this.renderH;
        this.post.resize(this.renderW, this.renderH);
      }
      if (opts.pose) {
        this.yaw = this.targetYaw = opts.pose.yaw;
        this.pitch = this.targetPitch = opts.pose.pitch;
        this.distance = this.targetDistance = opts.pose.distance;
      }
      if (opts.tree) {
        this.mode = 'TREE';
        this.scatterFactor = 0;
        this.introProgress = 1;
        this.introElapsed = INTRO_DURATION;
        this.introCompleted = true;
        this.introStarBurst = true;
        this.introRevealed = true;
      }
      this.post.dither = 0;
      this.render(0);
      result = document.createElement('canvas');
      result.width = this.canvas.width;
      result.height = this.canvas.height;
      var ctx = result.getContext('2d');
      ctx.drawImage(this.canvas, 0, 0);
    } catch (e) {
      result = null;
    }
    this.yaw = saved.yaw;
    this.pitch = saved.pitch;
    this.distance = saved.distance;
    this.targetYaw = saved.targetYaw;
    this.targetPitch = saved.targetPitch;
    this.targetDistance = saved.targetDistance;
    this.scatterFactor = saved.scatter;
    this.mode = saved.mode;
    this.introProgress = saved.intro;
    this.introElapsed = saved.introElapsed;
    this.introCompleted = saved.introCompleted;
    this.introStarBurst = saved.introStarBurst;
    this.introRevealed = saved.introRevealed;
    this.post.dither = saved.dither;
    this.elapsed = saved.elapsed;
    if (opts.size) {
      this.renderW = 0;
      this.renderH = 0;
      this.resize();
    }
    return result;
  };

  Renderer.prototype.dispose = function () {
    this.tree.dispose();
    this.sparks.pool.dispose();
    this.shootingStars.pool.dispose();
    this.fireworks.pool.dispose();
    this.post.dispose();
  };

  XMAS.Renderer = Renderer;
})(window);
