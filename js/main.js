/*
 * 启动与主循环：读取状态与分享参数、创建渲染器 / 音频 / 界面、绑定输入、
 * 驱动 requestAnimationFrame，并采集首屏时间与交互延迟。
 */
(function (window) {
  'use strict';
  var XMAS = window.XMAS = window.XMAS || {};
  var U = XMAS.util;

  var SCRIPT_START = U.now();

  function loadState(params) {
    var saved = U.store.get('state', {}) || {};
    var cfg = XMAS.CONFIG;
    var state = {
      theme: cfg.defaultTheme,
      greeting: cfg.defaultGreeting,
      blessingTo: '',
      blessingLines: (cfg.defaultBlessing || []).slice(),
      sender: '',
      quality: cfg.quality || 'auto',
      autoRotate: true,
      musicVolume: 0.8,
      musicMuted: false
    };
    /* 配置里的默认值更新过（settingsVersion 变了）：丢弃浏览器里存的旧画质偏好，改用新默认值 */
    if (saved.settingsVersion !== cfg.settingsVersion) {
      delete saved.quality;
    }
    for (var key in saved) {
      if (Object.prototype.hasOwnProperty.call(saved, key) && saved[key] !== undefined) {
        state[key] = saved[key];
      }
    }
    if (!XMAS.THEMES[state.theme]) state.theme = cfg.defaultTheme;
    if (!Array.isArray(state.blessingLines) || !state.blessingLines.length) {
      state.blessingLines = (cfg.defaultBlessing || []).slice();
    }
    /* 分享链接里的参数覆盖本地内容（但不会写回本地存储） */
    var shared = false;
    if (params.t && XMAS.THEMES[params.t]) {
      state.theme = params.t;
      shared = true;
    }
    if (params.g) {
      state.greeting = String(params.g).slice(0, 24);
      shared = true;
    }
    if (params.b) {
      var lines = String(params.b).split('\n')
        .map(function (line) { return line.trim(); })
        .filter(function (line) { return line.length > 0; })
        .slice(0, 4);
      if (lines.length) {
        state.blessingLines = lines;
        shared = true;
      }
    }
    if (params.s) {
      state.sender = String(params.s).slice(0, 12);
      shared = true;
    }
    state.shared = shared;
    return state;
  }

  function showFatal(message) {
    var overlay = document.getElementById('webgl-error');
    var text = document.getElementById('webgl-error-text');
    if (text && message) text.textContent = message;
    U.show(overlay, true);
    var bar = document.querySelector('.topbar');
    var dock = document.querySelector('.dock');
    if (bar) bar.style.display = 'none';
    if (dock) dock.style.display = 'none';
  }

  /** 画布输入：单指 / 鼠标拖拽旋转，双指捏合与滚轮缩放，轻点触发星光或照片 */
  function bindInput(canvas, renderer, onTap) {
    var active = {};
    var count = 0;
    var meta = null;
    var pinch = 0;
    var touchLike = U.env.isMobile;

    function distance() {
      var keys = Object.keys(active);
      if (keys.length < 2) return 0;
      var a = active[keys[0]];
      var b = active[keys[1]];
      var dx = a.x - b.x;
      var dy = a.y - b.y;
      return Math.sqrt(dx * dx + dy * dy);
    }

    function down(id, x, y) {
      active[id] = { x: x, y: y };
      count++;
      renderer.dragging = count;
      if (count === 1) {
        meta = { x: x, y: y, t: U.now(), moved: false };
      } else {
        meta = null;
        pinch = distance();
      }
    }

    function move(id, x, y) {
      var p = active[id];
      if (!p) return;
      var dx = x - p.x;
      var dy = y - p.y;
      p.x = x;
      p.y = y;
      if (meta) {
        var mx = x - meta.x;
        var my = y - meta.y;
        if (mx * mx + my * my > 64) meta.moved = true;
      }
      if (count === 1) {
        var dir = touchLike ? 1 : -1;
        renderer.rotateBy(dx * 0.0065 * dir, dy * 0.0048);
      } else if (count === 2) {
        var d = distance();
        if (pinch > 0 && d > 0) renderer.zoomBy((pinch - d) * 0.045);
        pinch = d;
      }
    }

    function up(id, x, y, cancelled) {
      if (!active[id]) return;
      var single = count === 1;
      delete active[id];
      count--;
      renderer.dragging = count;
      if (single && meta && !meta.moved && !cancelled && U.now() - meta.t < 340) onTap(x, y);
      if (count < 2) pinch = 0;
      if (count === 0) meta = null;
    }

    if (window.PointerEvent) {
      canvas.addEventListener('pointerdown', function (e) {
        touchLike = e.pointerType === 'touch' || U.env.isMobile;
        try { canvas.setPointerCapture(e.pointerId); } catch (err) { /* 忽略 */ }
        down(e.pointerId, e.clientX, e.clientY);
      });
      canvas.addEventListener('pointermove', function (e) {
        move(e.pointerId, e.clientX, e.clientY);
      });
      canvas.addEventListener('pointerup', function (e) {
        up(e.pointerId, e.clientX, e.clientY, false);
      });
      canvas.addEventListener('pointercancel', function (e) {
        up(e.pointerId, e.clientX, e.clientY, true);
      });
    } else {
      canvas.addEventListener('touchstart', function (e) {
        touchLike = true;
        for (var i = 0; i < e.changedTouches.length; i++) {
          var t = e.changedTouches[i];
          down('t' + t.identifier, t.clientX, t.clientY);
        }
        e.preventDefault();
      }, { passive: false });
      canvas.addEventListener('touchmove', function (e) {
        for (var j = 0; j < e.changedTouches.length; j++) {
          var m = e.changedTouches[j];
          move('t' + m.identifier, m.clientX, m.clientY);
        }
        e.preventDefault();
      }, { passive: false });
      canvas.addEventListener('touchend', function (e) {
        for (var k = 0; k < e.changedTouches.length; k++) {
          var u = e.changedTouches[k];
          up('t' + u.identifier, u.clientX, u.clientY, false);
        }
      });
      canvas.addEventListener('touchcancel', function (e) {
        for (var c = 0; c < e.changedTouches.length; c++) {
          var v = e.changedTouches[c];
          up('t' + v.identifier, v.clientX, v.clientY, true);
        }
      });
      canvas.addEventListener('mousedown', function (e) {
        touchLike = false;
        down('mouse', e.clientX, e.clientY);
      });
      window.addEventListener('mousemove', function (e) { move('mouse', e.clientX, e.clientY); });
      window.addEventListener('mouseup', function (e) { up('mouse', e.clientX, e.clientY, false); });
    }

    canvas.addEventListener('wheel', function (e) {
      e.preventDefault();
      renderer.zoomBy(e.deltaY * 0.013);
    }, { passive: false });

    /* 阻止微信 / 移动端浏览器的手势：下拉刷新、双击缩放、长按菜单 */
    canvas.addEventListener('touchmove', function (e) { e.preventDefault(); }, { passive: false });
    canvas.addEventListener('contextmenu', function (e) { e.preventDefault(); });
    document.addEventListener('gesturestart', function (e) { e.preventDefault(); });
    document.addEventListener('dblclick', function (e) { e.preventDefault(); });
  }

  function boot() {
    var canvas = document.getElementById('scene');
    var params = XMAS.readParams();
    var state = loadState(params);

    var renderer;
    try {
      renderer = new XMAS.Renderer(canvas);
    } catch (err) {
      showFatal('当前浏览器不支持 WebGL 或已关闭硬件加速。请换用新版 Chrome、Edge、Safari，或在微信内重新打开。');
      return;
    }

    var sound = new XMAS.SoundEngine();
    var player = new XMAS.MusicPlayer(sound);
    player.setVolume(state.musicVolume);
    player.setMuted(state.musicMuted);

    var app = {
      renderer: renderer,
      sound: sound,
      player: player,
      state: state,
      shared: state.shared,
      debug: XMAS.CONFIG.debug || params.debug === '1' || !!U.store.get('debug', false),
      perf: {
        scriptStart: SCRIPT_START,
        rendererReady: U.now(),
        initMs: renderer.initMs,
        firstFrame: 0,
        fcp: 0,
        latency: 0,
        latencyMax: 0,
        samples: 0
      }
    };

    /* 部署时填了 siteUrl 的话，把分享缩略图改成绝对地址（微信抓取需要） */
    if (XMAS.CONFIG.siteUrl && XMAS.CONFIG.shareImage) {
      var image = document.querySelector('meta[property="og:image"]');
      if (image) {
        var base = XMAS.CONFIG.siteUrl.replace(/\/?$/, '/');
        var rel = XMAS.CONFIG.shareImage.replace(/^\//, '');
        image.setAttribute('content', /^https?:\/\//i.test(rel) ? rel : base + rel);
      }
    }

    app.saveState = function () {
      var prev = U.store.get('state', {}) || {};
      var keep = app.shared;
      U.store.set('state', {
        theme: keep ? (prev.theme || XMAS.CONFIG.defaultTheme) : state.theme,
        greeting: keep ? (prev.greeting || XMAS.CONFIG.defaultGreeting) : state.greeting,
        blessingTo: keep ? (prev.blessingTo || '') : state.blessingTo,
        blessingLines: keep ? (prev.blessingLines || XMAS.CONFIG.defaultBlessing) : state.blessingLines,
        sender: keep ? (prev.sender || '') : state.sender,
        quality: state.quality,
        autoRotate: state.autoRotate,
        musicVolume: state.musicVolume,
        musicMuted: state.musicMuted,
        settingsVersion: XMAS.CONFIG.settingsVersion
      });
      U.store.set('debug', app.debug);
    };

    var ui = new XMAS.UI(app);
    app.ui = ui;
    renderer.autoRotate = state.autoRotate;
    ui.syncRotate();

    /* 渲染器事件 */
    renderer.onSpark = function () { sound.playSpark(); };
    renderer.onModeChange = function () { ui.syncMode(); };
    renderer.onIntroStart = function () {
      document.body.classList.add('intro-pending');
      ui.cancelPoetry();
    };
    renderer.onIntroReveal = function () {
      document.body.classList.remove('intro-pending');
    };
    renderer.onIntroComplete = function () {
      ui.playPoetry();
      tryAutoMusic();
    };
    renderer.onFirstFrame = function () {
      app.perf.firstFrame = U.now();
      if (!app.perf.fcp) app.perf.fcp = app.perf.firstFrame;
      /* 首帧之后就开始缓冲背景音乐（与开场动画并行），这样开场结束时可以立刻出声 */
      player.preload();
      /* 首屏之后再插入分享缩略图：微信抓取页面时会取第一张大图，
         但不能在首屏阶段多下载 100KB 图片 */
      window.setTimeout(function () {
        var img = document.createElement('img');
        img.className = 'share-thumb';
        img.alt = '';
        img.setAttribute('aria-hidden', 'true');
        img.src = XMAS.CONFIG.shareImage;
        document.body.appendChild(img);
      }, 2600);
    };
    renderer.onCountdownDigit = function (n) { ui.showCountdownDigit(n); };
    renderer.onFireworksEvent = function (type, detail) {
      if (type === 'launch' && !app._showChimed) {
        app._showChimed = true;
        sound.playSfx('go');
      }
      if (type === 'end') app._showChimed = false;
      sound.playFirework(type, detail);
    };
    renderer.onFireworksState = function (running) {
      ui.el['btn-show'].classList.toggle('active', !!running);
      if (!running) app._showChimed = false;
    };
    /* 固定档位下的兜底：设备实在带不动时自动降一档，并告诉用户 */
    renderer.onAutoDowngrade = function (id) {
      state.quality = id;
      ui.syncQuality();
      app.saveState();
      U.toast('设备性能不足，已自动切换到「' + XMAS.QUALITY[id].label + '」画质');
    };

    /* 首屏绘制时间（paint 指标可用时一并记录） */
    if (window.PerformanceObserver) {
      try {
        var observer = new PerformanceObserver(function (list) {
          var entries = list.getEntries();
          for (var i = 0; i < entries.length; i++) {
            if (entries[i].name === 'first-contentful-paint' && !app.perf.fcp) {
              app.perf.fcp = entries[i].startTime;
            }
          }
        });
        observer.observe({ type: 'paint', buffered: true });
      } catch (e) { /* 旧内核不支持按类型观察 */ }
    }

    bindInput(canvas, renderer, function (x, y) {
      var kind = renderer.handleTap(x, y);
      if (kind === 'photo') sound.playSfx('flip');
      markInput();
    });

    /* 交互延迟：按下 -> 下一帧画面呈现 */
    var inputStamp = 0;
    function markInput() {
      if (!inputStamp) inputStamp = U.now();
    }
    document.addEventListener('pointerdown', markInput, true);
    document.addEventListener('touchstart', markInput, { capture: true, passive: true });
    document.addEventListener('keydown', markInput, true);

    /* 音频解锁：浏览器要求用户手势，微信额外走 JSBridge */
    var pendingMusic = false;
    /* 用户手动点过播放 / 暂停 / 静音后，就不再替他自动决定 */
    function startMusicIfAllowed() {
      if (state.musicMuted || app.musicTouched || !player.tracks.length) return Promise.resolve(false);
      if (player.state === 'playing') return Promise.resolve(true);
      return player.play();
    }
    function tryAutoMusic() {
      startMusicIfAllowed().then(function (ok) {
        if (!ok && !app.musicTouched && !state.musicMuted) {
          pendingMusic = true;
          U.toast('点击屏幕任意位置即可开始播放音乐', 3600);
        }
      });
    }
    function unlockAudio() {
      sound.unlock().then(function (ok) {
        if (!ok) return;
        /* 微信桥回调或用户第一次手势：立刻尝试播放，不必等开场结束 */
        startMusicIfAllowed().then(function (started) {
          if (started) pendingMusic = false;
        });
      });
    }
    ['pointerdown', 'mousedown', 'touchstart', 'touchend', 'click', 'keydown'].forEach(function (type) {
      window.addEventListener(type, unlockAudio, { capture: true, passive: true });
    });
    if (window.WeixinJSBridge && typeof window.WeixinJSBridge.invoke === 'function') {
      window.WeixinJSBridge.invoke('getNetworkType', {}, unlockAudio);
    } else {
      document.addEventListener('WeixinJSBridgeReady', function () {
        if (window.WeixinJSBridge && typeof window.WeixinJSBridge.invoke === 'function') {
          window.WeixinJSBridge.invoke('getNetworkType', {}, unlockAudio);
        }
      }, false);
    }

    /* 分享链接里的音频直链：加入列表并选中（不自动播放，等用户点播放） */
    if (params.m && /^https?:\/\//i.test(params.m)) {
      player.addUrl(params.m).then(function (started) {
        if (started) player.pause();
        ui.syncMusic();
      });
    }

    /* 照片从本地存储恢复 */
    renderer.photos.load().then(function () { ui.renderPhotoGrid(); });

    /* 尺寸与可见性 */
    function onResize() { renderer.resize(); }
    window.addEventListener('resize', onResize);
    window.addEventListener('orientationchange', function () {
      window.setTimeout(onResize, 280);
    });
    if (window.visualViewport) {
      window.visualViewport.addEventListener('resize', onResize);
    }
    document.addEventListener('visibilitychange', function () {
      if (document.hidden) {
        player.setHidden(true);
      } else {
        player.setHidden(false);
        last = 0;
        onResize();
      }
    });

    /* 主循环 */
    var last = 0;
    var fpsFrames = 0;
    var fpsStart = U.now();
    var currentFps = 60;
    function frame(now) {
      window.requestAnimationFrame(frame);
      if (document.hidden) {
        last = 0;
        return;
      }
      var dt = last ? Math.min((now - last) / 1000, 0.08) : 0.016;
      last = now;
      renderer.render(dt);

      if (inputStamp) {
        var latency = U.now() - inputStamp;
        inputStamp = 0;
        app.perf.latency = latency;
        app.perf.samples++;
        if (latency > app.perf.latencyMax) app.perf.latencyMax = latency;
      }

      fpsFrames++;
      var elapsed = U.now() - fpsStart;
      if (elapsed >= 500) {
        currentFps = Math.round((fpsFrames * 1000) / elapsed);
        fpsFrames = 0;
        fpsStart = U.now();
        ui.syncStatus({
          count: renderer.tree.drawCount,
          theme: renderer.theme.name,
          mode: renderer.mode,
          fps: currentFps
        });
        ui.updatePerf({
          firstScreen: app.perf.firstFrame,
          fcp: app.perf.fcp,
          firstFrame: app.perf.firstFrame,
          initMs: app.perf.initMs,
          fps: currentFps,
          count: renderer.tree.drawCount,
          width: renderer.renderW,
          height: renderer.renderH,
          scale: renderer.renderScale,
          latency: app.perf.latency,
          latencyMax: app.perf.latencyMax,
          hdr: !!renderer.glx.hdr,
          mobile: renderer.mobile
        });
      }
    }
    window.requestAnimationFrame(frame);

    XMAS.app = app;
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})(window);
