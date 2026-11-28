/*!
 * 思源壁纸引擎 · 智能配色（自适应文字对比度）
 *
 * 读壁纸缩略图，算亮度分布，推导：
 *   - 正文颜色（浅字 / 深字）
 *   - 段落衬底颜色与透明度
 *   - 标题 / 链接强调色
 *   - 文字描边与补偿暗角
 *
 * 纯前端，无依赖。由 index.js 调用。
 */
(function (global) {
  "use strict";

  const SAMPLE_W = 96;
  const SAMPLE_H = 54;

  function srgbToLinear(c) {
    const v = c / 255;
    return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  }

  function luminance(r, g, b) {
    return 0.2126 * srgbToLinear(r) + 0.7152 * srgbToLinear(g) + 0.0722 * srgbToLinear(b);
  }

  function contrast(l1, l2) {
    const hi = Math.max(l1, l2);
    const lo = Math.min(l1, l2);
    return (hi + 0.05) / (lo + 0.05);
  }

  function clamp(v, lo, hi) {
    return v < lo ? lo : v > hi ? hi : v;
  }

  function percentile(sorted, q) {
    if (!sorted.length) return 0;
    const i = clamp(Math.round(q * (sorted.length - 1)), 0, sorted.length - 1);
    return sorted[i];
  }

  function rgbToHsl(r, g, b) {
    const rn = r / 255;
    const gn = g / 255;
    const bn = b / 255;
    const max = Math.max(rn, gn, bn);
    const min = Math.min(rn, gn, bn);
    const l = (max + min) / 2;
    if (max === min) return { h: 0, s: 0, l };
    const d = max - min;
    const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    let h;
    if (max === rn) h = (gn - bn) / d + (gn < bn ? 6 : 0);
    else if (max === gn) h = (bn - rn) / d + 2;
    else h = (rn - gn) / d + 4;
    return { h: h * 60, s, l };
  }

  function hslToRgb(h, s, l) {
    const c = (1 - Math.abs(2 * l - 1)) * s;
    const hp = ((h % 360) + 360) % 360 / 60;
    const x = c * (1 - Math.abs((hp % 2) - 1));
    let r = 0;
    let g = 0;
    let b = 0;
    if (hp < 1) [r, g, b] = [c, x, 0];
    else if (hp < 2) [r, g, b] = [x, c, 0];
    else if (hp < 3) [r, g, b] = [0, c, x];
    else if (hp < 4) [r, g, b] = [0, x, c];
    else if (hp < 5) [r, g, b] = [x, 0, c];
    else [r, g, b] = [c, 0, x];
    const m = l - c / 2;
    return [Math.round((r + m) * 255), Math.round((g + m) * 255), Math.round((b + m) * 255)];
  }

  function loadImage(url) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.crossOrigin = "anonymous";
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error("图片加载失败"));
      img.src = url;
    });
  }

  function sampleFrom(source, width, height) {
    const canvas = document.createElement("canvas");
    canvas.width = SAMPLE_W;
    canvas.height = SAMPLE_H;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    const sw = width || source.width || source.videoWidth;
    const sh = height || source.height || source.videoHeight;
    ctx.drawImage(source, 0, 0, SAMPLE_W, SAMPLE_H);
    return ctx.getImageData(0, 0, SAMPLE_W, SAMPLE_H).data;
  }

  function collectRegion(data, pick, w, h) {
    const lums = [];
    let rs = 0;
    let gs = 0;
    let bs = 0;
    let count = 0;
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        if (!pick(x / w, y / h)) continue;
        const i = (y * w + x) * 4;
        if (data[i + 3] < 128) continue;
        const r = data[i];
        const g = data[i + 1];
        const b = data[i + 2];
        lums.push(luminance(r, g, b));
        rs += r;
        gs += g;
        bs += b;
        count += 1;
      }
    }
    if (!count) return null;
    lums.sort((a, b) => a - b);
    const mean = lums.reduce((a, b) => a + b, 0) / count;
    let variance = 0;
    for (const l of lums) variance += (l - mean) * (l - mean);
    variance /= count;
    return {
      p05: percentile(lums, 0.05),
      p25: percentile(lums, 0.25),
      p50: percentile(lums, 0.5),
      p75: percentile(lums, 0.75),
      p95: percentile(lums, 0.95),
      mean,
      std: Math.sqrt(variance),
      avg: [Math.round(rs / count), Math.round(gs / count), Math.round(bs / count)],
      count,
    };
  }

  function metricsFromPixels(data) {
    const lums = [];
    let rs = 0;
    let gs = 0;
    let bs = 0;
    let count = 0;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] < 128) continue;
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      lums.push(luminance(r, g, b));
      rs += r;
      gs += g;
      bs += b;
      count += 1;
    }
    if (!count) return null;
    lums.sort((a, b) => a - b);
    const mean = lums.reduce((a, b) => a + b, 0) / count;
    let variance = 0;
    for (const l of lums) variance += (l - mean) * (l - mean);
    variance /= count;
    return {
      p05: percentile(lums, 0.05),
      p25: percentile(lums, 0.25),
      p50: percentile(lums, 0.5),
      p75: percentile(lums, 0.75),
      p95: percentile(lums, 0.95),
      mean,
      std: Math.sqrt(variance),
      avg: [Math.round(rs / count), Math.round(gs / count), Math.round(bs / count)],
      count,
    };
  }

  function regionMetrics(data) {
    const all = metricsFromPixels(data);
    if (!all) return null;
    const w = SAMPLE_W;
    const h = SAMPLE_H;
    return {
      all,
      left: collectRegion(data, (x) => x < 0.2, w, h) || all,
      top: collectRegion(data, (x, y) => y < 0.09, w, h) || all,
      center: collectRegion(data, (x, y) => x >= 0.2 && y >= 0.09, w, h) || all,
    };
  }

  async function analyze(url) {
    const img = await loadImage(url);
    return regionMetrics(sampleFrom(img, img.naturalWidth, img.naturalHeight));
  }

  function analyzeCanvas(canvas) {
    if (!canvas || !canvas.width) return null;
    return regionMetrics(sampleFrom(canvas, canvas.width, canvas.height));
  }

  const LIGHT_FG = [244, 247, 250];
  const DARK_FG = [26, 30, 38];
  const LIGHT_PANEL = [250, 250, 252];
  const DARK_PANEL = [10, 12, 16];

  /**
   * 根据亮度分布推导一套 CSS 变量
   * @param {object} m metrics
   * @param {number} strength 0..1
   */
  function targets(m, strength) {
    if (!m) return null;
    const s = clamp(Number(strength), 0, 1);
    const useLight = m.p50 < 0.46;
    const fg = useLight ? LIGHT_FG : DARK_FG;
    const panel = useLight ? DARK_PANEL : LIGHT_PANEL;
    const fgLum = luminance(fg[0], fg[1], fg[2]);
    const panelLum = luminance(panel[0], panel[1], panel[2]);

    // 背景最不利的一侧：浅字最怕亮区，深字最怕暗区
    const worst = useLight ? m.p95 : m.p05;

    // 求达到 4.5:1 所需的最小衬底透明度
    let need = 0;
    for (let a = 0; a <= 0.92; a += 0.04) {
      const bg = worst * (1 - a) + panelLum * a;
      if (contrast(fgLum, bg) >= 5) {
        need = a;
        break;
      }
      need = a;
    }
    const alpha = clamp(need * (0.6 + 0.4 * s), 0, 0.9);

    // 背景太花时补一点暗角，减小极端区域
    const busy = m.std > 0.22 && m.p05 < 0.12 && m.p95 > 0.75;
    const autoScrim = busy ? 0.12 + 0.12 * s : 0;

    // 强调色：取平均色相，调整明度保证和壁纸中位亮度有对比
    const hsl = rgbToHsl(m.avg[0], m.avg[1], m.avg[2]);
    let accent = hsl.s < 0.12
      ? (useLight ? [245, 245, 248] : [30, 34, 42])
      : hslToRgb(hsl.h, clamp(hsl.s * 0.9, 0.45, 0.85), useLight ? 0.72 : 0.36);
    let accentLum = luminance(accent[0], accent[1], accent[2]);
    const midBg = m.p50;
    if (contrast(accentLum, midBg) < 3) {
      accent = hslToRgb(hsl.h, 0.7, useLight ? 0.82 : 0.3);
      accentLum = luminance(accent[0], accent[1], accent[2]);
    }
    if (contrast(accentLum, midBg) < 3) {
      accent = useLight ? [255, 255, 255] : [20, 24, 30];
    }

    const shadow = useLight
      ? "0 1px 2px rgba(0,0,0,.65), 0 0 6px rgba(0,0,0,.35)"
      : "0 1px 2px rgba(255,255,255,.75), 0 0 6px rgba(255,255,255,.45)";

    return {
      useLight,
      fg: `rgb(${fg[0]}, ${fg[1]}, ${fg[2]})`,
      fgSoft: `rgba(${fg[0]}, ${fg[1]}, ${fg[2]}, .72)`,
      panel: `rgba(${panel[0]}, ${panel[1]}, ${panel[2]}, ${alpha.toFixed(2)})`,
      panelHover: `rgba(${panel[0]}, ${panel[1]}, ${panel[2]}, ${clamp(alpha + 0.12, 0, 0.95).toFixed(2)})`,
      accent: `rgb(${accent[0]}, ${accent[1]}, ${accent[2]})`,
      shadow,
      autoScrim,
      alpha,
      contrast: contrast(fgLum, worst * (1 - alpha) + panelLum * alpha).toFixed(2),
    };
  }

  global.WPAdaptive = {
    analyze,
    analyzeCanvas,
    targets,
    contrast,
    luminance,
    _internal: { metricsFromPixels, regionMetrics },
  };
})(typeof window !== "undefined" ? window : globalThis);
