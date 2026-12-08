/*
 * 主题调色板与画质档位。
 * palette 为 5 组 HDR 颜色（可大于 1，交给后期色调映射压回屏幕范围）：
 *   0 主光 / 1 主色调 / 2 高光 / 3 暗部体积 / 4 点缀
 */
(function (window) {
  'use strict';
  var XMAS = window.XMAS = window.XMAS || {};

  XMAS.THEMES = {
    pinkGold: {
      id: 'pinkGold',
      name: '粉金星河',
      swatch: 'linear-gradient(135deg, #f9dda0 0%, #f3a6d2 100%)',
      accent: '#f9dda0',
      palette: [
        [2.33, 1.84, 0.95],
        [2.13, 1.17, 1.70],
        [3.12, 2.84, 2.98],
        [1.63, 0.77, 1.30],
        [3.62, 2.83, 1.63]
      ],
      starBody: [3.52, 2.24, 0.74],
      starCore: [9.4, 8.5, 6.7],
      skyBase: [0.006, 0.004, 0.006],
      skyGlow: [0.015, 0.007, 0.005],
      floorHaze: [0.030, 0.015, 0.008],
      sparkColors: [
        [3.8, 2.8, 1.4],
        [3.6, 2.1, 2.9],
        [4.2, 3.9, 3.5]
      ],
      fireworkColors: [
        [3.6, 2.6, 1.2],
        [3.4, 1.6, 2.6],
        [3.8, 3.4, 3.0],
        [2.2, 1.2, 3.0]
      ],
      textColor: '#f7e4f0',
      textGlow: 'rgba(245, 201, 233, 0.55)'
    },
    auroraIce: {
      id: 'auroraIce',
      name: '冰蓝极光',
      swatch: 'linear-gradient(135deg, #a8f5ff 0%, #6d9bff 100%)',
      accent: '#9eeeff',
      palette: [
        [1.34, 2.28, 2.83],
        [0.94, 2.33, 2.03],
        [2.83, 3.13, 3.43],
        [0.67, 1.27, 2.13],
        [2.58, 3.53, 3.83]
      ],
      starBody: [1.64, 2.83, 3.83],
      starCore: [8.3, 9.4, 10.1],
      skyBase: [0.003, 0.006, 0.011],
      skyGlow: [0.005, 0.013, 0.020],
      floorHaze: [0.008, 0.022, 0.036],
      sparkColors: [
        [1.9, 3.4, 4.1],
        [1.6, 3.8, 3.1],
        [3.8, 4.1, 4.4]
      ],
      fireworkColors: [
        [1.4, 3.0, 3.8],
        [1.2, 3.6, 2.8],
        [3.4, 3.8, 4.2],
        [2.4, 2.0, 3.8]
      ],
      textColor: '#e4f6ff',
      textGlow: 'rgba(154, 232, 255, 0.55)'
    },
    violetNebula: {
      id: 'violetNebula',
      name: '紫罗兰星云',
      swatch: 'linear-gradient(135deg, #c9a0ff 0%, #ff7ec9 100%)',
      accent: '#dbb6ff',
      palette: [
        [1.90, 1.41, 2.73],
        [2.30, 1.14, 2.36],
        [3.10, 2.74, 3.43],
        [1.17, 0.71, 2.03],
        [2.63, 2.33, 3.93]
      ],
      starBody: [2.83, 2.03, 3.63],
      starCore: [9.3, 8.7, 10.1],
      skyBase: [0.006, 0.004, 0.011],
      skyGlow: [0.013, 0.006, 0.021],
      floorHaze: [0.022, 0.010, 0.032],
      sparkColors: [
        [3.2, 2.1, 4.2],
        [3.8, 1.9, 3.3],
        [4.1, 3.8, 4.5]
      ],
      fireworkColors: [
        [2.8, 1.8, 3.8],
        [3.6, 1.6, 3.0],
        [3.6, 3.2, 4.2],
        [1.8, 2.6, 3.8]
      ],
      textColor: '#f3e7ff',
      textGlow: 'rgba(214, 164, 255, 0.55)'
    }
  };

  XMAS.THEME_ORDER = ['violetNebula', 'pinkGold', 'auroraIce'];

  /*
   * 画质档位。scale 为粒子数量系数（基准总量约 13 万），dpr / maxDim 控制渲染分辨率上限。
   * 默认「标准」档约 8.7 万颗粒子；移动端会在此基础上再乘 0.67 的粒子系数与更低的分辨率上限。
   */
  XMAS.QUALITY = {
    low: { id: 'low', label: '流畅', scale: 0.35, dpr: 1.0, maxDim: 1280, sizeBoost: 1.24 },
    medium: { id: 'medium', label: '标准', scale: 0.67, dpr: 1.25, maxDim: 1600, sizeBoost: 1.14 },
    high: { id: 'high', label: '精细', scale: 1.0, dpr: 1.5, maxDim: 1920, sizeBoost: 1.04 }
  };
  XMAS.QUALITY_ORDER = ['low', 'medium', 'high'];
  XMAS.MOBILE_SCALE = 0.67;
})(window);
