/*
 * 后期管线：HDR 场景 -> 高亮提取 -> 1/4 与 1/8 两级高斯模糊泛光 -> 色调映射 + 夜空合成。
 * 泛光全部在 1/4 与 1/8 分辨率上完成，移动端开销极小。
 */
(function (window) {
  'use strict';
  var XMAS = window.XMAS = window.XMAS || {};

  var QUAD_VS = [
    'precision highp float;',
    'attribute vec2 a_pos;',
    'varying vec2 v_uv;',
    '',
    'void main() {',
    '  v_uv = a_pos * 0.5 + 0.5;',
    '  gl_Position = vec4(a_pos, 0.0, 1.0);',
    '}'
  ].join('\n');

  var EXTRACT_FS = [
    XMAS.FS_PRECISION,
    'uniform sampler2D u_tex;',
    'uniform vec2 u_texel;',
    'uniform float u_threshold;',
    'varying vec2 v_uv;',
    '',
    'void main() {',
    '  vec3 c = texture2D(u_tex, v_uv + u_texel * vec2(-1.0, -1.0)).rgb',
    '         + texture2D(u_tex, v_uv + u_texel * vec2(1.0, -1.0)).rgb',
    '         + texture2D(u_tex, v_uv + u_texel * vec2(-1.0, 1.0)).rgb',
    '         + texture2D(u_tex, v_uv + u_texel * vec2(1.0, 1.0)).rgb;',
    '  c *= 0.25;',
    '  gl_FragColor = vec4(max(c - vec3(u_threshold), vec3(0.0)), 1.0);',
    '}'
  ].join('\n');

  var BLUR_FS = [
    XMAS.FS_PRECISION,
    'uniform sampler2D u_tex;',
    'uniform vec2 u_step;',
    'varying vec2 v_uv;',
    '',
    'void main() {',
    '  vec3 c = texture2D(u_tex, v_uv).rgb * 0.2270270;',
    '  c += texture2D(u_tex, v_uv + u_step * 1.3846154).rgb * 0.3162162;',
    '  c += texture2D(u_tex, v_uv - u_step * 1.3846154).rgb * 0.3162162;',
    '  c += texture2D(u_tex, v_uv + u_step * 3.2307692).rgb * 0.0702703;',
    '  c += texture2D(u_tex, v_uv - u_step * 3.2307692).rgb * 0.0702703;',
    '  gl_FragColor = vec4(c, 1.0);',
    '}'
  ].join('\n');

  var DOWN_FS = [
    XMAS.FS_PRECISION,
    'uniform sampler2D u_tex;',
    'varying vec2 v_uv;',
    '',
    'void main() {',
    '  gl_FragColor = vec4(texture2D(u_tex, v_uv).rgb, 1.0);',
    '}'
  ].join('\n');

  var COMPOSITE_FS = [
    XMAS.FS_PRECISION,
    'uniform sampler2D u_scene;',
    'uniform sampler2D u_bloomTight;',
    'uniform sampler2D u_bloomWide;',
    'uniform float u_bloomStrength;',
    'uniform float u_bloomWideStrength;',
    'uniform float u_exposure;',
    'uniform float u_aspect;',
    'uniform vec3 u_skyBase;',
    'uniform vec3 u_skyGlow;',
    'uniform vec3 u_floorHaze;',
    'uniform float u_time;',
    'uniform float u_dither;',
    'uniform float u_hdrInv;',
    'varying vec2 v_uv;',
    '',
    'void main() {',
    '  vec3 hdr = texture2D(u_scene, v_uv).rgb',
    '           + texture2D(u_bloomTight, v_uv).rgb * u_bloomStrength',
    '           + texture2D(u_bloomWide, v_uv).rgb * u_bloomWideStrength;',
    '  hdr *= u_hdrInv;',
    '  vec3 color = vec3(1.0) - exp(-max(hdr, vec3(0.0)) * u_exposure);',
    '  color = pow(color, vec3(1.04));',
    '',
    '  vec2 uv = (v_uv - 0.5) * vec2(u_aspect, 1.0);',
    '  vec3 sky = u_skyBase + u_skyGlow * exp(-dot(uv, uv) * 1.3);',
    '  vec2 floorCloud = uv - vec2(0.0, -0.34);',
    '  float haze = exp(-((floorCloud.x * floorCloud.x) / 0.21 + (floorCloud.y * floorCloud.y) / 0.045));',
    '  sky += u_floorHaze * haze;',
    '',
    '  float vig = 1.0 - 0.24 * smoothstep(0.28, 1.32, length(uv));',
    '  vec3 finalCol = (color + sky) * vig;',
    '  float ign = fract(52.9829189 * fract(dot(gl_FragCoord.xy + fract(u_time * 13.7) * 64.0, vec2(0.06711056, 0.00583715))));',
    '  finalCol += (ign - 0.5) * (1.35 / 255.0) * u_dither;',
    '  gl_FragColor = vec4(max(finalCol, vec3(0.0)), 1.0);',
    '}'
  ].join('\n');

  function PostFX(glx) {
    this.glx = glx;
    this.main = null;
    this.bloomA = null;
    this.bloomB = null;
    this.wideA = null;
    this.wideB = null;
    this.width = 0;
    this.height = 0;
    this.hdrScale = 1;
    this.hdrInv = 1;
    this.threshold = 0.56;
    this.bloomStrength = 0.42;
    this.bloomWideStrength = 0.34;
    this.exposure = 0.92;
    this.dither = 1;
    this.skyBase = new Float32Array(3);
    this.skyGlow = new Float32Array(3);
    this.floorHaze = new Float32Array(3);
    this.initGL();
  }

  PostFX.prototype.initGL = function () {
    var glx = this.glx;
    this.extract = glx.program(QUAD_VS, EXTRACT_FS, ['a_pos']);
    this.blur = glx.program(QUAD_VS, BLUR_FS, ['a_pos']);
    this.down = glx.program(QUAD_VS, DOWN_FS, ['a_pos']);
    this.composite = glx.program(QUAD_VS, COMPOSITE_FS, ['a_pos']);
    /* 没有半浮点目标时，把场景亮度整体压到 0~0.5 再存进 8 位目标，合成时乘回去 */
    if (glx.hdr) {
      this.hdrScale = 1;
      this.hdrInv = 1;
    } else {
      this.hdrScale = 0.5;
      this.hdrInv = 2;
    }
    var w = this.width;
    var h = this.height;
    this.width = 0;
    this.height = 0;
    if (w && h) this.resize(w, h);
  };

  PostFX.prototype.resize = function (width, height) {
    if (width === this.width && height === this.height) return;
    this.width = width;
    this.height = height;
    this.disposeTargets();
    var hdr = !!this.glx.hdr;
    this.main = this.glx.target(width, height, hdr);
    this.bloomA = this.glx.target(width >> 2, height >> 2, hdr);
    this.bloomB = this.glx.target(width >> 2, height >> 2, hdr);
    this.wideA = this.glx.target(width >> 3, height >> 3, hdr);
    this.wideB = this.glx.target(width >> 3, height >> 3, hdr);
  };

  PostFX.prototype.disposeTargets = function () {
    var list = [this.main, this.bloomA, this.bloomB, this.wideA, this.wideB];
    for (var i = 0; i < list.length; i++) {
      if (list[i]) list[i].dispose();
    }
    this.main = this.bloomA = this.bloomB = this.wideA = this.wideB = null;
  };

  /**
   * 渲染一帧。drawScene 在绑定好 HDR 目标后被调用，
   * drawOverlay 在合成到屏幕后被调用（用于照片等不需要泛光的图层）。
   */
  PostFX.prototype.render = function (drawScene, drawOverlay, time, aspect) {
    var glx = this.glx;
    var gl = glx.gl;

    glx.blend('none');
    glx.bind(this.main);
    gl.clearColor(0, 0, 0, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    glx.blend('add');
    drawScene();

    glx.blend('none');
    /* 高亮提取 + 4 倍降采样 */
    var prog = this.extract.use();
    prog.tex('u_tex', 0, this.main.tex);
    prog.v2('u_texel', 1 / this.main.w, 1 / this.main.h);
    prog.f('u_threshold', this.threshold * this.hdrScale);
    glx.bind(this.bloomA);
    glx.drawQuad(prog);

    /* 1/4 分辨率：水平 + 垂直高斯模糊 */
    prog = this.blur.use();
    prog.tex('u_tex', 0, this.bloomA.tex);
    prog.v2('u_step', 1 / this.bloomA.w, 0);
    glx.bind(this.bloomB);
    glx.drawQuad(prog);
    prog.tex('u_tex', 0, this.bloomB.tex);
    prog.v2('u_step', 0, 1 / this.bloomB.h);
    glx.bind(this.bloomA);
    glx.drawQuad(prog);

    /* 1/8 分辨率：更宽的光晕 */
    prog = this.down.use();
    prog.tex('u_tex', 0, this.bloomA.tex);
    glx.bind(this.wideA);
    glx.drawQuad(prog);

    prog = this.blur.use();
    prog.tex('u_tex', 0, this.wideA.tex);
    prog.v2('u_step', 1 / this.wideA.w, 0);
    glx.bind(this.wideB);
    glx.drawQuad(prog);
    prog.tex('u_tex', 0, this.wideB.tex);
    prog.v2('u_step', 0, 1 / this.wideB.h);
    glx.bind(this.wideA);
    glx.drawQuad(prog);

    /* 合成到屏幕 */
    prog = this.composite.use();
    prog.tex('u_scene', 0, this.main.tex);
    prog.tex('u_bloomTight', 1, this.bloomA.tex);
    prog.tex('u_bloomWide', 2, this.wideA.tex);
    prog.f('u_bloomStrength', this.bloomStrength);
    prog.f('u_bloomWideStrength', this.bloomWideStrength);
    prog.f('u_exposure', this.exposure);
    prog.f('u_aspect', aspect);
    prog.v3v('u_skyBase', this.skyBase);
    prog.v3v('u_skyGlow', this.skyGlow);
    prog.v3v('u_floorHaze', this.floorHaze);
    prog.f('u_time', time);
    prog.f('u_dither', this.dither);
    prog.f('u_hdrInv', this.hdrInv);
    glx.bind(null);
    glx.drawQuad(prog);

    if (drawOverlay) {
      glx.blend('alpha');
      drawOverlay();
      glx.blend('none');
    }
  };

  PostFX.prototype.dispose = function () {
    this.disposeTargets();
    this.extract.dispose();
    this.blur.dispose();
    this.down.dispose();
    this.composite.dispose();
  };

  XMAS.PostFX = PostFX;
})(window);
