/*
 * 音频：
 *   SoundEngine —— AudioContext 生命周期、音量总线、全部音效（全部程序合成，零音频文件）
 *   MusicPlayer —— 统一的音乐控制：本地音频文件 / 音频直链，
 *                  提供播放、暂停、进度、音量、上下曲，并向上层抛出事件
 *
 * 兼容性要点：
 *   - iOS / 微信内置浏览器必须在用户手势里 resume AudioContext；微信额外走 WeixinJSBridge 解锁
 *   - iOS 不支持 HTMLMediaElement.volume，因此本地/在线音频统一接入 WebAudio 增益节点控制音量
 *   - 跨域音频若未允许 CORS，会自动回退为「不经 WebAudio」播放（此时 iOS 上音量滑块无效）
 */
(function (window) {
  'use strict';
  var XMAS = window.XMAS = window.XMAS || {};
  var U = XMAS.util;

  /* ---------- SoundEngine ---------- */
  function SoundEngine() {
    this.ctx = null;
    this.master = null;
    this.musicGain = null;
    this.sfxGain = null;
    this.noise = null;
    this.sfxEnabled = true;
    this.musicVolume = 0.8;
    this.muted = false;
    this.hidden = false;
    this.ducking = false;
    this._duckTimer = 0;
    this._unlocking = null;
    this._lastSpark = 0;
    this._sparkIndex = 0;
    this._lastLaunch = 0;
  }

  SoundEngine.prototype._ctor = function () {
    return window.AudioContext || window.webkitAudioContext || null;
  };

  SoundEngine.prototype.ensure = function () {
    if (this.ctx) return this.ctx;
    var Ctor = this._ctor();
    if (!Ctor) return null;
    var ctx;
    try {
      ctx = new Ctor();
    } catch (e) {
      return null;
    }
    this.ctx = ctx;

    try {
      if (window.navigator && window.navigator.audioSession) {
        window.navigator.audioSession.type = 'playback';
      }
    } catch (e) { /* 忽略 */ }

    this.master = ctx.createGain();
    this.master.gain.value = 0.9;
    this.master.connect(ctx.destination);

    this.musicGain = ctx.createGain();
    this.musicGain.gain.value = this._gainValue();
    this.musicGain.connect(this.master);

    var sfxOut = this.master;
    if (typeof ctx.createDynamicsCompressor === 'function') {
      var comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -6;
      comp.knee.value = 12;
      comp.ratio.value = 3;
      comp.attack.value = 0.003;
      comp.release.value = 0.15;
      comp.connect(this.master);
      sfxOut = comp;
    }
    this.sfxGain = ctx.createGain();
    this.sfxGain.gain.value = 1.0;
    this.sfxGain.connect(sfxOut);

    var rate = ctx.sampleRate || 44100;
    var length = Math.max(1, Math.floor(rate * 1.2));
    var buffer = ctx.createBuffer(1, length, rate);
    var data = buffer.getChannelData(0);
    for (var i = 0; i < length; i++) data[i] = Math.random() * 2 - 1;
    this.noise = buffer;

    return ctx;
  };

  SoundEngine.prototype._gainValue = function () {
    if (this.muted) return 0;
    return Math.pow(U.clamp(this.musicVolume, 0, 1), 1.6) * (this.ducking ? 0.5 : 1);
  };

  /** 烟花炸响时把背景音乐压低一半，让烟花声更突出 */
  SoundEngine.prototype.duckMusic = function (seconds) {
    var self = this;
    this.ducking = true;
    this._rampGain(this._gainValue());
    window.clearTimeout(this._duckTimer);
    this._duckTimer = window.setTimeout(function () {
      self.ducking = false;
      self._rampGain(self._gainValue());
    }, (seconds || 2.4) * 1000);
  };

  SoundEngine.prototype._rampGain = function (target) {
    if (!this.musicGain || !this.ctx) return;
    var param = this.musicGain.gain;
    var now = this.ctx.currentTime;
    try {
      param.cancelScheduledValues(now);
      param.setValueAtTime(param.value, now);
      param.linearRampToValueAtTime(target, now + 0.08);
    } catch (e) {
      param.value = target;
    }
  };

  SoundEngine.prototype.setMusicVolume = function (volume) {
    this.musicVolume = U.clamp(volume, 0, 1);
    this._rampGain(this._gainValue());
  };

  SoundEngine.prototype.setMuted = function (muted) {
    this.muted = !!muted;
    this._rampGain(this._gainValue());
  };

  SoundEngine.prototype.setSfxEnabled = function (enabled) {
    this.sfxEnabled = !!enabled;
  };

  /** 在用户手势 / 微信桥回调里调用，恢复被浏览器挂起的 AudioContext */
  SoundEngine.prototype.unlock = function () {
    var ctx = this.ensure();
    if (!ctx) return Promise.resolve(false);
    if (ctx.state === 'running') return Promise.resolve(true);
    if (this._unlocking) return this._unlocking;
    var self = this;
    this._unlocking = new Promise(function (resolve) {
      var settled = false;
      var done = function () {
        if (settled) return;
        settled = true;
        self._unlocking = null;
        resolve(ctx.state === 'running');
      };
      /* iOS：先播一个静音片段打通音频通道 */
      try {
        var silent = ctx.createBuffer(1, 1, 22050);
        var src = ctx.createBufferSource();
        src.buffer = silent;
        src.connect(ctx.destination);
        src.start(0);
      } catch (e) { /* 忽略 */ }
      try {
        var p = ctx.resume();
        if (p && typeof p.then === 'function') p.then(done, done);
        else window.setTimeout(done, 80);
      } catch (e) {
        done();
      }
      window.setTimeout(done, 600);
    });
    return this._unlocking;
  };

  SoundEngine.prototype.setHidden = function (hidden) {
    this.hidden = !!hidden;
    if (!this.ctx) return;
    try {
      if (this.hidden && this.ctx.state === 'running') this.ctx.suspend();
      else if (!this.hidden && this.ctx.state !== 'closed' && this.ctx.state !== 'running') this.ctx.resume();
    } catch (e) { /* 忽略 */ }
  };

  SoundEngine.prototype._sfxReady = function () {
    return this.sfxEnabled && !this.hidden && this.ctx && this.ctx.state === 'running' && this.sfxGain;
  };

  /* 钟琴音色：正弦基频 + 2 倍频三角波 */
  SoundEngine.prototype.bell = function (freq, duration, volume, delay, dest) {
    var ctx = this.ctx;
    if (!ctx || !freq) return;
    var start = ctx.currentTime + (delay || 0);
    var out = dest || this.sfxGain;
    var env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, start);
    env.gain.linearRampToValueAtTime(volume, start + 0.008);
    env.gain.exponentialRampToValueAtTime(0.0001, start + duration);
    env.connect(out);

    var o1 = ctx.createOscillator();
    o1.type = 'sine';
    o1.frequency.setValueAtTime(freq, start);
    o1.connect(env);
    o1.start(start);
    o1.stop(start + duration + 0.02);

    var o2 = ctx.createOscillator();
    o2.type = 'triangle';
    o2.frequency.setValueAtTime(freq * 2, start);
    var over = ctx.createGain();
    over.gain.value = 0.24;
    o2.connect(over);
    over.connect(env);
    o2.start(start);
    o2.stop(start + duration + 0.02);
  };

  SoundEngine.prototype._out = function (node, pan) {
    var ctx = this.ctx;
    if (pan && typeof ctx.createStereoPanner === 'function') {
      var panner = ctx.createStereoPanner();
      panner.pan.value = U.clamp(pan, -0.85, 0.85);
      node.connect(panner);
      panner.connect(this.sfxGain);
    } else {
      node.connect(this.sfxGain);
    }
  };

  SoundEngine.prototype._whoosh = function (pan, big) {
    var ctx = this.ctx;
    var start = ctx.currentTime;
    var src = ctx.createBufferSource();
    src.buffer = this.noise;
    var bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.value = 2.4;
    bp.frequency.setValueAtTime(480, start);
    bp.frequency.exponentialRampToValueAtTime(2600, start + 0.55);
    var env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, start);
    env.gain.linearRampToValueAtTime(big ? 0.30 : 0.22, start + 0.08);
    env.gain.exponentialRampToValueAtTime(0.0001, start + 0.6);
    src.connect(bp);
    bp.connect(env);
    this._out(env, pan);
    src.start(start);
    src.stop(start + 0.65);
  };

  SoundEngine.prototype._click = function (pan, delay, volume) {
    var ctx = this.ctx;
    var start = ctx.currentTime + delay;
    var src = ctx.createBufferSource();
    src.buffer = this.noise;
    var hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.setValueAtTime(2600, start);
    var env = ctx.createGain();
    env.gain.setValueAtTime(volume, start);
    env.gain.exponentialRampToValueAtTime(0.0001, start + 0.045);
    src.connect(hp);
    hp.connect(env);
    this._out(env, pan);
    src.start(start, Math.random() * 0.12);
    src.stop(start + 0.06);
  };

  SoundEngine.prototype._boom = function (pan, big) {
    var ctx = this.ctx;
    var start = ctx.currentTime;

    var osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(big ? 150 : 190, start);
    osc.frequency.exponentialRampToValueAtTime(42, start + 0.35);
    var og = ctx.createGain();
    og.gain.setValueAtTime(big ? 0.9 : 0.65, start);
    og.gain.exponentialRampToValueAtTime(0.0001, start + 0.42);
    osc.connect(og);
    this._out(og, pan);
    osc.start(start);
    osc.stop(start + 0.45);

    var src = ctx.createBufferSource();
    src.buffer = this.noise;
    var lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(big ? 3200 : 2400, start);
    lp.frequency.exponentialRampToValueAtTime(300, start + 0.7);
    var ng = ctx.createGain();
    ng.gain.setValueAtTime(big ? 0.75 : 0.55, start);
    ng.gain.exponentialRampToValueAtTime(0.0001, start + 0.8);
    src.connect(lp);
    lp.connect(ng);
    this._out(ng, pan);
    src.start(start);
    src.stop(start + 0.85);

    var clicks = big ? 9 : 5;
    for (var i = 0; i < clicks; i++) {
      this._click(pan, 0.18 + Math.random() * 0.55, big ? 0.28 : 0.2);
    }
  };

  /** 烟花音效：launch = 升空呼啸，burst = 炸响 + 噼啪 */
  SoundEngine.prototype.playFirework = function (type, detail) {
    if (!this._sfxReady()) return;
    var pan = (detail && detail.pan) || 0;
    var big = !!(detail && detail.big);
    if (type === 'launch') {
      var now = U.now();
      if (now - this._lastLaunch < 60) return;
      this._lastLaunch = now;
      this._whoosh(pan, big);
    } else if (type === 'burst') {
      this._boom(pan, big);
      this.duckMusic(big ? 2.8 : 2.2);
    }
  };

  SoundEngine.prototype.playSpark = function () {
    if (!this._sfxReady()) return;
    var now = U.now();
    if (now - this._lastSpark < 70) return;
    this._lastSpark = now;
    var scale = [1046.5, 1174.66, 1318.51, 1567.98, 1760.0];
    this.bell(scale[this._sparkIndex++ % scale.length], 0.3, 0.085, 0, this.sfxGain);
  };

  SoundEngine.prototype.playSfx = function (type) {
    if (!this._sfxReady()) return;
    var self = this;
    var arp = function (notes, duration, volume, gap) {
      for (var i = 0; i < notes.length; i++) {
        self.bell(notes[i], duration, volume, i * gap, self.sfxGain);
      }
    };
    if (type === 'flip') arp([1046.5, 1318.5], 0.28, 0.12, 0.07);
    else if (type === 'explode') arp([659.3, 783.99, 1046.5, 1318.5, 2093.0], 0.42, 0.12, 0.055);
    else if (type === 'gather') arp([1568.0, 1318.5, 1046.5, 659.3], 0.38, 0.12, 0.06);
    else if (type === 'theme') arp([784.0, 1046.5, 1318.5, 1568.0], 0.35, 0.11, 0.055);
    else if (type === 'count') arp([880.0], 0.34, 0.16, 0);
    else if (type === 'go') arp([523.25, 659.25, 783.99, 1046.5], 0.5, 0.14, 0.06);
    else if (type === 'ui') arp([1568.0], 0.12, 0.05, 0);
  };

  /* ---------- 媒体元素后端：本地文件 / 音频直链 ---------- */
  function ElementBackend(engine, url, remote) {
    this.engine = engine;
    this.url = url;
    this.remote = !!remote;
    this.kind = 'element';
    this.routed = false;
    this.node = null;
    this.error = null;
    this.audio = this._createElement(this.remote);
  }
  ElementBackend.prototype._createElement = function (withCors) {
    var audio = new window.Audio();
    audio.preload = 'auto';
    audio.loop = true;
    audio.setAttribute('playsinline', '');
    audio.setAttribute('webkit-playsinline', '');
    if (withCors) audio.crossOrigin = 'anonymous';
    audio.src = this.url;
    return audio;
  };
  ElementBackend.prototype.load = function () {
    var self = this;
    var audio = this.audio;
    return new Promise(function (resolve) {
      if (audio.readyState >= 1) { resolve(true); return; }
      var settled = false;
      var finish = function (ok) {
        if (settled) return;
        settled = true;
        if (!ok) self.error = 'LOAD_FAILED';
        resolve(ok);
      };
      audio.addEventListener('loadedmetadata', function () { finish(true); });
      audio.addEventListener('error', function () { finish(false); });
      window.setTimeout(function () { finish(audio.readyState >= 1); }, 9000);
    });
  };
  ElementBackend.prototype._route = function () {
    if (this.routed) return;
    var ctx = this.engine.ctx;
    if (!ctx || typeof ctx.createMediaElementSource !== 'function') return;
    try {
      this.node = ctx.createMediaElementSource(this.audio);
      this.node.connect(this.engine.musicGain);
      this.routed = true;
    } catch (e) {
      this.routed = false;
    }
  };
  ElementBackend.prototype.play = function () {
    var self = this;
    this.engine.ensure();
    this._route();
    if (!this.routed) this._applyVolume();
    var promise;
    try {
      promise = this.audio.play();
    } catch (e) {
      return Promise.resolve(false);
    }
    if (promise && typeof promise.then === 'function') {
      return promise.then(function () {
        self.error = null;
        return true;
      }, function (err) {
        self.error = (err && err.name) || 'PLAY_FAILED';
        return false;
      });
    }
    return Promise.resolve(true);
  };
  ElementBackend.prototype.pause = function () {
    try { this.audio.pause(); } catch (e) { /* 忽略 */ }
  };
  ElementBackend.prototype.seek = function (sec) {
    try {
      this.audio.currentTime = U.clamp(sec, 0, Math.max(0, this.duration - 0.05));
    } catch (e) { /* 忽略 */ }
  };
  ElementBackend.prototype._applyVolume = function () {
    try {
      this.audio.volume = this.engine.muted ? 0 : U.clamp(this.engine.musicVolume, 0, 1);
    } catch (e) { /* 忽略 */ }
  };
  ElementBackend.prototype.setVolume = function () {
    if (!this.routed) this._applyVolume();
  };
  /** 跨域被拒时换一个不带 CORS、不接 WebAudio 的元素重试 */
  ElementBackend.prototype.fallback = function () {
    try { this.audio.pause(); } catch (e) { /* 忽略 */ }
    this.remote = false;
    this.routed = false;
    this.node = null;
    this.audio = this._createElement(false);
    this.error = null;
  };
  ElementBackend.prototype.dispose = function () {
    try {
      this.audio.pause();
      this.audio.removeAttribute('src');
      this.audio.load();
    } catch (e) { /* 忽略 */ }
    if (this.node) {
      try { this.node.disconnect(); } catch (e) { /* 忽略 */ }
    }
    this.node = null;
  };
  Object.defineProperty(ElementBackend.prototype, 'currentTime', {
    get: function () { return this.audio.currentTime || 0; }
  });
  Object.defineProperty(ElementBackend.prototype, 'duration', {
    get: function () {
      var d = this.audio.duration;
      return (typeof d === 'number' && isFinite(d) && d > 0) ? d : 0;
    }
  });

  /* ---------- MusicPlayer ---------- */
  function MusicPlayer(engine) {
    this.engine = engine;
    this.tracks = [];
    this.index = 0;
    this.backend = null;
    this.state = 'idle';
    this.volume = engine.musicVolume;
    this.muted = false;
    this.listeners = {};
    this.error = null;
    this._timer = 0;
    this._hiddenWasPlaying = false;
    /* 随站点一起发布的背景音乐：打开即有音乐，分享给好友也能听到同一首。
     * 音频文件放在 assets/audio/ 下，属于站点资源，不占用首屏加载（开场结束后才请求）。 */
    this.tracks.push({
      id: 'asset-music',
      type: 'asset',
      name: 'Beautiful Crush',
      data: { url: 'assets/audio/beautiful-crush.mp3', name: 'Beautiful Crush' }
    });
  }

  MusicPlayer.prototype.on = function (event, fn) {
    (this.listeners[event] || (this.listeners[event] = [])).push(fn);
  };
  MusicPlayer.prototype._emit = function (event, payload) {
    var list = this.listeners[event];
    if (!list) return;
    for (var i = 0; i < list.length; i++) {
      try { list[i](payload); } catch (e) { /* 忽略单个监听器的异常 */ }
    }
  };

  MusicPlayer.prototype.current = function () {
    return this.tracks[this.index] || null;
  };
  Object.defineProperty(MusicPlayer.prototype, 'duration', {
    get: function () { return this.backend ? this.backend.duration : 0; }
  });
  Object.defineProperty(MusicPlayer.prototype, 'currentTime', {
    get: function () { return this.backend ? this.backend.currentTime : 0; }
  });
  Object.defineProperty(MusicPlayer.prototype, 'playing', {
    get: function () { return this.state === 'playing'; }
  });

  MusicPlayer.prototype._createBackend = function (track) {
    return new ElementBackend(this.engine, track.data.url, track.type === 'url');
  };

  MusicPlayer.prototype._setState = function (state) {
    if (this.state === state) return;
    this.state = state;
    this._emit('state', state);
    this._syncTimer();
    this._syncMediaSession();
  };

  MusicPlayer.prototype._syncTimer = function () {
    if (this.state === 'playing' && !this._timer) {
      this._timer = window.setInterval(this._emitTime.bind(this), 200);
    } else if (this.state !== 'playing' && this._timer) {
      window.clearInterval(this._timer);
      this._timer = 0;
    }
  };
  MusicPlayer.prototype._emitTime = function () {
    this._emit('time', { current: this.currentTime, duration: this.duration });
  };

  MusicPlayer.prototype._syncMediaSession = function () {
    var nav = window.navigator;
    if (!nav || !nav.mediaSession || typeof window.MediaMetadata !== 'function') return;
    var self = this;
    var track = this.current();
    try {
      nav.mediaSession.metadata = new window.MediaMetadata({
        title: track ? track.name : '星河圣诞树',
        artist: '星河圣诞树',
        album: 'Merry Christmas'
      });
      nav.mediaSession.playbackState = this.state === 'playing' ? 'playing' : 'paused';
      nav.mediaSession.setActionHandler('play', function () { self.play(); });
      nav.mediaSession.setActionHandler('pause', function () { self.pause(); });
      nav.mediaSession.setActionHandler('previoustrack', function () { self.prev(); });
      nav.mediaSession.setActionHandler('nexttrack', function () { self.next(); });
    } catch (e) { /* 老浏览器不支持部分 action */ }
  };

  MusicPlayer.prototype._disposeBackend = function () {
    if (this.backend) {
      this.backend.dispose();
      this.backend = null;
    }
  };

  /** 播放当前曲目（首次播放需要用户手势或微信桥解锁） */
  MusicPlayer.prototype.play = function () {
    var self = this;
    var track = this.current();
    if (!track) return Promise.resolve(false);
    return this.engine.unlock().then(function (unlocked) {
      if (!unlocked) return false;
      /* 预加载失败的后端直接丢弃，重新创建 */
      if (self.backend && self.backend.error === 'LOAD_FAILED') {
        self.backend.dispose();
        self.backend = null;
      }
      if (!self.backend) {
        self.backend = self._createBackend(track);
        return self.backend.load().then(function (loaded) {
          if (!loaded) {
            self._handleFailure();
            return false;
          }
          return self._startBackend();
        });
      }
      return self._startBackend();
    });
  };

  /** 提前创建音频元素并开始缓冲（不播放），与开场动画并行，点播放时不用等下载 */
  MusicPlayer.prototype.preload = function () {
    if (this.backend || !this.tracks.length) return;
    var track = this.current();
    if (!track) return;
    this.backend = this._createBackend(track);
    this.backend.load();
  };

  MusicPlayer.prototype._startBackend = function () {
    var self = this;
    return this.backend.play().then(function (ok) {
      if (!ok) {
        self._handleFailure();
        return false;
      }
      self.error = null;
      self._setState('playing');
      self._emitTime();
      return true;
    });
  };

  /** 播放失败：跨域先回退重试，仍失败则保留曲目并通知界面 */
  MusicPlayer.prototype._handleFailure = function () {
    var self = this;
    var backend = this.backend;
    var track = this.current();
    this.error = (backend && backend.error) || 'PLAY_FAILED';
    if (backend && backend.kind === 'element' && track && track.type === 'url' && backend.remote) {
      backend.fallback();
      return backend.load().then(function (loaded) {
        if (!loaded) {
          self._emit('error', { code: 'URL_UNPLAYABLE', name: track.name });
          return false;
        }
        return backend.play().then(function (ok) {
          if (ok) {
            self.error = null;
            self._setState('playing');
            return true;
          }
          self._emit('error', { code: 'URL_UNPLAYABLE', name: track.name });
          return false;
        });
      });
    }
    this._giveUp();
    return Promise.resolve(false);
  };

  /** 放弃本次播放：销毁后端并回到未播放状态 */
  MusicPlayer.prototype._giveUp = function () {
    var track = this.current();
    this._disposeBackend();
    this._setState('idle');
    this._emit('error', { code: 'PLAY_FAILED', name: track ? track.name : '' });
  };

  MusicPlayer.prototype.pause = function () {
    if (this.backend) this.backend.pause();
    this._setState('paused');
    this._emitTime();
  };

  MusicPlayer.prototype.toggle = function () {
    if (this.state === 'playing') {
      this.pause();
      return Promise.resolve(false);
    }
    return this.play();
  };

  MusicPlayer.prototype.seek = function (sec) {
    if (!this.backend || !this.duration) return;
    this.backend.seek(sec);
    this._emitTime();
  };

  MusicPlayer.prototype.seekRatio = function (ratio) {
    if (!this.duration) return;
    this.seek(U.clamp(ratio, 0, 1) * this.duration);
  };

  MusicPlayer.prototype.setVolume = function (volume) {
    this.volume = U.clamp(volume, 0, 1);
    this.engine.setMusicVolume(this.volume);
    if (this.backend) this.backend.setVolume();
    this._emit('volume', { volume: this.volume, muted: this.muted });
  };

  MusicPlayer.prototype.setMuted = function (muted) {
    this.muted = !!muted;
    this.engine.setMuted(this.muted);
    if (this.backend) this.backend.setVolume();
    this._emit('volume', { volume: this.volume, muted: this.muted });
  };

  /** 切换曲目；autoPlay 为 false 时只选中不播放 */
  MusicPlayer.prototype.select = function (index, autoPlay) {
    /* 用 !(>= && <) 的写法，顺带挡掉 NaN（列表为空时 next/prev 会算出 NaN） */
    if (!(index >= 0 && index < this.tracks.length)) return Promise.resolve(false);
    var wasPlaying = this.state === 'playing';
    this._disposeBackend();
    this.index = index;
    this._setState('idle');
    this._emit('track', this.current());
    if (autoPlay || wasPlaying) return this.play();
    return Promise.resolve(false);
  };

  MusicPlayer.prototype.next = function () {
    if (!this.tracks.length) return Promise.resolve(false);
    return this.select((this.index + 1) % this.tracks.length, true);
  };
  MusicPlayer.prototype.prev = function () {
    if (!this.tracks.length) return Promise.resolve(false);
    return this.select((this.index - 1 + this.tracks.length) % this.tracks.length, true);
  };

  /** 添加本地音频文件（只保存在当前设备） */
  MusicPlayer.prototype.addFile = function (file) {
    if (!file) return Promise.resolve(false);
    var url;
    try {
      url = window.URL.createObjectURL(file);
    } catch (e) {
      return Promise.resolve(false);
    }
    var name = String(file.name || '本地音乐').replace(/\.[^.]+$/, '');
    this.tracks.push({ id: 'file-' + Date.now(), type: 'file', name: name, data: { url: url, name: name } });
    this._emit('list', this.tracks);
    return this.select(this.tracks.length - 1, true);
  };

  /** 添加音频直链（可随分享链接一起传递） */
  MusicPlayer.prototype.addUrl = function (url) {
    var clean = String(url || '').trim();
    if (!/^https?:\/\//i.test(clean)) return Promise.resolve(false);
    var name = '在线音乐';
    try {
      var last = clean.split('?')[0].split('/').pop();
      if (last) name = decodeURIComponent(last).replace(/\.[^.]+$/, '') || name;
    } catch (e) { /* 忽略 */ }
    for (var i = 0; i < this.tracks.length; i++) {
      if (this.tracks[i].type === 'url' && this.tracks[i].data.url === clean) {
        return this.select(i, true);
      }
    }
    this.tracks.push({ id: 'url-' + Date.now(), type: 'url', name: name, data: { url: clean, name: name } });
    this._emit('list', this.tracks);
    return this.select(this.tracks.length - 1, true);
  };

  /** 当前曲目若是音频直链则返回地址（用于分享），否则返回空串 */
  MusicPlayer.prototype.shareUrl = function () {
    var track = this.current();
    return track && track.type === 'url' ? track.data.url : '';
  };

  /** 页面隐藏时暂停，回到前台后恢复 */
  MusicPlayer.prototype.setHidden = function (hidden) {
    if (hidden) {
      this._hiddenWasPlaying = this.state === 'playing';
      if (this._hiddenWasPlaying) this.pause();
      this.engine.setHidden(true);
      return;
    }
    this.engine.setHidden(false);
    if (this._hiddenWasPlaying) {
      this._hiddenWasPlaying = false;
      this.play();
    }
  };

  XMAS.SoundEngine = SoundEngine;
  XMAS.MusicPlayer = MusicPlayer;
})(window);
