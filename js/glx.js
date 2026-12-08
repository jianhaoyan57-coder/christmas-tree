/*
 * 极简 WebGL1 工具层：着色器程序、缓冲区、渲染目标、全屏四边形。
 * 只使用 WebGL1 接口（所有支持 WebGL2 的浏览器同样可用），因此在老版微信 X5 内核上也能跑。
 */
(function (window) {
  'use strict';
  var XMAS = window.XMAS = window.XMAS || {};

  var PRECISION = [
    '#ifdef GL_FRAGMENT_PRECISION_HIGH',
    'precision highp float;',
    '#else',
    'precision mediump float;',
    '#endif'
  ].join('\n');
  XMAS.FS_PRECISION = PRECISION;

  /* ---------- 着色器程序 ---------- */
  function Program(gl, vsSource, fsSource, attribNames) {
    this.gl = gl;
    this.id = linkProgram(gl, vsSource, fsSource, attribNames || []);
    this.attribs = {};
    for (var i = 0; i < (attribNames || []).length; i++) {
      this.attribs[attribNames[i]] = i;
    }
    this._uniforms = {};
  }
  Program.prototype.use = function () {
    this.gl.useProgram(this.id);
    return this;
  };
  Program.prototype.loc = function (name) {
    var cached = this._uniforms[name];
    if (cached === undefined) {
      cached = this._uniforms[name] = this.gl.getUniformLocation(this.id, name);
    }
    return cached;
  };
  Program.prototype.f = function (name, v) { this.gl.uniform1f(this.loc(name), v); };
  Program.prototype.i = function (name, v) { this.gl.uniform1i(this.loc(name), v); };
  Program.prototype.v2 = function (name, x, y) { this.gl.uniform2f(this.loc(name), x, y); };
  Program.prototype.v3 = function (name, x, y, z) { this.gl.uniform3f(this.loc(name), x, y, z); };
  Program.prototype.v3a = function (name, arr) {
    this.gl.uniform3f(this.loc(name), arr[0], arr[1], arr[2]);
  };
  Program.prototype.v3v = function (name, flat) { this.gl.uniform3fv(this.loc(name), flat); };
  Program.prototype.m4 = function (name, m) { this.gl.uniformMatrix4fv(this.loc(name), false, m); };
  Program.prototype.tex = function (name, unit, texture) {
    var gl = this.gl;
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.uniform1i(this.loc(name), unit);
  };
  Program.prototype.dispose = function () {
    if (this.id) this.gl.deleteProgram(this.id);
    this.id = null;
  };

  function compile(gl, type, source) {
    var shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      var log = gl.getShaderInfoLog(shader);
      gl.deleteShader(shader);
      var kind = type === gl.VERTEX_SHADER ? 'vertex' : 'fragment';
      throw new Error('SHADER_COMPILE_' + kind.toUpperCase() + ': ' + log);
    }
    return shader;
  }

  function linkProgram(gl, vsSource, fsSource, attribNames) {
    var vs = compile(gl, gl.VERTEX_SHADER, vsSource);
    var fs = compile(gl, gl.FRAGMENT_SHADER, fsSource);
    var program = gl.createProgram();
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    for (var i = 0; i < attribNames.length; i++) {
      gl.bindAttribLocation(program, i, attribNames[i]);
    }
    gl.linkProgram(program);
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      var log = gl.getProgramInfoLog(program);
      gl.deleteProgram(program);
      throw new Error('PROGRAM_LINK: ' + log);
    }
    return program;
  }

  /* ---------- 顶点缓冲区 ---------- */
  function Buffer(gl, data, usage) {
    this.gl = gl;
    this.id = gl.createBuffer();
    this.usage = usage || gl.STATIC_DRAW;
    this.count = 0;
    this.update(data);
  }
  Buffer.prototype.update = function (data) {
    var gl = this.gl;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.id);
    gl.bufferData(gl.ARRAY_BUFFER, data, this.usage);
    this.count = data.length;
  };
  /** 只更新缓冲区开头的一部分（用于每帧上传粒子池）。WebGL1 只支持三参数形式，故用 subarray 视图 */
  Buffer.prototype.sub = function (data, count) {
    var gl = this.gl;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.id);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, count === undefined ? data : data.subarray(0, count));
  };
  Buffer.prototype.dispose = function () {
    if (this.id) this.gl.deleteBuffer(this.id);
    this.id = null;
  };

  /* ---------- 渲染目标 ---------- */
  function Target(gl, width, height, hdr) {
    this.gl = gl;
    this.w = width;
    this.h = height;
    var filter = (hdr && hdr.linear === false) ? gl.NEAREST : gl.LINEAR;
    this.tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    if (hdr) {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, width, height, 0, gl.RGBA, hdr.type, null);
    } else {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    }
    this.fbo = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.tex, 0);
    this.ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.bindTexture(gl.TEXTURE_2D, null);
  }
  Target.prototype.dispose = function () {
    var gl = this.gl;
    if (this.fbo) gl.deleteFramebuffer(this.fbo);
    if (this.tex) gl.deleteTexture(this.tex);
    this.fbo = null;
    this.tex = null;
  };

  /* ---------- GLX ---------- */
  function GLX(canvas) {
    this.canvas = canvas;
    var options = {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      premultipliedAlpha: false,
      preserveDrawingBuffer: false,
      powerPreference: 'high-performance'
    };
    var gl = canvas.getContext('webgl', options) || canvas.getContext('experimental-webgl', options);
    if (!gl) throw new Error('WEBGL_UNAVAILABLE');
    this.gl = gl;
    this.lost = false;
    this.onLost = null;
    this.onRestore = null;
    this.quad = null;
    this._init();

    var self = this;
    canvas.addEventListener('webglcontextlost', function (event) {
      event.preventDefault();
      self.lost = true;
      if (self.onLost) self.onLost();
    }, false);
    canvas.addEventListener('webglcontextrestored', function () {
      self.lost = false;
      self._init();
      if (self.onRestore) self.onRestore();
    }, false);
  }

  GLX.prototype._init = function () {
    var gl = this.gl;
    this.maxPointSize = (gl.getParameter(gl.ALIASED_POINT_SIZE_RANGE) || [1, 64])[1] || 64;
    this.maxVertexTextures = gl.getParameter(gl.MAX_VERTEX_TEXTURE_IMAGE_UNITS) || 0;
    /* 覆盖整个屏幕的一个大三角形 */
    this.quad = new Buffer(gl, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    this.hdr = this._probeHDR();
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.CULL_FACE);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  };

  /**
   * 探测半浮点渲染目标（用于 HDR 泛光）；不可用时返回 null，渲染管线自动降级为 8 位。
   * 注意：WebGL1 下半浮点纹理必须额外启用 OES_texture_half_float_linear 才能做线性过滤，
   * 否则纹理「不完整」，采样结果恒为黑色 —— 因此这里做一次真实的「写入再采样」验证。
   */
  GLX.prototype._probeHDR = function () {
    var gl = this.gl;
    var half = gl.getExtension('OES_texture_half_float');
    var colorBuffer = gl.getExtension('EXT_color_buffer_half_float');
    if (!half || !colorBuffer) return null;
    var linear = !!gl.getExtension('OES_texture_half_float_linear');
    while (gl.getError() !== gl.NO_ERROR) { /* 清空历史错误 */ }
    var probe = new Target(gl, 4, 4, { type: half.HALF_FLOAT_OES, linear: linear });
    var ok = probe.ok && gl.getError() === gl.NO_ERROR;
    if (ok) ok = this._verifySampling(probe);
    probe.dispose();
    if (!ok) {
      while (gl.getError() !== gl.NO_ERROR) { /* 清理探测过程中的错误 */ }
      return null;
    }
    return { type: half.HALF_FLOAT_OES, linear: linear };
  };

  /** 往目标写入常量再采样回屏幕，确认整条链路可用 */
  GLX.prototype._verifySampling = function (target) {
    var gl = this.gl;
    var vs = 'attribute vec2 a_pos; void main() { gl_Position = vec4(a_pos, 0.0, 1.0); }';
    var fill = null;
    var sample = null;
    var shaders = [];
    try {
      var fillFs = compile(gl, gl.FRAGMENT_SHADER,
        'precision mediump float; uniform float u_value; void main() { gl_FragColor = vec4(u_value); }');
      var sampleFs = compile(gl, gl.FRAGMENT_SHADER,
        'precision mediump float; uniform sampler2D u_tex; void main() { gl_FragColor = texture2D(u_tex, vec2(0.5)); }');
      var quadVs = compile(gl, gl.VERTEX_SHADER, vs);
      shaders.push(fillFs, sampleFs, quadVs);
      fill = gl.createProgram();
      gl.attachShader(fill, quadVs);
      gl.attachShader(fill, fillFs);
      gl.bindAttribLocation(fill, 0, 'a_pos');
      gl.linkProgram(fill);
      sample = gl.createProgram();
      gl.attachShader(sample, quadVs);
      gl.attachShader(sample, sampleFs);
      gl.bindAttribLocation(sample, 0, 'a_pos');
      gl.linkProgram(sample);
      if (!gl.getProgramParameter(fill, gl.LINK_STATUS) || !gl.getProgramParameter(sample, gl.LINK_STATUS)) {
        return false;
      }
      gl.disable(gl.BLEND);
      gl.bindFramebuffer(gl.FRAMEBUFFER, target.fbo);
      gl.viewport(0, 0, target.w, target.h);
      gl.useProgram(fill);
      gl.uniform1f(gl.getUniformLocation(fill, 'u_value'), 0.75);
      this.drawQuad({ attribs: { a_pos: 0 } });
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, 4, 4);
      gl.useProgram(sample);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, target.tex);
      gl.uniform1i(gl.getUniformLocation(sample, 'u_tex'), 0);
      this.drawQuad({ attribs: { a_pos: 0 } });
      var px = new Uint8Array(4);
      gl.readPixels(1, 1, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
      var ok = px[0] > 150 && gl.getError() === gl.NO_ERROR;
      gl.bindTexture(gl.TEXTURE_2D, null);
      return ok;
    } catch (e) {
      return false;
    } finally {
      for (var i = 0; i < shaders.length; i++) gl.deleteShader(shaders[i]);
      if (fill) gl.deleteProgram(fill);
      if (sample) gl.deleteProgram(sample);
    }
  };

  GLX.prototype.program = function (vsSource, fsSource, attribNames) {
    return new Program(this.gl, vsSource, fsSource, attribNames);
  };
  GLX.prototype.buffer = function (data, dynamic) {
    return new Buffer(this.gl, data, dynamic ? this.gl.DYNAMIC_DRAW : this.gl.STATIC_DRAW);
  };
  GLX.prototype.target = function (width, height, useHdr) {
    return new Target(this.gl, Math.max(1, width | 0), Math.max(1, height | 0), useHdr ? this.hdr : null);
  };

  /** 绑定渲染目标；target 为 null 时绑定画布并设置视口 */
  GLX.prototype.bind = function (target) {
    var gl = this.gl;
    if (target) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, target.fbo);
      gl.viewport(0, 0, target.w, target.h);
    } else {
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
    }
  };

  /** 绑定一组顶点属性：[{ buffer, name, size }] */
  GLX.prototype.bindAttribs = function (program, list) {
    var gl = this.gl;
    for (var i = 0; i < list.length; i++) {
      var item = list[i];
      var location = program.attribs[item.name];
      if (location === undefined || location < 0) continue;
      gl.bindBuffer(gl.ARRAY_BUFFER, item.buffer.id);
      gl.enableVertexAttribArray(location);
      gl.vertexAttribPointer(location, item.size, gl.FLOAT, false, item.stride || 0, item.offset || 0);
    }
  };
  GLX.prototype.unbindAttribs = function (program) {
    var gl = this.gl;
    for (var name in program.attribs) {
      if (Object.prototype.hasOwnProperty.call(program.attribs, name)) {
        gl.disableVertexAttribArray(program.attribs[name]);
      }
    }
  };

  /** 绘制覆盖全屏的大三角形（配合 a_pos 使用） */
  GLX.prototype.drawQuad = function (program) {
    var gl = this.gl;
    var location = program.attribs.a_pos;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quad.id);
    gl.enableVertexAttribArray(location);
    gl.vertexAttribPointer(location, 2, gl.FLOAT, false, 0, 0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.disableVertexAttribArray(location);
  };

  GLX.prototype.blend = function (mode) {
    var gl = this.gl;
    if (mode === 'add') {
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE);
    } else if (mode === 'alpha') {
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    } else if (mode === 'premul') {
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    } else {
      gl.disable(gl.BLEND);
    }
  };

  /** 由图片/画布创建纹理（NPOT 纹理使用 CLAMP + LINEAR，WebGL1 下也可用） */
  GLX.prototype.textureFromImage = function (image) {
    var gl = this.gl;
    var tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    /* 图片首行默认对应纹理 v=0（上下颠倒），这里翻转回来让 v=0 落在图片底部 */
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.bindTexture(gl.TEXTURE_2D, null);
    return tex;
  };

  GLX.prototype.deleteTexture = function (tex) {
    if (tex) this.gl.deleteTexture(tex);
  };

  XMAS.GLX = GLX;
})(window);
