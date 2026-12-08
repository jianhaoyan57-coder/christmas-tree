/*
 * 分享：本地生成专属二维码、复制链接、分享海报、微信内分享引导、系统级分享。
 *
 * 纯静态部署没有后端，因此不接入微信 JS-SDK（它需要服务端签名）：
 *   - 微信内置浏览器：弹出「点击右上角 ···」引导浮层，这是微信内唯一可行的分享入口
 *   - 普通浏览器：优先调用系统分享面板（navigator.share），否则引导微信扫码
 *   - 二维码在本机生成，链接不会经过任何第三方服务
 */
(function (window) {
  'use strict';
  var XMAS = window.XMAS = window.XMAS || {};
  var U = XMAS.util;

  var SCRIPT_FONT = '"Snell Roundhand","Apple Chancery","Segoe Script","Brush Script MT",cursive,serif';
  var KAI_FONT = '"Kaiti SC","STKaiti","KaiTi","楷体","Songti SC",serif';
  var SANS_FONT = '-apple-system,"PingFang SC","Hiragino Sans GB","Microsoft YaHei",Arial,sans-serif';

  function renderQR(canvas, url) {
    if (!canvas || !XMAS.QRCode) return null;
    var qr = null;
    try {
      /* 链接越长，纠错等级越低，避免符号过密导致微信扫不出来 */
      qr = XMAS.QRCode.encode(url, { ecc: url.length > 420 ? 'L' : 'M' });
      XMAS.QRCode.toCanvas(canvas, qr, {
        size: 216,
        margin: 3,
        dark: '#1c1408',
        light: '#fff8e7',
        rounded: 0.12
      });
    } catch (e) {
      qr = null;
    }
    return qr;
  }

  function legacyCopy(text) {
    try {
      var area = document.createElement('textarea');
      area.value = text;
      area.setAttribute('readonly', '');
      area.style.position = 'fixed';
      area.style.top = '-1000px';
      area.style.opacity = '0';
      document.body.appendChild(area);
      area.select();
      area.setSelectionRange(0, text.length);
      var ok = document.execCommand('copy');
      document.body.removeChild(area);
      return ok;
    } catch (e) {
      return false;
    }
  }

  /** 复制到剪贴板，兼容不支持 Clipboard API 的旧内核 */
  function copy(text) {
    var nav = window.navigator;
    if (nav && nav.clipboard && typeof nav.clipboard.writeText === 'function') {
      return nav.clipboard.writeText(text).then(function () { return true; }, function () {
        return legacyCopy(text);
      });
    }
    return Promise.resolve(legacyCopy(text));
  }

  /** 调用系统分享面板；不支持时返回 false */
  function nativeShare(payload) {
    var nav = window.navigator;
    if (!nav || typeof nav.share !== 'function') return Promise.resolve(false);
    try {
      return nav.share(payload).then(function () { return true; }, function () { return false; });
    } catch (e) {
      return Promise.resolve(false);
    }
  }

  function roundRect(g, x, y, w, h, r) {
    g.beginPath();
    g.moveTo(x + r, y);
    g.lineTo(x + w - r, y);
    g.quadraticCurveTo(x + w, y, x + w, y + r);
    g.lineTo(x + w, y + h - r);
    g.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    g.lineTo(x + r, y + h);
    g.quadraticCurveTo(x, y + h, x, y + h - r);
    g.lineTo(x, y + r);
    g.quadraticCurveTo(x, y, x + r, y);
    g.closePath();
  }

  /** 按宽度折行（中文按字、英文按词） */
  function wrapText(g, text, maxWidth) {
    var lines = [];
    var current = '';
    for (var i = 0; i < text.length; i++) {
      var ch = text.charAt(i);
      if (ch === '\n') {
        lines.push(current);
        current = '';
        continue;
      }
      var next = current + ch;
      if (g.measureText(next).width > maxWidth && current) {
        lines.push(current);
        current = ch;
      } else {
        current = next;
      }
    }
    if (current) lines.push(current);
    return lines;
  }

  /**
   * 生成 9:16 分享海报。返回 Promise<canvas>（照片缩略图需要异步解码）。
   * ctx: { renderer, greeting, blessingTo, blessingLines, sender, url, photos: [{dataUrl}] }
   */
  function poster(ctx) {
    var W = 1080;
    var H = 1920;
    var canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    var g = canvas.getContext('2d');
    if (!g) return null;

    /* 背景：竖屏抓取一帧圣诞树 */
    var shot = null;
    try {
      shot = ctx.renderer.capture({
        tree: true,
        size: { w: W, h: H },
        pose: { yaw: -Math.PI / 2, pitch: 0.20, distance: 22.5 }
      });
    } catch (e) {
      shot = null;
    }
    if (shot) {
      g.drawImage(shot, 0, 0, W, H);
    } else {
      var fallback = g.createLinearGradient(0, 0, 0, H);
      fallback.addColorStop(0, '#120c18');
      fallback.addColorStop(1, '#050308');
      g.fillStyle = fallback;
      g.fillRect(0, 0, W, H);
    }

    /* 上下暗角，保证文字可读 */
    var top = g.createLinearGradient(0, 0, 0, 460);
    top.addColorStop(0, 'rgba(5,3,8,0.78)');
    top.addColorStop(1, 'rgba(5,3,8,0)');
    g.fillStyle = top;
    g.fillRect(0, 0, W, 460);
    var bottom = g.createLinearGradient(0, 1020, 0, H);
    bottom.addColorStop(0, 'rgba(5,3,8,0)');
    bottom.addColorStop(0.45, 'rgba(5,3,8,0.82)');
    bottom.addColorStop(1, 'rgba(5,3,8,0.96)');
    g.fillStyle = bottom;
    g.fillRect(0, 1020, W, H - 1020);

    /* 标题 */
    g.textAlign = 'center';
    g.textBaseline = 'alphabetic';
    g.fillStyle = '#fdf2d6';
    g.shadowColor = 'rgba(246,211,123,0.75)';
    g.shadowBlur = 28;
    g.font = 'italic 600 92px ' + SCRIPT_FONT;
    g.fillText(ctx.greeting || 'Merry Christmas', W / 2, 210);
    g.shadowBlur = 0;
    g.fillStyle = 'rgba(247,239,224,0.72)';
    g.font = '30px ' + SANS_FONT;
    g.fillText(XMAS.CONFIG.shareDesc || '', W / 2, 280);

    /* 照片缩略图（最多 4 张） */
    var photos = (ctx.photos || []).slice(0, 4);
    var y = 1150;
    var pending = [];
    if (photos.length) {
      var size = 150;
      var gap = 26;
      var rowWidth = photos.length * size + (photos.length - 1) * gap;
      var x0 = (W - rowWidth) / 2;
      var rowY = y;
      for (var i = 0; i < photos.length; i++) {
        (function (index, cx) {
          pending.push(new Promise(function (resolve) {
            var img = new Image();
            var finished = false;
            var done = function () {
              if (finished) return;
              finished = true;
              resolve();
            };
            img.onload = function () {
              g.save();
              g.beginPath();
              g.arc(cx + size / 2, rowY + size / 2, size / 2 - 4, 0, Math.PI * 2);
              g.closePath();
              g.clip();
              var scale = Math.max(size / img.width, size / img.height);
              var dw = img.width * scale;
              var dh = img.height * scale;
              g.drawImage(img, cx + (size - dw) / 2, rowY + (size - dh) / 2, dw, dh);
              g.restore();
              g.strokeStyle = 'rgba(248,212,123,0.9)';
              g.lineWidth = 5;
              g.beginPath();
              g.arc(cx + size / 2, rowY + size / 2, size / 2 - 4, 0, Math.PI * 2);
              g.stroke();
              done();
            };
            img.onerror = done;
            img.src = photos[index].dataUrl;
            window.setTimeout(done, 2500);
          }));
        })(i, x0 + i * (size + gap));
      }
      y += size + 56;
    }

    /* 祝福语 */
    g.textAlign = 'left';
    g.fillStyle = '#f7efe0';
    g.shadowColor = 'rgba(0,0,0,0.85)';
    g.shadowBlur = 12;
    var textX = 84;
    var maxWidth = W - 168 - 300;
    if (ctx.blessingTo) {
      g.font = '34px ' + KAI_FONT;
      g.fillStyle = 'rgba(248,212,123,0.92)';
      g.fillText(ctx.blessingTo, textX, y + 34);
      y += 56;
    }
    g.font = '38px ' + KAI_FONT;
    g.fillStyle = '#f7efe0';
    var lines = ctx.blessingLines || [];
    for (var l = 0; l < lines.length && l < 4; l++) {
      var wrapped = wrapText(g, lines[l], maxWidth);
      for (var w = 0; w < wrapped.length && w < 2; w++) {
        g.fillText(wrapped[w], textX, y + 40);
        y += 54;
      }
    }
    if (ctx.sender) {
      g.font = '30px ' + KAI_FONT;
      g.fillStyle = 'rgba(247,239,224,0.78)';
      g.fillText('—— ' + ctx.sender, textX, y + 44);
    }
    g.shadowBlur = 0;

    /* 二维码 */
    var qrSize = 268;
    var qrX = W - qrSize - 78;
    var qrY = H - qrSize - 150;
    g.fillStyle = '#fff8e7';
    roundRect(g, qrX - 16, qrY - 16, qrSize + 32, qrSize + 32, 22);
    g.fill();
    var qrCanvas = document.createElement('canvas');
    var qr = renderQR(qrCanvas, ctx.url);
    if (qr) {
      g.drawImage(qrCanvas, qrX, qrY, qrSize, qrSize);
    }
    g.textAlign = 'center';
    g.fillStyle = 'rgba(247,239,224,0.82)';
    g.font = '26px ' + SANS_FONT;
    g.fillText('微信扫一扫 · 在微信里打开', qrX + qrSize / 2, qrY + qrSize + 58);

    /* 落款 */
    g.textAlign = 'left';
    g.fillStyle = 'rgba(248,212,123,0.85)';
    g.font = '28px ' + SANS_FONT;
    g.fillText('✧ 星河圣诞树', 84, H - 86);
    g.fillStyle = 'rgba(247,239,224,0.5)';
    g.font = '22px ' + SANS_FONT;
    g.fillText('长按识别二维码', 84, H - 48);

    return Promise.all(pending).then(function () { return canvas; });
  }

  XMAS.Share = {
    renderQR: renderQR,
    copy: copy,
    nativeShare: nativeShare,
    poster: poster
  };
})(window);
