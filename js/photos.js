/*
 * 照片挂件：本地持久化（IndexedDB，失败时降级为内存）+ 圆形流金徽章渲染。
 * 照片只在「星云散开」形态下浮现，点击可放大观赏；全部保存在本机，不会上传到任何服务器。
 */
(function (window) {
  'use strict';
  var XMAS = window.XMAS = window.XMAS || {};
  var U = XMAS.util;
  var TAU = U.TAU;

  /* ---------- 存储 ---------- */
  function PhotoStore() {
    this.db = null;
    this.memory = [];
    this.ready = this._open();
  }

  PhotoStore.prototype._open = function () {
    var self = this;
    return new Promise(function (resolve) {
      var idb = window.indexedDB || window.webkitIndexedDB;
      if (!idb) { resolve(false); return; }
      var request;
      try {
        request = idb.open('xmas-photos', 1);
      } catch (e) {
        resolve(false);
        return;
      }
      request.onupgradeneeded = function () {
        var db = request.result;
        if (!db.objectStoreNames.contains('photos')) {
          db.createObjectStore('photos', { keyPath: 'id' });
        }
      };
      request.onsuccess = function () {
        self.db = request.result;
        resolve(true);
      };
      request.onerror = function () { resolve(false); };
      request.onblocked = function () { resolve(false); };
    });
  };

  PhotoStore.prototype._tx = function (mode, run) {
    var self = this;
    return this.ready.then(function (ok) {
      if (!ok || !self.db) return null;
      return new Promise(function (resolve, reject) {
        var tx = self.db.transaction('photos', mode);
        var store = tx.objectStore('photos');
        var result = run(store);
        tx.oncomplete = function () { resolve(result && result.result !== undefined ? result.result : null); };
        tx.onerror = function () { reject(tx.error); };
        tx.onabort = function () { reject(tx.error); };
      });
    });
  };

  PhotoStore.prototype.all = function () {
    var self = this;
    return this.ready.then(function (ok) {
      if (!ok || !self.db) return self.memory.slice();
      return self._tx('readonly', function (store) { return store.getAll(); })
        .then(function (list) { return list || []; })
        .catch(function () { return self.memory.slice(); });
    });
  };

  PhotoStore.prototype.add = function (record) {
    this.memory.push(record);
    return this._tx('readwrite', function (store) { return store.put(record); })
      .catch(function () { return null; });
  };

  PhotoStore.prototype.remove = function (id) {
    this.memory = this.memory.filter(function (r) { return r.id !== id; });
    return this._tx('readwrite', function (store) { return store.delete(id); })
      .catch(function () { return null; });
  };

  PhotoStore.prototype.clear = function () {
    this.memory = [];
    return this._tx('readwrite', function (store) { return store.clear(); })
      .catch(function () { return null; });
  };

  /* ---------- 渲染 ---------- */
  var QUAD_VS = [
    'precision highp float;',
    'attribute vec2 a_pos;',
    'uniform mat4 u_viewProj;',
    'uniform vec3 u_center;',
    'uniform vec3 u_camRight;',
    'uniform vec3 u_camUp;',
    'uniform float u_size;',
    'varying vec2 v_uv;',
    '',
    'void main() {',
    '  vec2 p = a_pos * 1.18;',
    '  v_uv = p;',
    '  vec3 world = u_center + (u_camRight * p.x + u_camUp * p.y) * u_size;',
    '  gl_Position = u_viewProj * vec4(world, 1.0);',
    '}'
  ].join('\n');

  var QUAD_FS = [
    XMAS.FS_PRECISION,
    'uniform sampler2D u_tex;',
    'uniform vec3 u_accent;',
    'uniform vec2 u_crop;',
    'uniform float u_opacity;',
    'uniform float u_focus;',
    'uniform float u_time;',
    'varying vec2 v_uv;',
    '',
    'void main() {',
    '  float r = length(v_uv);',
    '  if (r > 1.18) discard;',
    '  float inner = 1.0 - smoothstep(0.845, 0.865, r);',
    '  vec2 tuv = (v_uv / 0.86) * 0.5 + 0.5;',
    '  tuv = (tuv - 0.5) * u_crop + 0.5;',
    '  vec3 photo = texture2D(u_tex, clamp(tuv, 0.0, 1.0)).rgb;',
    '  photo *= 1.0 - 0.22 * smoothstep(0.5, 0.86, r);',
    '  float ring = smoothstep(0.845, 0.865, r) * (1.0 - smoothstep(0.96, 1.0, r));',
    '  float ang = atan(v_uv.y, v_uv.x);',
    '  float sheen = 0.62 + 0.38 * sin(ang * 2.0 + u_time * 0.9);',
    '  vec3 gold = mix(vec3(1.0, 0.86, 0.55), u_accent, 0.35) * (0.72 + 0.55 * sheen);',
    '  float halo = exp(-max(r - 1.0, 0.0) * 11.0) * 0.42 * (1.0 - smoothstep(1.0, 1.18, r));',
    '  vec3 col = mix(photo * inner, gold, ring) + gold * halo;',
    '  float alpha = max(max(inner, ring), halo) * u_opacity;',
    '  col *= mix(1.0, 1.12, u_focus);',
    '  gl_FragColor = vec4(col * alpha, alpha);',
    '}'
  ].join('\n');

  function PhotoWall(glx, store) {
    this.glx = glx;
    this.store = store;
    this.items = [];
    this.max = 24;
    this.accent = [0.97, 0.83, 0.48];
    this.focusId = null;
    this.ringRadius = 6.4;
    this.ringY = 4.8;
    this.rotation = 0;
    this.scatter = 0;
    this.visible = false;
    this.onChange = null;
    this.initGL();
  }

  PhotoWall.prototype.initGL = function () {
    var glx = this.glx;
    this.program = glx.program(QUAD_VS, QUAD_FS, ['a_pos']);
    this.quad = glx.buffer(new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]));
    for (var i = 0; i < this.items.length; i++) {
      this.items[i].tex = null;
      this._createTexture(this.items[i]);
    }
  };

  PhotoWall.prototype._createTexture = function (item) {
    var self = this;
    var glx = this.glx;
    if (!item.image) {
      var img = new Image();
      item.image = img;
      img.onload = function () {
        item.tex = glx.textureFromImage(img);
        self._notify();
      };
      img.src = item.dataUrl;
      return;
    }
    if (item.image.complete && item.image.naturalWidth) {
      item.tex = glx.textureFromImage(item.image);
    }
  };

  PhotoWall.prototype._notify = function () {
    if (this.onChange) this.onChange(this.items.length);
  };

  /** 释放 GL 资源但保留照片数据（上下文丢失时调用） */
  PhotoWall.prototype.disposeGL = function () {
    if (this.program) this.program.dispose();
    if (this.quad) this.quad.dispose();
    for (var i = 0; i < this.items.length; i++) {
      if (this.items[i].tex) {
        this.glx.deleteTexture(this.items[i].tex);
        this.items[i].tex = null;
      }
    }
    this.program = null;
    this.quad = null;
  };

  /** 从存储恢复全部照片 */
  PhotoWall.prototype.load = function () {
    var self = this;
    if (!this.store) return Promise.resolve(0);
    return this.store.all().then(function (list) {
      for (var i = 0; i < list.length && self.items.length < self.max; i++) {
        self._push(list[i]);
      }
      self._layout();
      self._notify();
      return self.items.length;
    });
  };

  PhotoWall.prototype._push = function (record) {
    if (this.items.length >= this.max) return false;
    for (var i = 0; i < this.items.length; i++) {
      if (this.items[i].id === record.id) return false;
    }
    var item = {
      id: record.id,
      dataUrl: record.dataUrl,
      w: record.w || 1,
      h: record.h || 1,
      tex: null,
      image: null,
      angle: 0,
      y: 0,
      focusT: 0,
      opacity: 0,
      born: U.now()
    };
    this.items.push(item);
    this._createTexture(item);
    return true;
  };

  PhotoWall.prototype.add = function (record) {
    var self = this;
    if (!this._push(record)) return Promise.resolve(false);
    this._layout();
    this._notify();
    return (this.store ? this.store.add(record) : Promise.resolve()).then(function () { return true; });
  };

  PhotoWall.prototype.remove = function (id) {
    var self = this;
    this.items = this.items.filter(function (item) {
      if (item.id === id && item.tex) self.glx.deleteTexture(item.tex);
      return item.id !== id;
    });
    if (this.focusId === id) this.focusId = null;
    this._layout();
    this._notify();
    return this.store ? this.store.remove(id) : Promise.resolve();
  };

  PhotoWall.prototype.clear = function () {
    for (var i = 0; i < this.items.length; i++) {
      if (this.items[i].tex) this.glx.deleteTexture(this.items[i].tex);
    }
    this.items = [];
    this.focusId = null;
    this._notify();
    return this.store ? this.store.clear() : Promise.resolve();
  };

  PhotoWall.prototype.count = function () { return this.items.length; };

  PhotoWall.prototype._layout = function () {
    var n = this.items.length;
    for (var i = 0; i < n; i++) {
      this.items[i].angle = (i / n) * TAU;
      this.items[i].y = this.ringY + ((i % 3) - 1) * 0.55;
    }
  };

  PhotoWall.prototype.setAccent = function (hex) {
    var m = /^#?([0-9a-f]{6})$/i.exec(hex || '');
    if (!m) return;
    var v = parseInt(m[1], 16);
    this.accent = [((v >> 16) & 255) / 255, ((v >> 8) & 255) / 255, (v & 255) / 255];
  };

  /** 是否需要绘制（散开形态且有照片） */
  PhotoWall.prototype.shouldRender = function () {
    return this.items.length > 0 && this.scatter > 0.02;
  };

  PhotoWall.prototype.update = function (dt, elapsed, scatterFactor, focusId) {
    this.scatter = scatterFactor;
    this.focusId = focusId;
    this.rotation = elapsed * 0.06;
    var visible = scatterFactor > 0.02 ? U.smooth((scatterFactor - 0.25) / 0.6) : 0;
    for (var i = 0; i < this.items.length; i++) {
      var item = this.items[i];
      var target = item.id === focusId ? 1 : 0;
      item.focusT += (target - item.focusT) * U.damp(target > item.focusT ? 7 : 9, dt);
      var dim = focusId && item.id !== focusId ? 0.32 : 1;
      item.opacity = visible * dim;
    }
  };

  /** 照片中心的世界坐标 */
  PhotoWall.prototype.centerOf = function (item, frame, out) {
    var a = item.angle + this.rotation;
    var rx = Math.cos(a) * this.ringRadius;
    var rz = Math.sin(a) * this.ringRadius;
    out[0] = rx;
    out[1] = item.y;
    out[2] = rz;
    if (item.focusT > 0.001) {
      /* 聚焦：飞到相机正前方 */
      var t = U.easeOut(item.focusT);
      var dist = 8.5;
      out[0] = U.lerp(rx, frame.camPos[0] + frame.fwd[0] * dist, t);
      out[1] = U.lerp(item.y, frame.camPos[1] + frame.fwd[1] * dist, t);
      out[2] = U.lerp(rz, frame.camPos[2] + frame.fwd[2] * dist, t);
    }
    return out;
  };

  PhotoWall.prototype.sizeOf = function (item) {
    return U.lerp(1.12, 1.9, U.easeOut(item.focusT));
  };

  PhotoWall.prototype.draw = function (frame) {
    if (!this.shouldRender()) return;
    var glx = this.glx;
    var gl = glx.gl;
    var prog = this.program.use();
    prog.m4('u_viewProj', frame.viewProj);
    prog.v3('u_camRight', frame.right[0], frame.right[1], frame.right[2]);
    prog.v3('u_camUp', frame.up[0], frame.up[1], frame.up[2]);
    prog.v3v('u_accent', this.accent);
    prog.f('u_time', frame.time);
    var center = [0, 0, 0];
    for (var i = 0; i < this.items.length; i++) {
      var item = this.items[i];
      if (!item.tex || item.opacity <= 0.004) continue;
      this.centerOf(item, frame, center);
      var size = this.sizeOf(item);
      prog.v3('u_center', center[0], center[1], center[2]);
      prog.f('u_size', size);
      prog.f('u_opacity', item.opacity);
      prog.f('u_focus', item.focusT);
      var cropX = Math.min(1, item.h / item.w);
      var cropY = Math.min(1, item.w / item.h);
      prog.v2('u_crop', cropX, cropY);
      prog.tex('u_tex', 0, item.tex);
      glx.bindAttribs(prog, [{ buffer: this.quad, name: 'a_pos', size: 2 }]);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      glx.unbindAttribs(prog);
    }
  };

  /** 屏幕坐标拾取：返回命中的照片 id */
  PhotoWall.prototype.pick = function (clientX, clientY, frame, width, height, padding) {
    if (!this.shouldRender()) return null;
    var best = null;
    var bestDist = Infinity;
    var center = [0, 0, 0];
    var out = {};
    for (var i = 0; i < this.items.length; i++) {
      var item = this.items[i];
      if (!item.tex || item.opacity <= 0.05) continue;
      this.centerOf(item, frame, center);
      U.mat4.project(frame.viewProj, center[0], center[1], center[2], width, height, out);
      if (out.behind) continue;
      /* 屏幕上的半径：世界尺寸 * 像素缩放 / 深度 */
      var radius = this.sizeOf(item) * frame.pixelScale / Math.max(out.w, 0.1);
      var dist = Math.hypot(clientX - out.x, clientY - out.y);
      if (dist <= radius + (padding || 0) && dist < bestDist) {
        bestDist = dist;
        best = item.id;
      }
    }
    return best;
  };

  /** 离屏幕某点最近的照片（用于 G 键抓取） */
  PhotoWall.prototype.nearest = function (clientX, clientY, frame, width, height) {
    if (!this.shouldRender()) return null;
    var best = null;
    var bestDist = Infinity;
    var center = [0, 0, 0];
    var out = {};
    for (var i = 0; i < this.items.length; i++) {
      var item = this.items[i];
      if (!item.tex || item.opacity <= 0.05) continue;
      this.centerOf(item, frame, center);
      U.mat4.project(frame.viewProj, center[0], center[1], center[2], width, height, out);
      if (out.behind) continue;
      var dist = Math.hypot(clientX - out.x, clientY - out.y);
      if (dist < bestDist) {
        bestDist = dist;
        best = item.id;
      }
    }
    return best;
  };

  /* ---------- 图片读取与压缩 ---------- */
  var MAX_EDGE = 512;

  /** 读取用户选择的图片文件并压缩到 512px 以内 */
  XMAS.readPhotoFile = function (file) {
    return new Promise(function (resolve, reject) {
      if (!file || !/^image\//i.test(file.type || '')) {
        reject(new Error('不是图片文件'));
        return;
      }
      var reader = new FileReader();
      reader.onerror = function () { reject(new Error('读取失败')); };
      reader.onload = function () {
        var img = new Image();
        img.onerror = function () { reject(new Error('图片解码失败')); };
        img.onload = function () {
          var w = img.naturalWidth || img.width;
          var h = img.naturalHeight || img.height;
          var scale = Math.min(1, MAX_EDGE / Math.max(w, h));
          var cw = Math.max(1, Math.round(w * scale));
          var ch = Math.max(1, Math.round(h * scale));
          var canvas = document.createElement('canvas');
          canvas.width = cw;
          canvas.height = ch;
          var ctx = canvas.getContext('2d');
          ctx.drawImage(img, 0, 0, cw, ch);
          var dataUrl;
          try {
            dataUrl = canvas.toDataURL('image/jpeg', 0.86);
          } catch (e) {
            reject(new Error('图片处理失败'));
            return;
          }
          resolve({
            id: 'p' + Date.now().toString(36) + Math.floor(Math.random() * 1e6).toString(36),
            dataUrl: dataUrl,
            w: cw,
            h: ch
          });
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  };

  XMAS.PhotoStore = PhotoStore;
  XMAS.PhotoWall = PhotoWall;
})(window);
