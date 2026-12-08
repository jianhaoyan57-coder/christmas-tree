/*
 * 部署期配置 —— 直接修改本文件即可，无需任何构建步骤。
 * 所有字段都是可选的；留空时使用运行时自动推断的值。
 */
(function (window) {
  'use strict';
  var XMAS = window.XMAS = window.XMAS || {};

  XMAS.CONFIG = {
    /* 站点公开地址（https://你的域名/路径/）。留空 = 自动使用当前页面地址。
     * 分享二维码里放的就是这个地址：本地文件、本机地址（localhost）、局域网地址在微信里都打不开，
     * 页面会提示并且不生成二维码。部署到公网后用网址打开本页即可；也可以在这里填死公网地址。 */
    siteUrl: '',

    /* 分享文案。微信「发送给朋友」在未接入 JS-SDK 时会读取页面 <title> 与 description，
     * 这里同时用于分享面板、分享海报与系统分享。 */
    shareTitle: '送你一棵会发光的圣诞树',
    shareDesc: '点一下，点亮整片星河。圣诞快乐！',
    shareImage: 'assets/share-cover.jpg',

    /* 默认展示内容（分享链接里带了参数时以链接为准） */
    defaultTheme: 'violetNebula',
    defaultGreeting: 'Merry Christmas',
    defaultBlessing: [
      '愿这个冬夜，星光都为你亮起',
      '愿你被温柔与欢喜包围',
      '圣诞快乐，平安喜乐'
    ],

    /* 画质：'auto'（自动自适应）| 'low' | 'medium' | 'high'（精细） */
    quality: 'high',

    /* 改过默认值后把这里 +1：老用户浏览器里保存的旧偏好会被新的默认值覆盖 */
    settingsVersion: 2,

    /* 调试面板（首屏耗时 / FPS / 交互延迟）。也可用地址栏加 #debug=1 打开 */
    debug: false
  };

  /**
   * 读取地址栏里的分享参数。
   * 同时解析查询串（?a=b）和片段（#a=b）：微信打开链接时可能丢掉 # 之后的内容，
   * 所以新链接把参数放在查询串里，旧链接（# 形式）依然兼容。
   */
  XMAS.readParams = function () {
    var out = {};
    var parse = function (raw) {
      if (!raw) return;
      var pairs = raw.split('&');
      for (var i = 0; i < pairs.length; i++) {
        var kv = pairs[i];
        if (!kv) continue;
        var eq = kv.indexOf('=');
        var key = eq < 0 ? kv : kv.slice(0, eq);
        var val = eq < 0 ? '' : kv.slice(eq + 1);
        try {
          out[decodeURIComponent(key)] = decodeURIComponent(val.replace(/\+/g, ' '));
        } catch (e) {
          out[key] = val;
        }
      }
    };
    parse((window.location.search || '').replace(/^\?/, ''));
    parse((window.location.hash || '').replace(/^#/, ''));
    return out;
  };

  /**
   * 检查分享链接能否在手机 / 微信里打开。
   * 本地文件（file://）、本机地址（localhost / 127.0.0.1）和局域网地址只有本机或同一 Wi-Fi 能访问，
   * 微信扫码必然打不开 —— 必须提前说清楚，而不是生成一个没用的二维码。
   */
  XMAS.checkShareUrl = function (url) {
    var value = String(url || '');
    if (!/^https?:\/\//i.test(value)) {
      return {
        ok: false,
        code: 'LOCAL_FILE',
        message: '当前页面是从本地文件打开的，二维码里是这台电脑上的本地路径，微信扫码打不开。' +
          '请先把整个项目部署到网站（见 DEPLOY.md），用网址打开本页后再生成二维码；' +
          '也可以在 js/config.js 的 siteUrl 里填上你的网站地址。'
      };
    }
    var host = value.split('//')[1].split('/')[0].toLowerCase().replace(/:\d+$/, '');
    var isLocal = host === 'localhost' || host === '0.0.0.0' || host === '::1' || host === '[::1]' ||
      /^127\./.test(host) || /\.local$/.test(host);
    var isLan = /^192\.168\./.test(host) || /^10\./.test(host) ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(host);
    if (isLocal || isLan) {
      return {
        ok: false,
        code: 'LOCAL_HOST',
        message: '当前是' + (isLocal ? '本机地址（' : '局域网地址（') + host + '），' +
          (isLocal ? '手机和微信访问不到。' : '只有同一 Wi-Fi 下的设备能访问，微信扫码（移动网络）打不开。') +
          '请改用公网 HTTPS 地址打开本页，或在 js/config.js 的 siteUrl 里填写可公开访问的网址。'
      };
    }
    if (/^http:\/\//i.test(value)) {
      return {
        ok: true,
        code: 'INSECURE',
        message: '当前是 http 链接，微信可能提示「不安全」。建议部署到 https 地址后再分享。'
      };
    }
    return { ok: true, code: 'OK', message: '' };
  };

  /** 生成用于分享的完整链接（只携带可序列化的轻量状态） */
  XMAS.buildShareUrl = function (state) {
    var cfg = XMAS.CONFIG;
    var base = cfg.siteUrl;
    if (!base) {
      base = window.location.href.split('#')[0].split('?')[0];
    }
    var parts = [];
    var push = function (k, v) {
      if (v === undefined || v === null || v === '' || v === false) return;
      parts.push(encodeURIComponent(k) + '=' + encodeURIComponent(v));
    };
    if (state.theme) push('t', state.theme);
    if (state.greeting) push('g', state.greeting);
    if (state.blessing && state.blessing.length) push('b', state.blessing.join('\n'));
    if (state.sender) push('s', state.sender);
    if (state.musicUrl) push('m', state.musicUrl);
    /* 参数放在查询串里（微信会保留），不再用 # 片段 */
    return base + (parts.length ? '?' + parts.join('&') : '');
  };
})(window);
