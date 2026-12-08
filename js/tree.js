/*
 * 星河粒子圣诞树：粒子分布生成 + 着色器 + 绘制。
 *
 * 结构：
 *   - 地面：同心波纹环 + 星云盘面 + 旋臂 + 十字星芒
 *   - 树体：螺旋丝带、亮边细丝、垂落流苏、内部体积、珠光装饰球、十字星芒
 *   - 环境：远景星辰、飘雪、前景柔焦光斑、六瓣冰晶大雪花、树顶五角星
 *   - 两种形态：圣诞树 <-> 星云散开（由顶点着色器插值）
 *   - 开场：自底向上的螺旋生长；倒计时：树体粒子重组为 3 / 2 / 1
 *
 * 所有粒子一次 drawArrays 绘制，加色混合，不做深度测试。
 */
(function (window) {
  'use strict';
  var XMAS = window.XMAS = window.XMAS || {};
  var U = XMAS.util;
  var TAU = U.TAU;

  /* ---------- 树体几何 ---------- */
  var HEIGHT = 9.5;      // 树顶高度
  var BOTTOM = 0.88;     // 丝带起点高度
  var TURNS = 4.85;      // 螺旋圈数
  var BASE_R = 3.72;     // 底部半径
  var STAR_Y = 9.93;     // 树顶五角星高度
  var STAR_SCATTER_Y = 5.1;

  /** 螺旋线上的点：t ∈ [0,1] -> [半径, 角度, 高度] */
  function helix(t, shift) {
    var rem = Math.max(0, 1 - t);
    return [
      BASE_R * Math.pow(rem, 0.9),
      TAU * TURNS * t + 0.35 + (shift || 0),
      BOTTOM + (HEIGHT - BOTTOM) * t
    ];
  }

  /** 丝带在 t 处的半宽 */
  function ribbonWidth(t) {
    var rem = Math.max(0, 1 - t);
    var wave = 0.32 + 0.095 * Math.pow(Math.sin(t * TAU * 2.4 + 0.6), 2);
    return Math.min(wave * Math.sqrt(rem), (0.72 * (HEIGHT - BOTTOM) / 0.9) * rem);
  }

  /* 弧长查找表：让粒子沿螺旋线均匀分布，而不是按参数 t 均匀 */
  var GRID = 1600;
  var ARC = (function () {
    var lut = new Float64Array(GRID + 1);
    var p = helix(0, 0);
    var last = [p[0] * Math.cos(p[1]), p[2], p[0] * Math.sin(p[1])];
    var acc = 0;
    for (var i = 1; i <= GRID; i++) {
      var q = helix(i / GRID, 0);
      var cur = [q[0] * Math.cos(q[1]), q[2], q[0] * Math.sin(q[1])];
      acc += Math.sqrt(
        Math.pow(cur[0] - last[0], 2) + Math.pow(cur[1] - last[1], 2) + Math.pow(cur[2] - last[2], 2)
      );
      lut[i] = acc;
      last = cur;
    }
    return lut;
  })();

  function sampleArc(rng, begin, end) {
    var b = begin || 0;
    var e = end === undefined ? 1 : end;
    var lo = Math.max(0, Math.floor(b * GRID));
    var hi = Math.min(GRID, Math.ceil(e * GRID));
    var v = rng.between(ARC[lo], ARC[hi]);
    while (lo + 1 < hi) {
      var mid = (lo + hi) >> 1;
      if (ARC[mid] < v) lo = mid; else hi = mid;
    }
    var span = Math.max(1e-9, ARC[hi] - ARC[lo]);
    return U.clamp((lo + (v - ARC[lo]) / span) / GRID, b, e);
  }

  /* ---------- 倒计时数字笔画（自制贝塞尔路径，按弧长重采样） ---------- */
  var DIGIT_SAMPLES = 512;
  var DIGITS = [
    [ // 3
      ['C', -0.30, 0.50, -0.12, 0.74, 0.32, 0.68, 0.30, 0.34],
      ['C', 0.30, 0.34, 0.28, 0.12, 0.08, 0.03, -0.10, 0.02],
      ['C', -0.10, 0.02, 0.12, 0.01, 0.36, -0.10, 0.33, -0.36],
      ['C', 0.33, -0.36, 0.30, -0.72, -0.14, -0.76, -0.33, -0.48]
    ],
    [ // 2
      ['C', -0.31, 0.36, -0.28, 0.72, 0.34, 0.74, 0.32, 0.32],
      ['C', 0.32, 0.32, 0.30, 0.06, -0.06, -0.26, -0.33, -0.66],
      ['L', -0.33, -0.66, 0.36, -0.66]
    ],
    [ // 1
      ['L', -0.16, 0.40, 0.06, 0.68],
      ['L', 0.06, 0.68, 0.06, -0.66],
      ['L', -0.20, -0.66, 0.30, -0.66]
    ]
  ];

  function buildDigitTexture() {
    var data = new Uint8Array(DIGIT_SAMPLES * DIGITS.length * 4);
    for (var d = 0; d < DIGITS.length; d++) {
      var dense = [];
      var segs = DIGITS[d];
      for (var s = 0; s < segs.length; s++) {
        var g = segs[s];
        var steps = 96;
        for (var k = 0; k <= steps; k++) {
          var t = k / steps;
          if (g[0] === 'L') {
            dense.push([g[1] + (g[3] - g[1]) * t, g[2] + (g[4] - g[2]) * t]);
          } else {
            var mt = 1 - t;
            dense.push([
              mt * mt * mt * g[1] + 3 * mt * mt * t * g[3] + 3 * mt * t * t * g[5] + t * t * t * g[7],
              mt * mt * mt * g[2] + 3 * mt * mt * t * g[4] + 3 * mt * t * t * g[6] + t * t * t * g[8]
            ]);
          }
        }
      }
      /* 累计弧长 -> 等距重采样 */
      var acc = [0];
      for (var i = 1; i < dense.length; i++) {
        acc.push(acc[i - 1] + Math.hypot(dense[i][0] - dense[i - 1][0], dense[i][1] - dense[i - 1][1]));
      }
      var total = acc[acc.length - 1];
      var cursor = 0;
      for (var j = 0; j < DIGIT_SAMPLES; j++) {
        var target = total * j / (DIGIT_SAMPLES - 1);
        while (cursor < acc.length - 2 && acc[cursor + 1] < target) cursor++;
        var span = Math.max(1e-9, acc[cursor + 1] - acc[cursor]);
        var f = (target - acc[cursor]) / span;
        var px = dense[cursor][0] + (dense[cursor + 1][0] - dense[cursor][0]) * f;
        var py = dense[cursor][1] + (dense[cursor + 1][1] - dense[cursor][1]) * f;
        var nx = U.clamp((px + 0.6) / 1.2, 0, 1);
        var ny = U.clamp((py + 0.8) / 1.6, 0, 1);
        var xi = Math.round(nx * 65535);
        var yi = Math.round(ny * 65535);
        var o = (d * DIGIT_SAMPLES + j) * 4;
        data[o] = xi >> 8;
        data[o + 1] = xi & 255;
        data[o + 2] = yi >> 8;
        data[o + 3] = yi & 255;
      }
    }
    return data;
  }

  /* ---------- 各类粒子的形状参数（生成时写入顶点属性，着色器里不再分支） ---------- */
  var KIND = {
    0: { expK: 15, haloK: 0.018, gain: 0.46, cross: 0, crossGain: 0, core: 0, maxSize: 12, sizeMul: 1.36 },
    1: { expK: 13, haloK: 0.035, gain: 0.42, cross: 0, crossGain: 0, core: 0, maxSize: 12, sizeMul: 1.12 },
    2: { expK: 18, haloK: 0.035, gain: 0.48, cross: 0, crossGain: 0, core: 0, maxSize: 12, sizeMul: 1.0 },
    3: { expK: 13, haloK: 0.018, gain: 0.48, cross: 0, crossGain: 0, core: 0, maxSize: 12, sizeMul: 1.0 },
    4: { expK: 12, haloK: 0.018, gain: 1.05, cross: 0, crossGain: 0, core: 0, maxSize: 9, sizeMul: 1.0 },
    5: { expK: 10, haloK: 0.018, gain: 0.58, cross: 0, crossGain: 0, core: 0, maxSize: 16, sizeMul: 1.25 },
    6: { expK: 7, haloK: 0.025, gain: 0.75, cross: 0, crossGain: 0, core: 0, maxSize: 96, sizeMul: 1.0 },
    7: { expK: 25, haloK: 0.075, gain: 0.88, cross: 24, crossGain: 0.075, core: 0, maxSize: 9, sizeMul: 1.0 },
    8: { expK: 13, haloK: 0.045, gain: 0.38, cross: 0, crossGain: 0, core: 0, maxSize: 12, sizeMul: 1.0 },
    10: { expK: 35, haloK: 0.2, gain: 1.12, cross: 30, crossGain: 0.2, core: 0, maxSize: 24, sizeMul: 1.0 },
    11: { expK: 9, haloK: 0.07, gain: 0.8, cross: 0, crossGain: 0, core: 1, maxSize: 24, sizeMul: 1.0 },
    12: { expK: 3, haloK: 0.18, gain: 0.45, cross: 0, crossGain: 0, core: 0, maxSize: 52, sizeMul: 1.0 },
    13: { expK: 13, haloK: 0.018, gain: 0.72, cross: 0, crossGain: 0, core: 0, maxSize: 10, sizeMul: 1.15 },
    14: { expK: 13, haloK: 0.018, gain: 0.76, cross: 0, crossGain: 0, core: 0, maxSize: 12, sizeMul: 1.0 }
  };

  /* 各类粒子的基准数量（scale = 1 时合计约 13 万；默认档位约 8.7 万） */
  var BASE_COUNTS = {
    rings: 30000,
    disc: 21000,
    arms: 10500,
    floorGlints: 2100,
    core: 450,
    ribbon: 22000,
    edges: 8200,
    tassels: 9000,
    crown: 1050,
    volume: 11000,
    ornaments: 360,
    treeGlints: 90,
    floorGlints2: 75,
    stars: 6700,
    snow: 1650,
    bokeh: 36,
    dust: 4500,
    dust2: 2250
  };

  /** 星云散开态的位置：扁球状星云，保留原方位角并叠加对数螺旋扭转 */
  function galaxyPos(x, y, z, kind, rng) {
    if (kind === 4 || kind === 5 || kind === 12) return [x, y, z];
    var floorLike = (kind === 0 || kind === 13 || kind === 14);
    var radius = floorLike ? rng.between(6.0, 19.0) : rng.between(3.0, 14.0);
    var baseAngle = Math.atan2(z, x);
    var twist = 0.55 * Math.log(1 + radius);
    var angle = baseAngle + twist + rng.normal(0, 0.5);
    var elev = rng.between(-0.62, 0.74);
    var cy = 4.6 + Math.sin(elev) * radius * 0.66 + rng.normal(0, 0.42);
    var horiz = Math.cos(elev) * radius;
    return [horiz * Math.cos(angle), cy, horiz * Math.sin(angle)];
  }

  /* ---------- 着色器 ---------- */
  var PARTICLE_VS = [
    'precision highp float;',
    'attribute vec3 a_pos;',
    'attribute vec3 a_scatter;',
    'attribute vec4 a_spec;',   // 主色索引, 亮度增益, 辅助色混合, 尺寸
    'attribute vec4 a_anim;',   // 相位, 类型, 速度, 随机种子
    'attribute vec4 a_shape;',  // 衰减系数, 光晕系数, 亮度, 十字锐度
    'attribute vec4 a_shape2;', // 十字亮度, 白色内核, 最大点径, 保留
    'uniform mat4 u_view;',
    'uniform mat4 u_proj;',
    'uniform vec3 u_camRight;',
    'uniform vec3 u_camUp;',
    'uniform vec3 u_camFwd;',
    'uniform vec3 u_digitCenter;',
    'uniform float u_time;',
    'uniform float u_pixelScale;',
    'uniform float u_sizeBoost;',
    'uniform float u_scatter;',
    'uniform float u_scatterTwist;',
    'uniform float u_intro;',
    'uniform float u_countdown;',
    'uniform float u_countdownRestore;',
    'uniform float u_treeVisible;',
    'uniform vec3 u_palette[5];',
    'uniform vec3 u_skyAtmo;',
    'uniform vec3 u_pulseOrigin;',
    'uniform float u_pulseAge;',
    'uniform float u_pulseStrength;',
    'uniform sampler2D u_digits;',
    'varying vec3 v_color;',
    'varying vec4 v_shape;',
    'varying vec4 v_shape2;',
    'varying vec2 v_extra;', // 波纹增益, 闪烁
    '',
    'const float PI = 3.14159265;',
    '',
    'vec2 rot2(vec2 v, float a) {',
    '  float c = cos(a);',
    '  float s = sin(a);',
    '  return vec2(c * v.x - s * v.y, s * v.x + c * v.y);',
    '}',
    '',
    'vec3 roleColor(float role, float blend, float y) {',
    '  vec3 base = u_palette[0];',
    '  if (role > 0.5 && role < 1.5) base = u_palette[1];',
    '  else if (role > 1.5 && role < 2.5) base = u_palette[2];',
    '  else if (role > 2.5 && role < 3.5) base = u_palette[3];',
    '  else if (role > 3.5) base = u_palette[4];',
    '  base = mix(base, u_palette[0], blend * 0.45);',
    '  float crown = smoothstep(7.4, 9.4, y);',
    '  return mix(base, u_palette[0] * 1.18 + vec3(0.25, 0.16, 0.04), crown * 0.36);',
    '}',
    '',
    'vec2 sampleDigit(float id, float digit) {',
    '  vec4 c = texture2D(u_digits, vec2((id + 0.5) / 512.0, (digit + 0.5) / 3.0));',
    '  float x = (c.r * 65280.0 + c.g * 255.0) / 65535.0;',
    '  float y = (c.b * 65280.0 + c.a * 255.0) / 65535.0;',
    '  return vec2(x * 1.2 - 0.6, y * 1.6 - 0.8);',
    '}',
    '',
    'void main() {',
    '  float kind = floor(a_anim.y + 0.5);',
    '  float phase = a_anim.x;',
    '  float speed = a_anim.z;',
    '  float seed = a_anim.w;',
    '  bool treeBody = (kind == 1.0 || kind == 2.0 || kind == 3.0 || kind == 8.0 || kind == 11.0',
    '    || (kind == 10.0 && a_pos.y >= 0.4));',
    '  if (u_treeVisible < 0.5 && (treeBody || kind == 6.0)) {',
    '    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);',
    '    gl_PointSize = 0.0;',
    '    return;',
    '  }',
    '',
    '  /* 1. 圣诞树形态下的动态 */',
    '  vec3 p = a_pos;',
    '  if (kind == 5.0 || kind == 12.0) {',
    '    p.y = mod(a_pos.y - u_time * speed + 38.0, 29.0) - 4.0;',
    '    p.x += sin(u_time * 0.39 + phase) * 0.85;',
    '    p.z += cos(u_time * 0.28 + phase * 0.81) * 0.48;',
    '  } else if (treeBody || kind == 7.0 || kind == 10.0) {',
    '    float spin = u_time * ((p.y < 0.4) ? 0.014 : 0.065);',
    '    p.xz = rot2(p.xz, spin);',
    '    float taper = clamp((9.5 - p.y) / 2.5, 0.0, 1.0);',
    '    p.xz += 0.012 * taper * vec2(sin(u_time * 1.2 + phase), cos(u_time * 1.1 + phase));',
    '  } else if (kind == 0.0 || kind == 13.0 || kind == 14.0) {',
    '    p.xz = rot2(p.xz, u_time * 0.014);',
    '    if (kind == 14.0) {',
    '      p.y += 0.13 * sin(u_time * speed + phase);',
    '      p.xz += 0.18 * vec2(sin(u_time * 0.19 + phase), cos(u_time * 0.17 + phase));',
    '    }',
    '  }',
    '',
    '  /* 2. 开场：自底向上的螺旋生长 */',
    '  float introFade = 1.0;',
    '  float introLead = 0.0;',
    '  float introScale = 1.0;',
    '  if (u_intro < 0.999) {',
    '    if (kind == 4.0 || kind == 5.0 || kind == 12.0) {',
    '      introFade = smoothstep(0.0, 0.22, u_intro);',
    '    } else if (kind == 0.0 || kind == 6.0 || kind == 7.0 || kind == 13.0 || kind == 14.0) {',
    '      float floorP = smoothstep(0.0, 0.38, u_intro);',
    '      if (floorP <= 0.001) {',
    '        gl_Position = vec4(2.0, 2.0, 2.0, 1.0);',
    '        gl_PointSize = 0.0;',
    '        return;',
    '      }',
    '      p.xz = rot2(p.xz * mix(0.06, 1.0, floorP), (1.0 - floorP) * 2.1);',
    '      introFade = floorP;',
    '      introScale = mix(0.45, 1.0, floorP);',
    '    } else {',
    '      float h = clamp((a_pos.y - 0.5) / 9.2, 0.0, 1.0);',
    '      float front = smoothstep(0.14, 0.78, u_intro);',
    '      float appear = smoothstep(h - 0.07, h + 0.06, front * 1.07);',
    '      if (appear <= 0.001) {',
    '        gl_Position = vec4(2.0, 2.0, 2.0, 1.0);',
    '        gl_PointSize = 0.0;',
    '        return;',
    '      }',
    '      p.xz = rot2(p.xz * mix(1.42, 1.0, appear), (1.0 - appear) * 1.9);',
    '      p.y -= (1.0 - appear) * 0.35;',
    '      introFade = appear;',
    '      introScale = mix(0.35, 1.0, appear);',
    '      introLead = sin(appear * PI) * 1.35 * (1.0 - smoothstep(0.76, 0.92, u_intro));',
    '    }',
    '  }',
    '',
    '  /* 3. 倒计时：树体粒子重组为数字 */',
    '  float digitAmount = 0.0;',
    '  float sparkle = 0.0;',
    '  if (u_countdown >= 0.0 && treeBody) {',
    '    float ph = min(u_countdown, 2.999);',
    '    float digit = floor(ph);',
    '    float s = fract(phase * 19.431 + speed * 0.391);',
    '    float sampleId = floor(s * 511.0);',
    '    sparkle = fract(phase * 37.127 + speed * 5.391);',
    '    float delay = 0.12 * sparkle;',
    '    float fly = smoothstep(delay, delay + 0.56, fract(ph));',
    '    vec2 stroke = sampleDigit(sampleId, digit);',
    '    if (digit > 0.5) stroke = mix(sampleDigit(sampleId, digit - 1.0), stroke, fly);',
    '    float aspect = u_proj[1][1] / u_proj[0][0];',
    '    float scale = mix(5.55, 6.9, smoothstep(0.5, 1.3, aspect));',
    '    float spreadRadius = 0.072 * sqrt(fract(phase * 77.75 + speed * 56.33));',
    '    vec2 spread = vec2(cos(phase * 12.4), sin(phase * 12.4)) * spreadRadius;',
    '    vec3 target = vec3((stroke + spread) * scale, (s - 0.5) * 0.7);',
    '    target += vec3(cos(phase), sin(phase * 2.7), sin(phase * 1.8)) * sin(fly * PI) * 0.48;',
    '    vec3 digitPos = u_digitCenter + u_camRight * target.x + u_camUp * target.y + u_camFwd * target.z;',
    '    digitAmount = (digit < 0.5 ? fly : 1.0) * (1.0 - u_countdownRestore);',
    '    p = mix(p, digitPos, digitAmount);',
    '  }',
    '',
    '  /* 4. 圣诞树 <-> 星云 变形 */',
    '  float morph = 0.0;',
    '  vec3 q = p;',
    '  bool ambient = (kind == 4.0 || kind == 5.0 || kind == 12.0);',
    '  if (u_scatter > 0.001) {',
    '    morph = smoothstep(0.0, 1.0, u_scatter);',
    '    if (!ambient) {',
    '      float keepHash = fract(phase * 13.719 + kind * 0.173 + seed * 0.31);',
    '      if (keepHash > 0.78) {',
    '        float keepFade = 1.0 - smoothstep(0.08, 0.55, morph);',
    '        if (keepFade <= 0.001) {',
    '          gl_Position = vec4(2.0, 2.0, 2.0, 1.0);',
    '          gl_PointSize = 0.0;',
    '          return;',
    '        }',
    '        introFade *= keepFade;',
    '        introScale *= mix(0.3, 1.0, keepFade);',
    '      }',
    '    }',
    '    vec3 ps = a_scatter;',
    '    if (!ambient) {',
    '      ps.xz = rot2(ps.xz, u_time * 0.025 + speed * 0.02);',
    '      ps.y += 0.18 * sin(u_time * 0.7 + phase);',
    '    } else if (kind == 5.0 || kind == 12.0) {',
    '      ps.y = p.y;',
    '      ps.xz = p.xz;',
    '    }',
    '    q = mix(p, ps, morph);',
    '    if (!ambient) {',
    '      float swirl = sin(morph * PI) * u_scatterTwist;',
    '      float radial = clamp(length(q.xz) * 0.16, 0.15, 1.45);',
    '      q.xz = rot2(q.xz, swirl * radial);',
    '    }',
    '  }',
    '',
    '  /* 5. 点击触发的 3D 脉冲波纹 */',
    '  float ripple = introLead;',
    '  if (u_pulseStrength > 0.001 && !ambient) {',
    '    vec3 diff = q - u_pulseOrigin;',
    '    float dist = length(diff);',
    '    float waveRadius = u_pulseAge * 13.0;',
    '    float band = exp(-pow((dist - waveRadius) * 0.72, 2.0));',
    '    float env = exp(-u_pulseAge * 1.45) * u_pulseStrength;',
    '    float wave = band * env;',
    '    vec3 dir = dist > 0.001 ? diff / dist : vec3(0.0, 1.0, 0.0);',
    '    q += dir * wave * 0.36;',
    '    ripple += wave * 1.55;',
    '  }',
    '',
    '  /* 6. 丝带上的流光彗尾 */',
    '  if ((kind == 1.0 || kind == 2.0) && u_intro > 0.85 && morph < 0.85) {',
    '    float hNorm = clamp((p.y - 0.55) / 9.2, 0.0, 1.0);',
    '    float c1 = fract(u_time * 0.155);',
    '    float c2 = fract(u_time * 0.155 + 0.5);',
    '    float d1 = hNorm - c1;',
    '    if (d1 > 0.5) d1 -= 1.0; else if (d1 < -0.5) d1 += 1.0;',
    '    float d2 = hNorm - c2;',
    '    if (d2 > 0.5) d2 -= 1.0; else if (d2 < -0.5) d2 += 1.0;',
    '    float w1 = exp(-pow(d1 * (d1 > 0.0 ? 28.0 : 10.5), 2.0));',
    '    float w2 = exp(-pow(d2 * (d2 > 0.0 ? 28.0 : 10.5), 2.0)) * 0.65;',
    '    float comet = (w1 + w2) * smoothstep(0.85, 1.0, u_intro) * (1.0 - smoothstep(0.15, 0.85, morph));',
    '    ripple += comet * (kind == 2.0 ? 0.92 : 0.52);',
    '  }',
    '',
    '  vec4 mv = u_view * vec4(q, 1.0);',
    '  vec4 clip = u_proj * mv;',
    '  gl_Position = clip;',
    '',
    '  float sz = a_spec.w * u_pixelScale * u_sizeBoost * introScale / max(clip.w, 0.1);',
    '  if (ripple > 0.01) sz *= 1.0 + min(0.55, ripple * 0.30);',
    '  float maxSize = a_shape2.z;',
    '',
    '  vec3 col = roleColor(a_spec.x, a_spec.z, q.y) * a_spec.y * introFade;',
    '',
    '  /* 面向相机的一侧更亮，塑造树体的体积感 */',
    '  vec4 axisClip = u_proj * vec4(u_view[3].xyz + u_view[1].xyz * q.y, 1.0);',
    '  float facing = clamp((axisClip.w - clip.w) / max(length(q.xz), 0.05), -1.0, 1.0);',
    '  if (kind == 1.0 || kind == 2.0 || kind == 8.0) {',
    '    col *= mix(0.48 + 0.52 * smoothstep(-0.65, 0.65, facing), 1.0, morph * 0.65);',
    '  } else if (kind == 3.0 || kind == 11.0) {',
    '    col *= mix(0.78 + 0.22 * smoothstep(-0.65, 0.65, facing), 1.0, morph * 0.65);',
    '  }',
    '',
    '  /* 大气透视：远处粒子压暗并向夜空色调靠拢 */',
    '  if (kind != 4.0 && kind != 6.0) {',
    '    float depthNorm = clamp((clip.w - 8.0) / 28.0, 0.0, 1.0);',
    '    float depthAtten = mix(1.12, 0.72, depthNorm);',
    '    float luma = dot(col, vec3(0.299, 0.587, 0.114));',
    '    vec3 atmoTint = vec3(luma) * 0.82 + u_skyAtmo * 14.0;',
    '    col = mix(col, atmoTint, depthNorm * 0.22) * depthAtten;',
    '  }',
    '',
    '  /* 底座外盘与画面底缘的星尘柔和渐暗 */',
    '  if (kind == 0.0 || kind == 13.0 || kind == 14.0 || kind == 7.0 || (kind == 10.0 && a_pos.y < 0.4)) {',
    '    float outer = smoothstep(6.8, 13.0, length(a_pos.xz));',
    '    float foreground = smoothstep(0.35, 1.0, -clip.y / max(clip.w, 0.1));',
    '    col *= 1.0 - outer * (0.32 + 0.14 * foreground) * (1.0 - morph);',
    '  }',
    '',
    '  /* 数字形态：金色闪点 */',
    '  float digitLight = digitAmount * (1.0 - morph);',
    '  if (digitLight > 0.0) {',
    '    float glint = pow(sparkle, 8.0);',
    '    vec3 gold = vec3(1.0, 0.81, 0.49);',
    '    col = mix(col, gold * (0.18 + 3.0 * glint), digitLight);',
    '    float digitSize = mix(2.25, 6.7, glint) * clamp(u_pixelScale / 850.0, 0.92, 1.40);',
    '    sz = mix(sz, digitSize, digitLight);',
    '    ripple *= 1.0 - digitLight;',
    '  }',
    '',
    '  gl_PointSize = clamp(sz, 1.5, maxSize);',
    '',
    '  float pulse;',
    '  if (kind == 4.0) pulse = 0.70 + 0.30 * pow(0.5 + 0.5 * sin(u_time * 2.3 + phase * 6.8), 3.0);',
    '  else if (kind == 10.0) pulse = 0.35 + 0.65 * pow(0.5 + 0.5 * sin(u_time * (1.4 + speed) + phase), 5.0);',
    '  else if (kind == 11.0) pulse = 0.80 + 0.20 * sin(u_time * (1.1 + speed) + phase);',
    '  else if (kind == 12.0) pulse = 0.95 + 0.05 * sin(u_time * 1.3 + phase);',
    '  else pulse = 0.84 + 0.16 * sin(u_time * (1.5 + speed) + phase * 7.2);',
    '',
    '  v_color = col;',
    '  v_shape = vec4(a_shape.x, a_shape.y, a_shape.z, a_shape.w);',
    '  v_shape2 = vec4(a_shape2.x, a_shape2.y, a_shape2.z, 0.0);',
    '  v_extra = vec2(ripple, pulse);',
    '}'
  ].join('\n');

  var PARTICLE_FS = [
    XMAS.FS_PRECISION,
    'uniform vec3 u_starCore;',
    'uniform float u_densityNorm;',
    'uniform float u_hdrScale;',
    'varying vec3 v_color;',
    'varying vec4 v_shape;',
    'varying vec4 v_shape2;',
    'varying vec2 v_extra;',
    '',
    'void main() {',
    '  vec2 p = gl_PointCoord * 2.0 - 1.0;',
    '  float rr = dot(p, p);',
    '  if (rr > 1.0) discard;',
    '  float glow = 0.92 * exp(-rr * v_shape.x) + v_shape.y * exp(-rr * 2.8);',
    '  if (v_shape.w > 0.0) {',
    '    float s = v_shape.w;',
    '    float rays = exp(-abs(p.x) * s) * exp(-abs(p.y) * 2.6) + exp(-abs(p.y) * s) * exp(-abs(p.x) * 2.6);',
    '    glow += rays * v_shape2.x;',
    '  }',
    '  vec3 emission = v_color * glow;',
    '  if (v_shape2.y > 0.5) emission += vec3(1.0, 0.94, 0.95) * 0.50 * exp(-rr * 40.0);',
    '  if (v_extra.x > 0.01) emission += (u_starCore * 0.12 + v_color * 0.72) * glow * v_extra.x;',
    '  gl_FragColor = vec4(emission * v_extra.y * v_shape.z * u_densityNorm * u_hdrScale, 1.0);',
    '}'
  ].join('\n');

  /* 树顶五角星：带符号距离场 + 旋转星芒 */
  var STAR_UV_SCALE = 2.15;
  var STAR_VS = [
    'precision highp float;',
    'attribute vec3 a_pos;',
    'uniform mat4 u_viewProj;',
    'uniform float u_pixelScale;',
    'uniform float u_scatter;',
    'uniform float u_intro;',
    'uniform float u_countdownVisibility;',
    'uniform float u_maxPoint;',
    'varying float v_flash;',
    'varying float v_px;',
    '',
    'void main() {',
    '  float morph = smoothstep(0.0, 1.0, u_scatter);',
    '  vec3 p = mix(a_pos, vec3(0.0, ' + STAR_SCATTER_Y.toFixed(2) + ', 0.0), morph);',
    '  float reveal = smoothstep(0.70, 0.92, u_intro) * u_countdownVisibility;',
    '  v_flash = reveal;',
    '  if (reveal <= 0.001) {',
    '    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);',
    '    gl_PointSize = 0.0;',
    '    v_px = 1.0;',
    '    return;',
    '  }',
    '  float pop = reveal * (1.0 + 0.34 * sin(reveal * 3.14159265));',
    '  vec4 clip = u_viewProj * vec4(p, 1.0);',
    '  gl_Position = clip;',
    '  float sz = 1.62 * ' + STAR_UV_SCALE.toFixed(2) + ' * u_pixelScale * pop / max(clip.w, 0.1);',
    '  gl_PointSize = clamp(sz, 2.0, min(224.0, u_maxPoint));',
    '  v_px = ' + (STAR_UV_SCALE * 2).toFixed(2) + ' / max(gl_PointSize, 1.0);',
    '}'
  ].join('\n');

  var STAR_FS = [
    XMAS.FS_PRECISION,
    'uniform vec3 u_starBody;',
    'uniform vec3 u_starCore;',
    'uniform float u_time;',
    'uniform float u_hdrScale;',
    'varying float v_flash;',
    'varying float v_px;',
    '',
    'const float SEG = 1.25663706;',
    '',
    '/* 五角星带符号距离：折叠到 36° 扇区后只算一条边 */',
    'float starDist(vec2 p) {',
    '  float a = atan(p.x, p.y);',
    '  float af = abs(mod(a + SEG * 0.5, SEG) - SEG * 0.5);',
    '  float r = length(p);',
    '  vec2 q = r * vec2(sin(af), cos(af));',
    '  vec2 tip = vec2(0.0, 1.0);',
    '  vec2 valley = vec2(0.42 * sin(SEG * 0.5), 0.42 * cos(SEG * 0.5));',
    '  vec2 e = valley - tip;',
    '  vec2 w = q - tip;',
    '  float h = clamp(dot(w, e) / dot(e, e), 0.0, 1.0);',
    '  float d = length(w - e * h);',
    '  float side = e.x * w.y - e.y * w.x;',
    '  return side < 0.0 ? -d : d;',
    '}',
    '',
    'void main() {',
    '  if (v_flash <= 0.001) discard;',
    '  vec2 pc = gl_PointCoord * 2.0 - 1.0;',
    '  vec2 p = vec2(pc.x, -pc.y) * ' + STAR_UV_SCALE.toFixed(2) + ';',
    '  float sd = starDist(p) - 0.006;',
    '  float aa = max(v_px * 1.1, 0.006);',
    '  float coverage = 1.0 - smoothstep(-aa, aa, sd);',
    '  float center = exp(-dot(p, p) * 6.0);',
    '  vec3 body = mix(u_starBody, u_starCore, center) * coverage;',
    '',
    '  float r = length(p);',
    '  float ang = atan(p.y, p.x);',
    '  float rays = 0.0;',
    '  for (int i = 0; i < 3; i++) {',
    '    float a = ang + u_time * 0.10 + float(i) * 1.04719755;',
    '    vec2 d = vec2(cos(a), sin(a));',
    '    float along = abs(dot(p, d));',
    '    float across = abs(dot(p, vec2(-d.y, d.x)));',
    '    rays += exp(-across * 34.0) * exp(-along * 1.7) * (0.92 - 0.2 * float(i));',
    '  }',
    '  float flare = exp(-abs(p.y) * 24.0) * exp(-abs(p.x) * 1.3) * (0.26 + 0.06 * sin(u_time * 2.3));',
    '  float edgeFade = (1.0 - smoothstep(1.6, 2.1, r)) * (1.0 - smoothstep(1.7, 2.1, abs(p.x)));',
    '  float halo = exp(-max(sd, 0.0) * 7.0) * (1.0 - coverage) * 0.34;',
    '  vec3 glow = (u_starBody * 0.36 + vec3(0.14)) * halo;',
    '  glow += (u_starCore * 0.11) * exp(-dot(p, p) * 3.0) * (1.0 - coverage);',
    '  glow += (u_starBody * 0.26 + u_starCore * 0.08) * rays;',
    '  glow += (u_starCore * 0.14 + u_starBody * 0.22) * flare;',
    '  glow *= edgeFade;',
    '  float pulse = (0.96 + 0.04 * sin(u_time * 1.7)) * v_flash;',
    '  gl_FragColor = vec4((body + glow) * pulse * u_hdrScale, 1.0);',
    '}'
  ].join('\n');

  /* 六瓣冰晶大雪花 */
  var SNOW_VS = [
    'precision highp float;',
    'attribute vec3 a_pos;',
    'attribute vec4 a_misc;', // 尺寸, 相位, 下落速度, 自转速度
    'uniform mat4 u_viewProj;',
    'uniform float u_time;',
    'uniform float u_pixelScale;',
    'uniform float u_intro;',
    'uniform float u_scatter;',
    'varying vec4 v_misc;', // 旋转角, 透明度, 暖光, 失焦
    '',
    'void main() {',
    '  vec3 p = a_pos;',
    '  float drift = u_time * 0.24 + sin(u_time * 0.19) * 0.7;',
    '  p.y = mod(a_pos.y - u_time * a_misc.z + 30.0, 24.0) - 2.5;',
    '  p.x = mod(a_pos.x + drift * (0.6 + a_misc.z * 0.3) + sin(u_time * 0.48 + a_misc.y) * 1.15 + 14.0, 28.0) - 14.0;',
    '  p.z = a_pos.z + cos(u_time * 0.36 + a_misc.y * 0.7) * 0.85;',
    '  vec4 clip = u_viewProj * vec4(p, 1.0);',
    '  gl_Position = clip;',
    '  float wrapFade = smoothstep(-2.3, 0.4, p.y) * (1.0 - smoothstep(18.5, 21.3, p.y))',
    '    * smoothstep(3.5, 7.5, clip.w);',
    '  float alpha = wrapFade * smoothstep(0.18, 0.55, u_intro)',
    '    * (1.0 - smoothstep(12.5, 14.0, abs(p.x)));',
    '  float treeY = clamp(p.y, ' + BOTTOM.toFixed(2) + ', ' + HEIGHT.toFixed(2) + ');',
    '  float radius = ' + BASE_R.toFixed(2) + ' * (1.0 - (treeY - ' + BOTTOM.toFixed(2) + ') / ' +
      (HEIGHT - BOTTOM).toFixed(2) + ');',
    '  float gap = length(vec2(max(length(p.xz) - radius, 0.0), p.y - treeY));',
    '  float warmth = (1.0 - smoothstep(0.5, 7.0, gap)) * (1.0 - u_scatter) * smoothstep(0.4, 0.86, u_intro);',
    '  v_misc = vec4(a_misc.y + u_time * a_misc.w, alpha, warmth, 1.0 - smoothstep(8.0, 13.0, clip.w));',
    '  gl_PointSize = clamp(a_misc.x / max(clip.w, 0.1), 0.016, 0.078) * u_pixelScale;',
    '}'
  ].join('\n');

  var SNOW_FS = [
    XMAS.FS_PRECISION,
    'uniform float u_hdrScale;',
    'varying vec4 v_misc;',
    '',
    'float segDist(vec2 p, vec2 a, vec2 b) {',
    '  vec2 pa = p - a;',
    '  vec2 ba = b - a;',
    '  float h = clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0);',
    '  return length(pa - ba * h);',
    '}',
    '',
    'void main() {',
    '  if (v_misc.y <= 0.005) discard;',
    '  vec2 uv = gl_PointCoord * 2.0 - 1.0;',
    '  float r = length(uv);',
    '  if (r > 1.0) discard;',
    '  float c = cos(v_misc.x);',
    '  float s = sin(v_misc.x);',
    '  vec2 q = vec2(c * uv.x - s * uv.y, s * uv.x + c * uv.y);',
    '  float ang = atan(q.y, q.x);',
    '  float sector = 1.04719755;',
    '  float af = abs(mod(ang + sector * 0.5, sector) - sector * 0.5);',
    '  vec2 w = length(q) * vec2(cos(af), sin(af));',
    '  float d = segDist(w, vec2(0.0), vec2(0.86, 0.0)) - mix(0.05, 0.018, length(q));',
    '  d = min(d, segDist(w, vec2(0.30, 0.0), vec2(0.46, 0.20)) - 0.02);',
    '  d = min(d, segDist(w, vec2(0.52, 0.0), vec2(0.66, 0.17)) - 0.018);',
    '  d = min(d, segDist(w, vec2(0.18, 0.0), vec2(0.12, 0.10)) - 0.016);',
    '  float aa = 0.06 + 0.05 * v_misc.w;',
    '  float crystal = 1.0 - smoothstep(-aa, aa, d);',
    '  float halo = exp(-max(d, 0.0) * 20.0) * 0.14;',
    '  float mask = 1.0 - smoothstep(0.88, 1.0, r);',
    '  vec3 ice = mix(vec3(0.84, 0.93, 1.0), vec3(1.0, 0.80, 0.46), v_misc.z * 0.85);',
    '  vec3 light = ice * (crystal * 0.62 + halo);',
    '  gl_FragColor = vec4(light * mask * v_misc.y * u_hdrScale, 1.0);',
    '}'
  ].join('\n');

  /* ---------- 场景对象 ---------- */
  function TreeScene(glx) {
    this.glx = glx;
    this.count = 0;
    this.drawCount = 0;
    this.data = null;
    this.densityNorm = 1;
    this.sizeBoost = 1.12;
    this.canMorphDigits = glx.maxVertexTextures > 0;
    this.palette = new Float32Array(15);
    this.starBody = new Float32Array(3);
    this.starCore = new Float32Array(3);
    this.skyAtmo = new Float32Array(3);
    this.pulseOrigin = new Float32Array([0, 4.6, 0]);
    this.pulseAge = 10;
    this.pulseStrength = 0;
    this.treeVisible = 1;
    this.programs = {};
    this.buffers = {};
    this.textures = {};
    this.bigSnow = null;
    this.initGL();
  }

  /** 创建全部 GL 资源（上下文丢失后可再次调用） */
  TreeScene.prototype.initGL = function () {
    var glx = this.glx;
    var gl = glx.gl;
    this.programs.particles = glx.program(PARTICLE_VS, PARTICLE_FS,
      ['a_pos', 'a_scatter', 'a_spec', 'a_anim', 'a_shape', 'a_shape2']);
    this.programs.star = glx.program(STAR_VS, STAR_FS, ['a_pos']);
    this.programs.snow = glx.program(SNOW_VS, SNOW_FS, ['a_pos', 'a_misc']);

    this.buffers.star = glx.buffer(new Float32Array([0, STAR_Y, 0]));

    /* 冰晶大雪花：19 片 */
    var rng = new U.RNG(992026);
    var n = 19;
    var pos = new Float32Array(n * 3);
    var misc = new Float32Array(n * 4);
    for (var i = 0; i < n; i++) {
      pos[i * 3] = rng.between(-13.5, 13.5);
      pos[i * 3 + 1] = rng.between(-2.0, 21.5);
      pos[i * 3 + 2] = rng.between(-7.0, 10.5);
      misc[i * 4] = rng.between(0.76, 1.40);
      misc[i * 4 + 1] = rng.between(0, TAU);
      misc[i * 4 + 2] = rng.between(0.52, 0.98);
      misc[i * 4 + 3] = (rng.rand() < 0.5 ? -1 : 1) * rng.between(0.16, 0.40);
    }
    this.buffers.snowPos = glx.buffer(pos);
    this.buffers.snowMisc = glx.buffer(misc);
    this.bigSnowCount = n;

    /* 倒计时数字纹理（8 位 RGBA，x/y 各占 16 位） */
    if (this.canMorphDigits) {
      var tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, DIGIT_SAMPLES, DIGITS.length, 0, gl.RGBA,
        gl.UNSIGNED_BYTE, buildDigitTexture());
      gl.bindTexture(gl.TEXTURE_2D, null);
      this.textures.digits = tex;
    }

    if (this.data) this.upload();
  };

  /** 重新生成粒子（画质切换时调用），scale 为数量系数 */
  TreeScene.prototype.rebuild = function (scale, sizeBoost) {
    var rng = new U.RNG(20261225);
    var extra = new U.RNG(7772026);
    var n = function (base) { return Math.max(1, Math.round(base * scale)); };
    var counts = [];
    for (var key in BASE_COUNTS) {
      if (Object.prototype.hasOwnProperty.call(BASE_COUNTS, key)) {
        counts.push(n(BASE_COUNTS[key]));
      }
    }
    var cap = 8;
    for (var c = 0; c < counts.length; c++) cap += counts[c];

    var P = new Float32Array(cap * 3);
    var S = new Float32Array(cap * 3);
    var SP = new Float32Array(cap * 4);
    var AN = new Float32Array(cap * 4);
    var SH = new Float32Array(cap * 4);
    var SH2 = new Float32Array(cap * 4);
    var i = 0;

    function add(x, y, z, role, gain, blend, size, kind, speed, gen) {
      var g = gen || rng;
      var o3 = i * 3;
      var o4 = i * 4;
      var k = KIND[kind];
      P[o3] = x; P[o3 + 1] = y; P[o3 + 2] = z;
      var gp = galaxyPos(x, y, z, kind, g);
      S[o3] = gp[0]; S[o3 + 1] = gp[1]; S[o3 + 2] = gp[2];
      SP[o4] = role; SP[o4 + 1] = gain; SP[o4 + 2] = blend; SP[o4 + 3] = size * k.sizeMul;
      AN[o4] = g.between(0, TAU); AN[o4 + 1] = kind; AN[o4 + 2] = speed || 0; AN[o4 + 3] = g.rand();
      SH[o4] = k.expK; SH[o4 + 1] = k.haloK; SH[o4 + 2] = k.gain; SH[o4 + 3] = k.cross;
      SH2[o4] = k.crossGain; SH2[o4 + 1] = k.core; SH2[o4 + 2] = k.maxSize; SH2[o4 + 3] = 0;
      i++;
    }

    /* 1. 地面同心波纹环 */
    var rings = [1.9, 2.6, 3.4, 4.3, 5.3, 6.4, 7.6, 8.9, 10.3, 11.8, 13.4, 15.2];
    var weights = [];
    var wsum = 0;
    for (var r0 = 0; r0 < rings.length; r0++) {
      weights.push(Math.pow(rings[r0], 0.8));
      wsum += weights[r0];
    }
    var pickRing = function () {
      var r = rng.rand() * wsum;
      for (var j = 0; j < rings.length; j++) {
        r -= weights[j];
        if (r <= 0) return j;
      }
      return rings.length - 1;
    };
    var count = n(BASE_COUNTS.rings);
    for (var a = 0; a < count; a++) {
      var base = rings[pickRing()];
      var ang = rng.between(0, TAU);
      var r = base
        + 0.085 * Math.sin(3 * ang + base * 0.7)
        + 0.045 * Math.sin(8 * ang - base * 1.1)
        + rng.normal(0, 0.09 + base * 0.017);
      var edge = U.smooth((r - 10.5) / 6.5);
      r += 0.10 * Math.pow(Math.max(0, r - 10), 2);
      add(r * Math.cos(ang), rng.normal(0.02, 0.04), r * Math.sin(ang),
        rng.pick([0, 1, 2], [0.46, 0.34, 0.20]),
        rng.between(0.45, 0.95) * (1 - edge), 0.25, rng.between(0.045, 0.095), 0);
    }

    /* 2. 地面星云盘面 */
    count = n(BASE_COUNTS.disc);
    for (a = 0; a < count; a++) {
      r = Math.sqrt(rng.between(4, 16.6 * 16.6));
      ang = rng.between(0, TAU);
      edge = U.smooth((r - 10.5) / 6.5);
      r += 0.10 * Math.pow(Math.max(0, r - 10), 2);
      add(r * Math.cos(ang), rng.normal(0.01, 0.05), r * Math.sin(ang),
        rng.pick([0, 1, 3], [0.44, 0.32, 0.24]),
        rng.between(0.25, 0.72) * (1 - edge), 0.18, rng.between(0.044, 0.096), 0);
    }

    /* 3. 四条旋臂 */
    count = n(BASE_COUNTS.arms);
    for (a = 0; a < count; a++) {
      var arm = rng.int(4);
      r = rng.between(2.5, 16);
      ang = (arm * Math.PI) / 2 + r * 0.33 + rng.normal(0, 0.10);
      var f = rng.between(0.28, 0.80) * (1 - U.smooth((r - 10.5) / 6.5));
      r += 0.10 * Math.pow(Math.max(0, r - 10), 2);
      add(r * Math.cos(ang), rng.normal(0.04, 0.035), r * Math.sin(ang),
        arm === 1 ? 1 : 0, f, 0.2, rng.between(0.05, 0.102), 0);
    }

    /* 4. 地面十字星芒 + 中心光核 */
    count = n(BASE_COUNTS.floorGlints);
    for (a = 0; a < count; a++) {
      r = Math.sqrt(rng.between(2.5 * 2.5, 16 * 16));
      ang = rng.between(0, TAU);
      var fade = 1 - U.smooth((r - 10.5) / 6.5);
      r += 0.10 * Math.pow(Math.max(0, r - 10), 2);
      add(r * Math.cos(ang), rng.between(0.03, 0.12), r * Math.sin(ang),
        rng.pick([4, 0, 1], [0.45, 0.29, 0.26]), 1.15 * fade, 0.2, rng.between(0.094, 0.21), 7);
    }
    count = n(BASE_COUNTS.core);
    for (a = 0; a < count; a++) {
      r = Math.abs(rng.normal(0.20, 0.11));
      ang = rng.between(0, TAU);
      add(r * Math.cos(ang), rng.normal(0.4, 0.18), r * Math.sin(ang),
        0, rng.between(0.9, 1.25), 0.1, rng.between(0.055, 0.11), 7);
    }
    add(0, 0.35, 0, 0, 0.55, 0.0, 1.45, 6);
    add(0, 0.39, 0, 0, 1.05, 0.2, 0.52, 6);

    /* 5. 螺旋丝带主体 */
    count = n(BASE_COUNTS.ribbon);
    for (a = 0; a < count; a++) {
      var t = sampleArc(rng);
      var h = helix(t, 0);
      var w = ribbonWidth(t);
      var across = rng.between(-1, 1);
      var meridian = across * w;
      var slope = (-0.9 * BASE_R) / (HEIGHT - BOTTOM) * Math.pow(Math.max(0.001, 1 - t), -0.1);
      r = h[0] + meridian * (-0.38) + rng.normal(0, 0.032 * Math.sqrt(1 - t) + 0.002);
      ang = h[1] + rng.normal(0, 0.024);
      var y = h[2] + meridian * (1.0 - slope * 0.04) + rng.normal(0, 0.025 * Math.sqrt(1 - t) + 0.002);
      add(r * Math.cos(ang), y, r * Math.sin(ang),
        rng.pick([1, 0, 2], [0.56, 0.28, 0.16]),
        rng.between(0.48, 0.96) * (0.45 + 0.55 * U.smooth(t / 0.14)),
        0.25, rng.between(0.045, 0.095), 1);
    }

    /* 6. 丝带亮边细丝 */
    count = n(BASE_COUNTS.edges);
    for (a = 0; a < count; a++) {
      t = sampleArc(rng);
      h = helix(t, 0);
      w = ribbonWidth(t);
      across = [-0.75, -0.28, 0.33, 0.78][rng.int(4)] + rng.normal(0, 0.11);
      r = h[0] - across * w * 0.38 + rng.normal(0, 0.022 * Math.sqrt(1 - t) + 0.001);
      y = h[2] + across * w + rng.normal(0, 0.017 * Math.sqrt(1 - t) + 0.001);
      add(r * Math.cos(h[1]), y, r * Math.sin(h[1]), 2,
        rng.between(0.85, 1.15) * (0.40 + 0.60 * U.smooth(t / 0.12)),
        0.3, rng.between(0.048, 0.092), 2);
    }

    /* 7. 垂落流苏 */
    count = n(BASE_COUNTS.tassels);
    for (a = 0; a < count; a++) {
      t = sampleArc(rng, 0, 0.94);
      h = helix(t, 0);
      var along = Math.pow(rng.rand(), 0.6);
      var drop = (0.28 + 0.42 * (1 - t)) * along;
      r = h[0] + drop * 0.20 + rng.normal(0, 0.12 * Math.sqrt(1 - t));
      ang = h[1] + rng.normal(0, 0.023);
      y = h[2] - drop + rng.normal(0, 0.10 * Math.sqrt(1 - t));
      add(r * Math.cos(ang), y, r * Math.sin(ang),
        rng.pick([1, 3, 0], [0.45, 0.40, 0.15]),
        rng.between(0.35, 0.85), 0.15, rng.between(0.042, 0.095), 8);
    }

    /* 8. 树冠对称副螺旋 */
    count = n(BASE_COUNTS.crown);
    for (a = 0; a < count; a++) {
      t = sampleArc(rng, 0.81, 1);
      h = helix(t, Math.PI);
      w = ribbonWidth(t);
      y = h[2] + rng.between(-0.5, 0.5) * w;
      r = h[0] + rng.normal(0, 0.014 * Math.sqrt(1 - t));
      add(r * Math.cos(h[1]), y, r * Math.sin(h[1]), 0,
        0.85 * U.smooth((t - 0.81) / 0.075), 0.25, rng.between(0.048, 0.087), 2);
    }

    /* 9. 树内体积 */
    count = n(BASE_COUNTS.volume);
    for (a = 0; a < count; a++) {
      t = Math.pow(rng.rand(), 1.25) * 0.96;
      h = helix(t, 0);
      ang = rng.between(0, TAU);
      r = h[0] * Math.sqrt(rng.between(0.035, 1));
      add(r * Math.cos(ang), h[2], r * Math.sin(ang),
        rng.pick([1, 3, 0], [0.46, 0.38, 0.16]),
        rng.between(0.32, 0.82), 0.15, rng.between(0.04, 0.096), 3);
    }

    /* 10. 珠光装饰球 */
    count = n(BASE_COUNTS.ornaments);
    for (a = 0; a < count; a++) {
      t = Math.pow(rng.rand(), 1.45) * 0.93;
      h = helix(t, 0);
      ang = rng.between(0, TAU);
      r = h[0] * Math.sqrt(rng.between(0.04, 0.96));
      var sz = rng.rand() < 0.055 ? rng.between(0.34, 0.44) : rng.between(0.16, 0.33);
      add(r * Math.cos(ang), h[2], r * Math.sin(ang),
        rng.pick([2, 4, 1, 0], [0.33, 0.31, 0.28, 0.08]),
        1.15, 0.2, sz, 11, rng.between(0.15, 0.8));
    }

    /* 11. 树身与地面十字星芒 */
    count = n(BASE_COUNTS.treeGlints);
    for (a = 0; a < count; a++) {
      t = Math.pow(rng.rand(), 1.25) * 0.92;
      h = helix(t, 0);
      r = h[0] * rng.between(0.45, 1.03);
      ang = rng.between(0, TAU);
      add(r * Math.cos(ang), h[2], r * Math.sin(ang),
        rng.pick([2, 4, 0]), 1.35, 0.25, rng.between(0.33, 0.60), 10, rng.between(0.2, 1.3));
    }
    count = n(BASE_COUNTS.floorGlints2);
    for (a = 0; a < count; a++) {
      r = rng.between(3.5, 15);
      ang = rng.between(0, TAU);
      add(r * Math.cos(ang), rng.between(0.05, 0.18), r * Math.sin(ang),
        rng.pick([4, 0, 1], [0.45, 0.30, 0.25]), 1.2, 0.2, rng.between(0.24, 0.48), 10,
        rng.between(0.2, 1.2));
    }

    /* 12. 远景星辰 */
    count = n(BASE_COUNTS.stars);
    for (a = 0; a < count; a++) {
      add(rng.between(-45, 45), rng.between(-7, 33), rng.between(-45, 45),
        rng.pick([0, 2, 1], [0.43, 0.32, 0.25]),
        rng.between(0.45, 1.15), 0.15, rng.between(0.09, 0.216), 4);
    }

    /* 13. 飘雪与前景柔焦光斑 */
    count = n(BASE_COUNTS.snow);
    for (a = 0; a < count; a++) {
      add(rng.between(-18, 18), rng.between(-4, 27), rng.between(-18, 18),
        rng.pick([0, 2, 1], [0.42, 0.32, 0.26]),
        rng.between(0.68, 1.25), 0.2, rng.between(0.1125, 0.275), 5, rng.between(0.45, 1.15));
    }
    count = n(BASE_COUNTS.bokeh);
    for (a = 0; a < count; a++) {
      add(rng.between(-16, 16), rng.between(-3, 20), rng.between(-10, 12),
        rng.pick([0, 2, 1], [0.42, 0.32, 0.26]),
        0.26, 0.15, rng.between(0.5, 1.12), 12, rng.between(0.35, 0.85));
    }

    /* 14. 底座外圈星尘 */
    count = n(BASE_COUNTS.dust);
    for (a = 0; a < count; a++) {
      r = Math.sqrt(extra.between(3.8 * 3.8, 16.5 * 16.5));
      ang = extra.between(0, TAU);
      var gain = extra.between(0.65, 1.15) * (1 - U.smooth((r - 10.5) / 6.5));
      r += 0.10 * Math.pow(Math.max(0, r - 10), 2);
      add(r * Math.cos(ang), extra.between(0.025, 0.10), r * Math.sin(ang),
        extra.pick([4, 2, 1], [0.44, 0.30, 0.26]), gain, 0.2, extra.between(0.105, 0.22), 13, 0, extra);
    }
    count = n(BASE_COUNTS.dust2);
    for (a = 0; a < count; a++) {
      r = Math.sqrt(extra.between(7 * 7, 22 * 22));
      ang = extra.between(0, TAU);
      var dy = -Math.log(Math.max(1e-7, extra.rand())) + 0.08;
      var fade2 = (1 - U.smooth((r - 10) / 13)) * Math.exp(-dy * 0.13);
      add(r * Math.cos(ang), dy, r * Math.sin(ang),
        extra.pick([0, 2, 1], [0.45, 0.30, 0.25]), fade2 * extra.between(0.38, 0.82), 0.15,
        extra.between(0.085, 0.205), 14, extra.between(0.2, 0.65), extra);
    }

    /* 打乱顺序：只绘制前 N 个粒子就是均匀抽样，画质自适应时无需重建缓冲区（零卡顿） */
    var order = new Uint32Array(i);
    for (var k = 0; k < i; k++) order[k] = k;
    for (var k2 = i - 1; k2 > 0; k2--) {
      var j2 = Math.floor(rng.rand() * (k2 + 1));
      var swap = order[k2];
      order[k2] = order[j2];
      order[j2] = swap;
    }
    var P2 = new Float32Array(i * 3);
    var S2 = new Float32Array(i * 3);
    var SP2 = new Float32Array(i * 4);
    var AN2 = new Float32Array(i * 4);
    var SH3 = new Float32Array(i * 4);
    var SH4 = new Float32Array(i * 4);
    for (var n = 0; n < i; n++) {
      var src = order[n];
      var d3 = n * 3;
      var s3 = src * 3;
      var d4 = n * 4;
      var s4 = src * 4;
      P2[d3] = P[s3]; P2[d3 + 1] = P[s3 + 1]; P2[d3 + 2] = P[s3 + 2];
      S2[d3] = S[s3]; S2[d3 + 1] = S[s3 + 1]; S2[d3 + 2] = S[s3 + 2];
      SP2[d4] = SP[s4]; SP2[d4 + 1] = SP[s4 + 1]; SP2[d4 + 2] = SP[s4 + 2]; SP2[d4 + 3] = SP[s4 + 3];
      AN2[d4] = AN[s4]; AN2[d4 + 1] = AN[s4 + 1]; AN2[d4 + 2] = AN[s4 + 2]; AN2[d4 + 3] = AN[s4 + 3];
      SH3[d4] = SH[s4]; SH3[d4 + 1] = SH[s4 + 1]; SH3[d4 + 2] = SH[s4 + 2]; SH3[d4 + 3] = SH[s4 + 3];
      SH4[d4] = SH2[s4]; SH4[d4 + 1] = SH2[s4 + 1]; SH4[d4 + 2] = SH2[s4 + 2]; SH4[d4 + 3] = SH2[s4 + 3];
    }

    this.count = i;
    this.data = {
      pos: P2,
      scatter: S2,
      spec: SP2,
      anim: AN2,
      shape: SH3,
      shape2: SH4
    };
    this.sizeBoost = sizeBoost || 1.12;
    this.setDrawFraction(1);
    this.upload();
    return this.count;
  };

  /** 只绘制前 fraction 比例的粒子（缓冲区不变），并相应补偿单颗亮度 */
  TreeScene.prototype.setDrawFraction = function (fraction) {
    var f = U.clamp(fraction, 0.15, 1);
    this.drawCount = Math.max(1500, Math.floor(this.count * f));
    /* 粒子越少，单颗越亮，保证不同画质下整体观感一致（以 8.7 万颗为基准） */
    this.densityNorm = U.clamp(Math.pow(216750 / this.drawCount, 0.55), 0.75, 2.15);
  };

  TreeScene.prototype.upload = function () {
    var glx = this.glx;
    var d = this.data;
    if (!d) return;
    var b = this.buffers;
    if (b.pos) {
      b.pos.dispose(); b.scatter.dispose(); b.spec.dispose();
      b.anim.dispose(); b.shape.dispose(); b.shape2.dispose();
    }
    b.pos = glx.buffer(d.pos);
    b.scatter = glx.buffer(d.scatter);
    b.spec = glx.buffer(d.spec);
    b.anim = glx.buffer(d.anim);
    b.shape = glx.buffer(d.shape);
    b.shape2 = glx.buffer(d.shape2);
  };

  /** 触发一次以 worldPos 为中心的脉冲波纹 */
  TreeScene.prototype.triggerPulse = function (x, y, z) {
    this.pulseOrigin[0] = x;
    this.pulseOrigin[1] = y;
    this.pulseOrigin[2] = z;
    this.pulseAge = 0;
    this.pulseStrength = 1;
  };

  TreeScene.prototype.update = function (dt) {
    if (this.pulseStrength > 0.001) {
      this.pulseAge += dt;
      if (this.pulseAge > 3.2) this.pulseStrength = 0;
    }
  };

  TreeScene.prototype.setTheme = function (palette, starBody, starCore, skyGlow) {
    for (var i = 0; i < 15; i++) this.palette[i] = palette[i];
    this.starBody[0] = starBody[0]; this.starBody[1] = starBody[1]; this.starBody[2] = starBody[2];
    this.starCore[0] = starCore[0]; this.starCore[1] = starCore[1]; this.starCore[2] = starCore[2];
    this.skyAtmo[0] = skyGlow[0]; this.skyAtmo[1] = skyGlow[1]; this.skyAtmo[2] = skyGlow[2];
  };

  /**
   * 绘制。frame: {
   *   view, proj, viewProj, right, up, fwd, pixelScale, hdrScale,
   *   time, intro, scatter, countdown, countdownRestore, digitCenter
   * }
   */
  TreeScene.prototype.draw = function (frame) {
    var glx = this.glx;
    var gl = glx.gl;
    var b = this.buffers;

    /* 主体粒子 */
    var prog = this.programs.particles.use();
    prog.m4('u_view', frame.view);
    prog.m4('u_proj', frame.proj);
    prog.v3('u_camRight', frame.right[0], frame.right[1], frame.right[2]);
    prog.v3('u_camUp', frame.up[0], frame.up[1], frame.up[2]);
    prog.v3('u_camFwd', frame.fwd[0], frame.fwd[1], frame.fwd[2]);
    prog.v3('u_digitCenter', 0, frame.digitCenterY, 0);
    prog.f('u_time', frame.time);
    prog.f('u_pixelScale', frame.pixelScale);
    prog.f('u_sizeBoost', this.sizeBoost);
    prog.f('u_scatter', frame.scatter);
    prog.f('u_scatterTwist', 1.35);
    prog.f('u_intro', frame.intro);
    prog.f('u_countdown', this.canMorphDigits ? frame.countdown : -1);
    prog.f('u_countdownRestore', frame.countdownRestore);
    prog.f('u_treeVisible', this.treeVisible);
    prog.v3v('u_palette', this.palette);
    prog.v3v('u_skyAtmo', this.skyAtmo);
    prog.v3v('u_pulseOrigin', this.pulseOrigin);
    prog.f('u_pulseAge', this.pulseAge);
    prog.f('u_pulseStrength', this.pulseStrength);
    prog.v3v('u_starCore', this.starCore);
    prog.f('u_densityNorm', this.densityNorm);
    prog.f('u_hdrScale', frame.hdrScale);
    if (this.canMorphDigits) prog.tex('u_digits', 0, this.textures.digits);
    glx.bindAttribs(prog, [
      { buffer: b.pos, name: 'a_pos', size: 3 },
      { buffer: b.scatter, name: 'a_scatter', size: 3 },
      { buffer: b.spec, name: 'a_spec', size: 4 },
      { buffer: b.anim, name: 'a_anim', size: 4 },
      { buffer: b.shape, name: 'a_shape', size: 4 },
      { buffer: b.shape2, name: 'a_shape2', size: 4 }
    ]);
    gl.drawArrays(gl.POINTS, 0, this.drawCount);
    glx.unbindAttribs(prog);

    /* 树顶五角星 */
    var starVis = 1 - U.smooth(frame.countdown / 0.58) * (1 - U.smooth(frame.scatter)) *
      (1 - frame.countdownRestore);
    prog = this.programs.star.use();
    prog.m4('u_viewProj', frame.viewProj);
    prog.f('u_pixelScale', frame.pixelScale);
    prog.f('u_scatter', frame.scatter);
    prog.f('u_intro', frame.intro);
    prog.f('u_countdownVisibility', starVis);
    prog.f('u_maxPoint', glx.maxPointSize);
    prog.f('u_time', frame.time);
    prog.v3v('u_starBody', this.starBody);
    prog.v3v('u_starCore', this.starCore);
    prog.f('u_hdrScale', frame.hdrScale);
    glx.bindAttribs(prog, [{ buffer: b.star, name: 'a_pos', size: 3 }]);
    gl.drawArrays(gl.POINTS, 0, 1);
    glx.unbindAttribs(prog);

    /* 冰晶大雪花 */
    prog = this.programs.snow.use();
    prog.m4('u_viewProj', frame.viewProj);
    prog.f('u_time', frame.time);
    prog.f('u_pixelScale', frame.pixelScale);
    prog.f('u_intro', frame.intro);
    prog.f('u_scatter', frame.scatter);
    prog.f('u_hdrScale', frame.hdrScale);
    glx.bindAttribs(prog, [
      { buffer: b.snowPos, name: 'a_pos', size: 3 },
      { buffer: b.snowMisc, name: 'a_misc', size: 4 }
    ]);
    gl.drawArrays(gl.POINTS, 0, this.bigSnowCount);
    glx.unbindAttribs(prog);
  };

  TreeScene.prototype.dispose = function () {
    var b = this.buffers;
    for (var key in b) {
      if (Object.prototype.hasOwnProperty.call(b, key) && b[key]) b[key].dispose();
    }
    for (var p in this.programs) {
      if (Object.prototype.hasOwnProperty.call(this.programs, p)) this.programs[p].dispose();
    }
    if (this.textures.digits) this.glx.deleteTexture(this.textures.digits);
    this.buffers = {};
    this.programs = {};
    this.textures = {};
  };

  XMAS.TreeScene = TreeScene;
  XMAS.TREE_GEOMETRY = {
    HEIGHT: HEIGHT,
    BOTTOM: BOTTOM,
    BASE_R: BASE_R,
    STAR_Y: STAR_Y,
    STAR_SCATTER_Y: STAR_SCATTER_Y
  };
})(window);
