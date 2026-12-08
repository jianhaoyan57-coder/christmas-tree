/*
 * 界面层：工具栏、设置面板、音乐面板、分享 / 祝福 / 照片弹窗、祝福语打字机、
 * 状态栏、性能信息与快捷键。只负责 DOM，不直接操作渲染器内部状态。
 */
(function (window) {
  'use strict';
  var XMAS = window.XMAS = window.XMAS || {};
  var U = XMAS.util;

  function formatTime(sec) {
    if (!isFinite(sec) || sec < 0) return '0:00';
    var total = Math.floor(sec);
    var m = Math.floor(total / 60);
    var s = total % 60;
    return m + ':' + (s < 10 ? '0' : '') + s;
  }

  /** 统一的拖拽绑定：优先 PointerEvent，缺失时回退到 touch + mouse */
  function bindDrag(el, handlers) {
    if (window.PointerEvent) {
      el.addEventListener('pointerdown', function (e) {
        try { el.setPointerCapture(e.pointerId); } catch (err) { /* 忽略 */ }
        handlers.down(e.clientX, e);
        e.preventDefault();
      });
      el.addEventListener('pointermove', function (e) { handlers.move(e.clientX, e); });
      el.addEventListener('pointerup', function (e) { handlers.up(e); });
      el.addEventListener('pointercancel', function (e) { handlers.up(e); });
      return;
    }
    el.addEventListener('touchstart', function (e) {
      handlers.down(e.changedTouches[0].clientX, e);
      e.preventDefault();
    }, { passive: false });
    el.addEventListener('touchmove', function (e) {
      handlers.move(e.changedTouches[0].clientX, e);
      e.preventDefault();
    }, { passive: false });
    el.addEventListener('touchend', function (e) { handlers.up(e); });
    el.addEventListener('mousedown', function (e) {
      handlers.down(e.clientX, e);
      e.preventDefault();
    });
    window.addEventListener('mousemove', function (e) { handlers.move(e.clientX, e); });
    window.addEventListener('mouseup', function (e) { handlers.up(e); });
  }

  /** 进度 / 音量滑块 */
  function makeSlider(el, fill, thumb, onInput, onCommit) {
    var value = 0;
    var dragging = false;
    function ratio(clientX) {
      var rect = el.getBoundingClientRect();
      return U.clamp((clientX - rect.left) / Math.max(1, rect.width), 0, 1);
    }
    function paint(v) {
      fill.style.width = (v * 100) + '%';
      thumb.style.left = (v * 100) + '%';
      el.setAttribute('aria-valuenow', String(Math.round(v * 100)));
    }
    bindDrag(el, {
      down: function (x) {
        dragging = true;
        value = ratio(x);
        paint(value);
        if (onInput) onInput(value, true);
      },
      move: function (x) {
        if (!dragging) return;
        value = ratio(x);
        paint(value);
        if (onInput) onInput(value, true);
      },
      up: function () {
        if (!dragging) return;
        dragging = false;
        if (onCommit) onCommit(value);
      }
    });
    el.addEventListener('keydown', function (e) {
      var step = 0;
      if (e.key === 'ArrowRight' || e.key === 'ArrowUp') step = 0.02;
      else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') step = -0.02;
      else if (e.key === 'Home') step = -1;
      else if (e.key === 'End') step = 1;
      if (!step) return;
      e.preventDefault();
      value = U.clamp(value + step, 0, 1);
      paint(value);
      if (onInput) onInput(value, false);
      if (onCommit) onCommit(value);
    });
    return {
      set: function (v) {
        if (dragging) return;
        value = U.clamp(v, 0, 1);
        paint(value);
      },
      value: function () { return value; },
      isDragging: function () { return dragging; }
    };
  }

  function UI(app) {
    this.app = app;
    this.poetryToken = 0;
    this.hintTimer = 0;
    this.el = {};
    var ids = [
      'greeting', 'status', 'btn-share', 'btn-photos', 'photo-badge', 'btn-blessing', 'btn-settings',
      'poetry', 'poetry-to', 'poetry-lines', 'countdown', 'settings-panel', 'theme-group', 'quality-group',
      'btn-replay', 'btn-reset', 'btn-full', 'btn-debug', 'btn-mode', 'mode-label', 'btn-show', 'btn-music',
      'btn-rotate', 'rotate-label', 'music-panel', 'music-name', 'music-state', 'btn-music-close',
      'btn-music-prev', 'btn-music-play', 'btn-music-next', 'music-current', 'music-progress',
      'music-progress-fill', 'music-progress-thumb', 'music-duration', 'btn-music-mute', 'music-volume',
      'music-volume-fill', 'music-volume-thumb', 'music-volume-text', 'btn-music-upload', 'btn-music-url',
      'music-list', 'share-dialog', 'qr-canvas', 'qr-box', 'share-warning', 'share-summary', 'share-url',
      'btn-copy', 'btn-wechat', 'btn-poster', 'btn-native-share', 'share-note', 'poster-box', 'poster-img',
      'blessing-dialog',
      'input-greeting', 'input-to', 'input-lines', 'input-sender', 'btn-blessing-save', 'btn-blessing-reset',
      'photo-dialog', 'btn-photo-upload', 'btn-photo-clear', 'photo-status', 'photo-grid', 'url-dialog',
      'input-audio-url', 'btn-audio-url-ok', 'wechat-guide', 'btn-guide-close', 'hint', 'perf',
      'photo-input', 'audio-input', 'webgl-error', 'webgl-error-text', 'toast'
    ];
    for (var i = 0; i < ids.length; i++) this.el[ids[i]] = document.getElementById(ids[i]);

    this._buildThemes();
    this._bind();
    this._syncAll();
  }

  /* ---------- 构建 ---------- */
  UI.prototype._buildThemes = function () {
    var self = this;
    var group = this.el['theme-group'];
    group.innerHTML = '';
    XMAS.THEME_ORDER.forEach(function (id) {
      var theme = XMAS.THEMES[id];
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'theme-swatch';
      btn.dataset.theme = id;
      btn.title = theme.name;
      btn.setAttribute('aria-label', '主题：' + theme.name);
      btn.style.background = theme.swatch;
      btn.addEventListener('click', function () {
        self.applyTheme(id);
        self.app.sound.playSfx('theme');
      });
      group.appendChild(btn);
    });
  };

  /* ---------- 事件绑定 ---------- */
  UI.prototype._bind = function () {
    var self = this;
    var el = this.el;
    var app = this.app;
    var renderer = app.renderer;

    /* 顶部按钮 */
    el['btn-share'].addEventListener('click', function () { self.openShare(); });
    el['btn-photos'].addEventListener('click', function () { self.openPhotos(); });
    el['btn-blessing'].addEventListener('click', function () { self.openBlessing(); });
    el['btn-settings'].addEventListener('click', function () { self.togglePanel('settings-panel'); });

    /* 主操作 */
    el['btn-mode'].addEventListener('click', function () {
      var mode = renderer.toggleMode();
      app.sound.playSfx(mode === 'SCATTER' ? 'explode' : 'gather');
      self.syncMode();
    });
    el['btn-show'].addEventListener('click', function () {
      if (renderer.isShowRunning()) {
        renderer.cancelShow();
        U.toast('已停止烟花秀');
      } else if (renderer.startShow()) {
        app.sound.playSfx('ui');
      }
    });
    el['btn-music'].addEventListener('click', function () { self.togglePanel('music-panel'); });
    el['btn-rotate'].addEventListener('click', function () { self.toggleRotate(); });

    /* 设置面板 */
    el['btn-replay'].addEventListener('click', function () {
      self.cancelPoetry();
      renderer.replayIntro();
      self.togglePanel('settings-panel', false);
    });
    el['btn-reset'].addEventListener('click', function () {
      renderer.resetView();
      self.syncMode();
    });
    el['btn-full'].addEventListener('click', function () { self.toggleFullscreen(); });
    el['btn-debug'].addEventListener('click', function () {
      app.debug = !app.debug;
      U.show(el.perf, app.debug);
      self.saveState();
    });
    U.$$('#quality-group .chip').forEach(function (chip) {
      chip.addEventListener('click', function () { self.applyQuality(chip.dataset.quality); });
    });

    /* 标题即祝福语入口 */
    el.greeting.addEventListener('click', function () { self.openBlessing(); });

    /* 音乐面板 */
    el['btn-music-close'].addEventListener('click', function () { self.togglePanel('music-panel', false); });
    el['btn-music-play'].addEventListener('click', function () {
      app.musicTouched = true;
      /* 静音状态下点播放：自动取消静音，否则用户会以为没声音 */
      if (app.player.muted) app.player.setMuted(false);
      app.player.toggle();
    });
    el['btn-music-prev'].addEventListener('click', function () { app.player.prev(); });
    el['btn-music-next'].addEventListener('click', function () { app.player.next(); });
    el['btn-music-mute'].addEventListener('click', function () {
      app.musicTouched = true;
      app.player.setMuted(!app.player.muted);
      self.saveState();
    });
    el['btn-music-upload'].addEventListener('click', function () { el['audio-input'].click(); });
    el['btn-music-url'].addEventListener('click', function () { self.openModal('url-dialog'); });
    el['audio-input'].addEventListener('change', function () {
      var file = el['audio-input'].files && el['audio-input'].files[0];
      el['audio-input'].value = '';
      if (!file) return;
      app.player.addFile(file).then(function (ok) {
        U.toast(ok ? '已切换到：' + file.name : '无法播放这个音频文件');
      });
    });
    el['btn-audio-url-ok'].addEventListener('click', function () {
      var url = el['input-audio-url'].value;
      if (!/^https?:\/\//i.test(url.trim())) {
        U.toast('请填写以 http(s) 开头的音频地址');
        return;
      }
      self.closeModal('url-dialog');
      app.player.addUrl(url).then(function (ok) {
        U.toast(ok ? '已添加并开始播放' : '无法播放这个地址，请检查是否可直接访问');
      });
    });

    this.progress = makeSlider(el['music-progress'], el['music-progress-fill'], el['music-progress-thumb'],
      function (value) {
        self.el['music-current'].textContent = formatTime(value * app.player.duration);
      },
      function (value) { app.player.seekRatio(value); });
    this.volume = makeSlider(el['music-volume'], el['music-volume-fill'], el['music-volume-thumb'],
      function (value) {
        el['music-volume-text'].textContent = String(Math.round(value * 100));
        app.player.setVolume(value);
      },
      function () { self.saveState(); });

    app.player.on('state', function () { self.syncMusic(); });
    app.player.on('track', function () { self.syncMusic(); });
    app.player.on('list', function () { self.renderTrackList(); });
    app.player.on('time', function (info) { self.syncTime(info); });
    app.player.on('volume', function (info) {
      el['music-volume-text'].textContent = String(Math.round(info.volume * 100));
      el['btn-music-mute'].classList.toggle('muted', info.muted);
      self.volume.set(info.muted ? 0 : info.volume);
    });
    app.player.on('error', function (info) {
      if (info && info.code === 'URL_UNPLAYABLE') {
        U.toast('「' + info.name + '」无法播放：请确认地址可直接访问，且允许跨域');
      } else {
        U.toast('音乐播放失败，请检查音频文件或地址是否可用');
      }
      self.syncMusic();
    });

    /* 分享弹窗 */
    el['btn-copy'].addEventListener('click', function () {
      XMAS.Share.copy(self.shareUrl).then(function (ok) {
        U.toast(ok ? '链接已复制，去微信粘贴给好友吧' : '复制失败，请长按链接手动复制');
      });
    });
    el['btn-wechat'].addEventListener('click', function () { self.shareToWeChat(); });
    el['btn-poster'].addEventListener('click', function () { self.makePoster(); });
    el['btn-native-share'].addEventListener('click', function () {
      XMAS.Share.nativeShare({
        title: XMAS.CONFIG.shareTitle,
        text: XMAS.CONFIG.shareDesc,
        url: self.shareUrl
      }).then(function (ok) {
        if (!ok) U.toast('当前浏览器不支持系统分享，请复制链接或扫码');
      });
    });
    el['btn-guide-close'].addEventListener('click', function () { U.show(el['wechat-guide'], false); });

    /* 祝福编辑 */
    el['btn-blessing-save'].addEventListener('click', function () { self.saveBlessing(); });
    el['btn-blessing-reset'].addEventListener('click', function () { self.resetBlessing(); });

    /* 照片挂件 */
    el['btn-photo-upload'].addEventListener('click', function () { el['photo-input'].click(); });
    el['btn-photo-clear'].addEventListener('click', function () {
      renderer.photos.clear().then(function () {
        self.renderPhotoGrid();
        U.toast('已清空照片');
      });
    });
    el['photo-input'].addEventListener('change', function () {
      var files = Array.prototype.slice.call(el['photo-input'].files || []);
      el['photo-input'].value = '';
      if (!files.length) return;
      var remain = renderer.photos.max - renderer.photos.count();
      if (remain <= 0) {
        U.toast('最多只能挂 ' + renderer.photos.max + ' 张照片');
        return;
      }
      if (files.length > remain) {
        files = files.slice(0, remain);
        U.toast('超出上限，只保留前 ' + remain + ' 张');
      }
      var chain = Promise.resolve();
      var failed = 0;
      files.forEach(function (file) {
        chain = chain.then(function () {
          return XMAS.readPhotoFile(file)
            .then(function (record) { return renderer.photos.add(record); })
            .catch(function () { failed++; });
        });
      });
      chain.then(function () {
        self.renderPhotoGrid();
        if (failed) U.toast('有 ' + failed + ' 张图片无法读取');
        else U.toast('已添加，切换到「星云散开」即可看到');
      });
    });
    renderer.photos.onChange = function (count) {
      U.setText(el['photo-badge'], String(count));
      U.show(el['photo-badge'], count > 0);
      self.renderPhotoGrid();
    };

    /* 弹窗关闭：点遮罩、点关闭按钮、按 Esc */
    U.$$('[data-close]').forEach(function (btn) {
      btn.addEventListener('click', function () { self.closeModal(btn.dataset.close); });
    });
    ['share-dialog', 'blessing-dialog', 'photo-dialog', 'url-dialog'].forEach(function (id) {
      el[id].addEventListener('click', function (e) {
        if (e.target === el[id]) self.closeModal(id);
      });
    });
    el['wechat-guide'].addEventListener('click', function (e) {
      if (e.target === el['wechat-guide']) U.show(el['wechat-guide'], false);
    });

    /* 点击空白处收起面板 */
    document.addEventListener('pointerdown', function (e) {
      if (el['settings-panel'].classList.contains('hidden')) return;
      if (el['settings-panel'].contains(e.target) || el['btn-settings'].contains(e.target)) return;
      self.togglePanel('settings-panel', false);
    });

    /* 快捷键 */
    document.addEventListener('keydown', function (e) {
      var tag = (e.target && e.target.tagName) || '';
      if (tag === 'INPUT' || tag === 'TEXTAREA' || e.metaKey || e.ctrlKey || e.altKey) return;
      var key = e.key;
      if (key === 'Escape') {
        self.closeAll();
        return;
      }
      if (key === ' ' || key === 'Spacebar') {
        e.preventDefault();
        self.toggleRotate();
      } else if (key === 'x' || key === 'X') {
        var mode = renderer.toggleMode();
        app.sound.playSfx(mode === 'SCATTER' ? 'explode' : 'gather');
        self.syncMode();
      } else if (key === 'i' || key === 'I') {
        self.cancelPoetry();
        renderer.replayIntro();
      } else if (key === 'r' || key === 'R') {
        renderer.resetView();
        self.syncMode();
      } else if (key === 'f' || key === 'F') {
        self.toggleFullscreen();
      } else if (key === 'm' || key === 'M') {
        self.togglePanel('music-panel');
      } else if (key === 'p' || key === 'P') {
        self.openShare();
      } else if (key === 'g' || key === 'G') {
        if (renderer.focusNearestPhoto()) app.sound.playSfx('flip');
        else U.toast('先切换到「星云散开」并上传照片');
      }
    });

    /* 不支持的能力直接隐藏入口 */
    if (!document.documentElement.requestFullscreen && !document.documentElement.webkitRequestFullscreen) {
      U.show(el['btn-full'], false);
    }
    if (!window.navigator || typeof window.navigator.share !== 'function') {
      U.show(el['btn-native-share'], false);
    }
  };

  /* ---------- 状态同步 ---------- */
  UI.prototype._syncAll = function () {
    var app = this.app;
    this.applyTheme(app.state.theme, true);
    this.applyQuality(app.state.quality, true);
    this.syncMode();
    this.syncRotate();
    this.syncGreeting();
    this.syncMusic();
    this.renderTrackList();
    this.renderPhotoGrid();
    this.volume.set(app.player.volume);
    this.el['music-volume-text'].textContent = String(Math.round(app.player.volume * 100));
    this.el['btn-music-mute'].classList.toggle('muted', app.player.muted);
    U.show(this.el.perf, !!app.debug);
    this.hideHintLater();
  };

  UI.prototype.saveState = function () {
    if (this.app.saveState) this.app.saveState();
  };

  UI.prototype.applyTheme = function (id, silent) {
    var theme = XMAS.THEMES[id];
    if (!theme) return;
    var app = this.app;
    app.state.theme = id;
    app.renderer.setTheme(id);
    var root = document.documentElement;
    root.style.setProperty('--text-color', theme.textColor);
    root.style.setProperty('--text-glow', theme.textGlow);
    root.style.setProperty('--gold', theme.accent);
    U.$$('#theme-group .theme-swatch').forEach(function (btn) {
      btn.classList.toggle('active', btn.dataset.theme === id);
    });
    if (!silent) this.saveState();
  };

  UI.prototype.applyQuality = function (quality, silent) {
    var app = this.app;
    var id = quality === 'auto' ? 'medium' : quality;
    if (!XMAS.QUALITY[id]) {
      quality = 'auto';
      id = 'medium';
    }
    app.state.quality = quality;
    U.$$('#quality-group .chip').forEach(function (chip) {
      chip.classList.toggle('active', chip.dataset.quality === quality);
    });
    if (silent) {
      app.renderer.setQuality(id, quality === 'auto');
    } else {
      /* 重建粒子会占用主线程，先让按钮的高亮状态画出来 */
      window.setTimeout(function () {
        app.renderer.setQuality(id, quality === 'auto');
      }, 40);
      this.saveState();
    }
  };

  UI.prototype.syncQuality = function () {
    var quality = this.app.state.quality;
    U.$$('#quality-group .chip').forEach(function (chip) {
      chip.classList.toggle('active', chip.dataset.quality === quality);
    });
  };

  UI.prototype.syncMode = function () {
    var mode = this.app.renderer.mode;
    this.el['mode-label'].textContent = mode === 'TREE' ? '星云散开' : '聚成圣诞树';
    this.el['btn-mode'].classList.toggle('active', mode === 'SCATTER');
  };

  UI.prototype.syncRotate = function () {
    var on = this.app.renderer.autoRotate;
    this.el['btn-rotate'].setAttribute('aria-pressed', on ? 'true' : 'false');
    this.el['rotate-label'].textContent = on ? '旋转中' : '已暂停';
  };

  UI.prototype.toggleRotate = function () {
    var renderer = this.app.renderer;
    renderer.autoRotate = !renderer.autoRotate;
    this.syncRotate();
    this.saveState();
  };

  UI.prototype.syncGreeting = function () {
    var state = this.app.state;
    this.el.greeting.textContent = state.greeting || 'Merry Christmas';
    document.title = (state.greeting || 'Merry Christmas') + ' · 星河圣诞树';
    var meta = document.querySelector('meta[property="og:title"]');
    if (meta) meta.setAttribute('content', XMAS.CONFIG.shareTitle);
  };

  UI.prototype.syncStatus = function (info) {
    var parts = [
      Number(info.count).toLocaleString('en-US') + ' 粒子',
      info.theme,
      info.mode === 'SCATTER' ? '星云' : '圣诞树',
      info.fps + ' FPS'
    ];
    U.setText(this.el.status, parts.join(' · '));
  };

  UI.prototype.hideHintLater = function () {
    var hint = this.el.hint;
    window.clearTimeout(this.hintTimer);
    this.hintTimer = window.setTimeout(function () {
      hint.style.opacity = '0';
    }, 9000);
  };

  /* ---------- 面板与弹窗 ---------- */
  UI.prototype.togglePanel = function (id, force) {
    var panel = this.el[id];
    var open = force === undefined ? panel.classList.contains('hidden') : !!force;
    if (open && id === 'settings-panel') this.togglePanel('music-panel', false);
    if (open && id === 'music-panel') this.togglePanel('settings-panel', false);
    U.show(panel, open);
    var trigger = id === 'settings-panel' ? this.el['btn-settings'] : this.el['btn-music'];
    trigger.setAttribute('aria-expanded', open ? 'true' : 'false');
  };

  UI.prototype.openModal = function (id) {
    this.togglePanel('settings-panel', false);
    this.togglePanel('music-panel', false);
    U.show(this.el[id], true);
  };

  UI.prototype.closeModal = function (id) {
    U.show(this.el[id], false);
  };

  UI.prototype.closeAll = function () {
    var self = this;
    ['share-dialog', 'blessing-dialog', 'photo-dialog', 'url-dialog', 'wechat-guide'].forEach(function (id) {
      self.closeModal(id);
    });
    this.togglePanel('settings-panel', false);
    this.togglePanel('music-panel', false);
  };

  /* ---------- 音乐 ---------- */
  UI.prototype.syncMusic = function () {
    var player = this.app.player;
    var track = player.current();
    var stateText = player.state === 'playing' ? '播放中' : (player.state === 'paused' ? '已暂停' : '未播放');
    if (!track) stateText = '请先添加音乐';
    U.setText(this.el['music-name'], track ? track.name : '还没有音乐');
    U.setText(this.el['music-state'], stateText);
    this.el['btn-music-play'].classList.toggle('playing', player.state === 'playing');
    this.el['btn-music-play'].setAttribute('aria-label', player.state === 'playing' ? '暂停' : '播放');
    this.el['btn-music-play'].disabled = !track;
    this.renderTrackList();
    this.syncTime({ current: player.currentTime, duration: player.duration });
  };

  UI.prototype.syncTime = function (info) {
    var duration = info.duration || 0;
    U.setText(this.el['music-current'], formatTime(info.current || 0));
    U.setText(this.el['music-duration'], formatTime(duration));
    if (!this.progress.isDragging()) {
      this.progress.set(duration > 0 ? (info.current || 0) / duration : 0);
    }
  };

  UI.prototype.renderTrackList = function () {
    var self = this;
    var player = this.app.player;
    var list = this.el['music-list'];
    list.innerHTML = '';
    if (!player.tracks.length) {
      var empty = document.createElement('p');
      empty.className = 'music-empty';
      empty.textContent = '还没有音乐：点击上方「上传本地音乐」或「粘贴音频直链」添加。';
      list.appendChild(empty);
      self.syncTime({ current: 0, duration: 0 });
      return;
    }
    player.tracks.forEach(function (track, index) {
      var chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'track-chip' + (index === player.index ? ' active' : '');
      chip.textContent = track.name;
      chip.title = track.type === 'file' ? '本地文件' : (track.type === 'asset' ? '站点自带音乐' : '音频直链');
      chip.addEventListener('click', function () {
        player.select(index, true);
      });
      list.appendChild(chip);
    });
    self.syncTime({ current: player.currentTime, duration: player.duration });
  };

  /* ---------- 照片 ---------- */
  UI.prototype.renderPhotoGrid = function () {
    var self = this;
    var photos = this.app.renderer.photos;
    var grid = this.el['photo-grid'];
    grid.innerHTML = '';
    photos.items.forEach(function (item) {
      var cell = document.createElement('div');
      cell.className = 'photo-thumb';
      var img = document.createElement('img');
      img.src = item.dataUrl;
      img.alt = '照片挂件';
      img.loading = 'lazy';
      var remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'photo-remove';
      remove.textContent = '×';
      remove.setAttribute('aria-label', '删除这张照片');
      remove.addEventListener('click', function () {
        photos.remove(item.id).then(function () { self.renderPhotoGrid(); });
      });
      cell.appendChild(img);
      cell.appendChild(remove);
      grid.appendChild(cell);
    });
    U.setText(this.el['photo-status'],
      photos.count() ? '共 ' + photos.count() + ' 张 · 只保存在这台设备上' : '照片只保存在这台设备上，不会上传到任何服务器。');
  };

  UI.prototype.openPhotos = function () {
    this.renderPhotoGrid();
    this.openModal('photo-dialog');
  };

  /* ---------- 祝福语 ---------- */
  UI.prototype.openBlessing = function () {
    var state = this.app.state;
    this.el['input-greeting'].value = state.greeting || '';
    this.el['input-to'].value = state.blessingTo || '';
    this.el['input-lines'].value = (state.blessingLines || []).join('\n');
    this.el['input-sender'].value = state.sender || '';
    this.openModal('blessing-dialog');
  };

  UI.prototype.saveBlessing = function () {
    var state = this.app.state;
    /* 用户主动编辑后，这份内容就归本机所有（不再随分享链接覆盖） */
    this.app.shared = false;
    var lines = this.el['input-lines'].value.split('\n')
      .map(function (line) { return line.trim(); })
      .filter(function (line) { return line.length > 0; })
      .slice(0, 4);
    state.greeting = this.el['input-greeting'].value.trim() || XMAS.CONFIG.defaultGreeting;
    state.blessingTo = this.el['input-to'].value.trim();
    state.blessingLines = lines.length ? lines : XMAS.CONFIG.defaultBlessing.slice();
    state.sender = this.el['input-sender'].value.trim();
    this.syncGreeting();
    this.saveState();
    this.closeModal('blessing-dialog');
    this.playPoetry();
    U.toast('祝福已保存');
  };

  UI.prototype.resetBlessing = function () {
    var state = this.app.state;
    state.greeting = XMAS.CONFIG.defaultGreeting;
    state.blessingTo = '';
    state.blessingLines = XMAS.CONFIG.defaultBlessing.slice();
    state.sender = '';
    this.el['input-greeting'].value = state.greeting;
    this.el['input-to'].value = '';
    this.el['input-lines'].value = state.blessingLines.join('\n');
    this.el['input-sender'].value = '';
    this.syncGreeting();
    this.saveState();
  };

  UI.prototype.cancelPoetry = function () {
    this.poetryToken++;
    U.show(this.el.poetry, false);
  };

  /** 开场结束后逐字打出祝福语，停留片刻后淡出 */
  UI.prototype.playPoetry = function () {
    var self = this;
    var state = this.app.state;
    var box = this.el.poetry;
    var to = this.el['poetry-to'];
    var linesEl = this.el['poetry-lines'];
    var token = ++this.poetryToken;
    to.textContent = state.blessingTo || '';
    linesEl.innerHTML = '';
    box.classList.remove('fade');
    U.show(box, true);

    var lines = (state.blessingLines || []).slice(0, 4);
    var cursor = document.createElement('span');
    cursor.className = 'cursor';
    var lineIndex = 0;
    var charIndex = 0;
    var current = null;

    function finish() {
      if (token !== self.poetryToken) return;
      if (cursor.parentNode) cursor.parentNode.removeChild(cursor);
      if (state.sender) {
        var sign = document.createElement('div');
        sign.className = 'line';
        sign.textContent = '—— ' + state.sender;
        linesEl.appendChild(sign);
      }
      window.setTimeout(function () {
        if (token !== self.poetryToken) return;
        box.classList.add('fade');
        window.setTimeout(function () {
          if (token === self.poetryToken) U.show(box, false);
        }, 1300);
      }, 3600);
    }

    function step() {
      if (token !== self.poetryToken) return;
      if (lineIndex >= lines.length) {
        finish();
        return;
      }
      if (!current) {
        current = document.createElement('div');
        current.className = 'line';
        linesEl.appendChild(current);
        current.appendChild(cursor);
      }
      var text = lines[lineIndex];
      if (charIndex < text.length) {
        cursor.parentNode.insertBefore(document.createTextNode(text.charAt(charIndex)), cursor);
        charIndex++;
        window.setTimeout(step, 72);
      } else {
        lineIndex++;
        charIndex = 0;
        current = null;
        window.setTimeout(step, 320);
      }
    }
    step();
  };

  /** 设备不支持顶点纹理时，用 DOM 数字兜底显示倒计时 */
  UI.prototype.showCountdownDigit = function (n) {
    var el = this.el.countdown;
    if (!this.app.renderer.tree.canMorphDigits) {
      el.textContent = String(n);
      U.show(el, true);
      window.setTimeout(function () { U.show(el, false); }, 900);
    }
    this.app.sound.playSfx('count');
  };

  /* ---------- 分享 ---------- */
  UI.prototype.openShare = function () {
    var app = this.app;
    var state = app.state;
    this.shareUrl = XMAS.buildShareUrl({
      theme: state.theme,
      greeting: state.greeting,
      blessing: state.blessingLines,
      sender: state.sender,
      musicUrl: app.player.shareUrl()
    });
    var check = XMAS.checkShareUrl(this.shareUrl);
    this.shareOk = check.ok;

    /* 链接在手机上打不开时，直接说明原因，不生成误导性的二维码 */
    U.setText(this.el['share-warning'], check.message || '');
    U.show(this.el['share-warning'], !check.ok || check.code === 'INSECURE');
    U.show(this.el['qr-box'], check.ok);
    this.el['btn-wechat'].disabled = !check.ok;
    this.el['btn-poster'].disabled = !check.ok;

    var qr = check.ok ? XMAS.Share.renderQR(this.el['qr-canvas'], this.shareUrl) : null;
    this.el['share-url'].value = this.shareUrl;
    var photos = app.renderer.photos.count();
    var notes = [];
    var currentTrack = app.player.current();
    if (check.ok && !qr) notes.push('链接过长，二维码生成失败，请改用复制链接分享。');
    if (photos) notes.push('照片只保存在本机，不会随链接分享；可以生成海报把照片带给好友。');
    if (!currentTrack) {
      notes.push('当前没有音乐：好友打开后需要自己上传音乐，或你改用「音频直链」再分享。');
    } else if (currentTrack.type === 'file') {
      notes.push('当前播放的是本地音乐，好友打开后听不到；想让好友也听到，请改用「音频直链」。');
    }
    U.setText(this.el['share-note'], notes.join(' '));
    U.setText(this.el['share-summary'], check.ok
      ? '主题「' + XMAS.THEMES[state.theme].name + '」' +
        (state.blessingTo ? ' · ' + state.blessingTo : '') + ' · 扫码即可在微信里打开完整圣诞树'
      : '当前页面无法生成可用的分享二维码');
    U.show(this.el['poster-box'], false);
    this.openModal('share-dialog');
  };

  UI.prototype.shareToWeChat = function () {
    if (!this.shareOk) {
      U.toast('当前链接在微信里打不开，请先把项目部署到网站');
      return;
    }
    if (U.env.isWeChat) {
      /* 微信内无法用 JS 调起分享面板，引导用户点右上角菜单 */
      U.show(this.el['wechat-guide'], true);
      return;
    }
    XMAS.Share.nativeShare({
      title: XMAS.CONFIG.shareTitle,
      text: XMAS.CONFIG.shareDesc,
      url: this.shareUrl
    }).then(function (ok) {
      if (!ok) U.toast('请用微信扫描左侧二维码，或复制链接发给好友');
    });
  };

  UI.prototype.makePoster = function () {
    var self = this;
    var app = this.app;
    if (!this.shareOk) {
      U.toast('当前链接在微信里打不开，请先把项目部署到网站再生成海报');
      return;
    }
    U.toast('正在生成海报…');
    /* 延后一帧再干活：先让「正在生成」的提示画出来，避免点击后界面卡住 */
    window.setTimeout(function () {
      var promise = XMAS.Share.poster({
        renderer: app.renderer,
        greeting: app.state.greeting,
        blessingTo: app.state.blessingTo,
        blessingLines: app.state.blessingLines,
        sender: app.state.sender,
        url: self.shareUrl,
        photos: app.renderer.photos.items
      });
      Promise.resolve(promise).then(function (canvas) {
        if (!canvas) {
          U.toast('海报生成失败');
          return;
        }
        var dataUrl;
        try {
          dataUrl = canvas.toDataURL('image/jpeg', 0.9);
        } catch (e) {
          U.toast('海报生成失败');
          return;
        }
        self.el['poster-img'].src = dataUrl;
        U.show(self.el['poster-box'], true);
        if (!U.env.isWeChat) {
          var link = document.createElement('a');
          link.href = dataUrl;
          link.download = 'christmas-tree-poster.jpg';
          link.textContent = '下载海报';
          link.className = 'ghost-btn';
          link.style.display = 'inline-block';
          link.style.marginTop = '10px';
          var box = self.el['poster-box'];
          var old = box.querySelector('a');
          if (old) box.removeChild(old);
          box.appendChild(link);
        }
        U.toast('海报已生成');
      });
    }, 60);
  };

  /* ---------- 其他 ---------- */
  UI.prototype.toggleFullscreen = function () {
    var doc = document;
    var root = doc.documentElement;
    var isFull = doc.fullscreenElement || doc.webkitFullscreenElement;
    try {
      if (isFull) {
        (doc.exitFullscreen || doc.webkitExitFullscreen).call(doc);
      } else {
        (root.requestFullscreen || root.webkitRequestFullscreen).call(root);
      }
    } catch (e) {
      U.toast('当前浏览器不支持全屏');
    }
  };

  UI.prototype.updatePerf = function (info) {
    if (!this.app.debug) return;
    this.el.perf.textContent = [
      '首屏 ' + Math.round(info.firstScreen) + ' ms（FCP ' + Math.round(info.fcp) + ' / 首帧 ' + Math.round(info.firstFrame) + '）',
      '初始化 ' + Math.round(info.initMs) + ' ms · FPS ' + info.fps + ' · ' + Number(info.count).toLocaleString('en-US') + ' 粒子',
      '渲染 ' + info.width + '×' + info.height + ' · 缩放 ' + info.scale.toFixed(2),
      '交互延迟 ' + Math.round(info.latency) + ' ms（最大 ' + Math.round(info.latencyMax) + '）',
      'HDR ' + (info.hdr ? '开' : '关') + ' · ' + (info.mobile ? '移动端' : '桌面端')
    ].join('\n');
  };

  XMAS.UI = UI;
  XMAS.formatTime = formatTime;
})(window);
