/**
 * Blender (Cycles / EEVEE) の Noise Texture を JavaScript に移植したもの
 *
 * Blender 4.1 以降、Musgrave Texture は Noise Texture に統合され、
 * Noise Texture の「Type」で Hybrid Multifractal を選ぶ形になっています。
 * このファイルはその実装（intern/cycles/kernel/svm/fractal_noise.h など）と同じ計算をします。
 *
 * 使い方:
 *   import { hybridMultiFractal } from './blenderNoise.js';
 *
 *   // Blender の Noise Texture ノードと同じパラメータ（初期値も同じ）
 *   const v = hybridMultiFractal([x, y, z], {
 *     scale: 5, detail: 2, roughness: 0.5, lacunarity: 2, offset: 0, gain: 1,
 *   });
 *
 *   // 4D（ノードの Dimensions = 4D と W 入力）。W を時間にするとアニメーションできる
 *   const v4 = hybridMultiFractal([x, y, z], { w: time });
 *
 * 補足:
 *   - 戻り値は Noise Texture ノードの Fac 出力と同じで、0〜1 に正規化されていない
 *     （Normalize は fBM 専用のオプションなので、Hybrid Multifractal には効かない）
 *   - 入力座標は Blender 側の Vector 入力（Texture Coordinate の Object / UV など）に相当する
 *   - Distortion は 0 の場合のみ対応
 */

/* ---------------- ハッシュ（Bob Jenkins lookup3。Blender と同じもの） ---------------- */

const rot = (x, k) => ((x << k) | (x >>> (32 - k))) >>> 0;

function finalMix(a, b, c) {
  c ^= b; c = (c - rot(b, 14)) >>> 0;
  a ^= c; a = (a - rot(c, 11)) >>> 0;
  b ^= a; b = (b - rot(a, 25)) >>> 0;
  c ^= b; c = (c - rot(b, 16)) >>> 0;
  a ^= c; a = (a - rot(c, 4)) >>> 0;
  b ^= a; b = (b - rot(a, 14)) >>> 0;
  c ^= b; c = (c - rot(b, 24)) >>> 0;
  return [a, b, c];
}

function mix(a, b, c) {
  a = (a - c) >>> 0; a ^= rot(c, 4);  c = (c + b) >>> 0;
  b = (b - a) >>> 0; b ^= rot(a, 6);  a = (a + c) >>> 0;
  c = (c - b) >>> 0; c ^= rot(b, 8);  b = (b + a) >>> 0;
  a = (a - c) >>> 0; a ^= rot(c, 16); c = (c + b) >>> 0;
  b = (b - a) >>> 0; b ^= rot(a, 19); a = (a + c) >>> 0;
  c = (c - b) >>> 0; c ^= rot(b, 4);  b = (b + a) >>> 0;
  return [a >>> 0, b >>> 0, c >>> 0];
}

function hashUint3(kx, ky, kz) {
  let a, b, c;
  a = b = c = (0xdeadbeef + (3 << 2) + 13) >>> 0;
  c = (c + kz) >>> 0;
  b = (b + ky) >>> 0;
  a = (a + kx) >>> 0;
  return finalMix(a, b, c)[2];
}

function hashUint4(kx, ky, kz, kw) {
  let a, b, c;
  a = b = c = (0xdeadbeef + (4 << 2) + 13) >>> 0;
  a = (a + kx) >>> 0;
  b = (b + ky) >>> 0;
  c = (c + kz) >>> 0;
  [a, b, c] = mix(a, b, c);
  a = (a + kw) >>> 0;
  return finalMix(a, b, c)[2];
}

/* ---------------- Perlin noise ---------------- */

const fade = (t) => t * t * t * (t * (t * 6 - 15) + 10);
const lerp = (a, b, t) => (1 - t) * a + t * b;

function grad3(hash, x, y, z) {
  const h = hash & 15;
  const u = h < 8 ? x : y;
  const vt = h < 4 ? y : (h === 12 || h === 14) ? x : z;
  return ((h & 1) ? -u : u) + ((h & 2) ? -vt : vt);
}

function grad4(hash, x, y, z, w) {
  const h = hash & 31;
  const u = h < 24 ? x : y;
  const v = h < 16 ? y : z;
  const s = h < 8 ? z : w;
  return ((h & 1) ? -u : u) + ((h & 2) ? -v : v) + ((h & 4) ? -s : s);
}

function perlin3(x, y, z) {
  const X = Math.floor(x), Y = Math.floor(y), Z = Math.floor(z);
  const fx = x - X, fy = y - Y, fz = z - Z;
  const u = fade(fx), v = fade(fy), w = fade(fz);
  const h = (i, j, k) => hashUint3((X + i) >>> 0, (Y + j) >>> 0, (Z + k) >>> 0);

  const x00 = lerp(grad3(h(0, 0, 0), fx, fy, fz),         grad3(h(1, 0, 0), fx - 1, fy, fz), u);
  const x10 = lerp(grad3(h(0, 1, 0), fx, fy - 1, fz),     grad3(h(1, 1, 0), fx - 1, fy - 1, fz), u);
  const x01 = lerp(grad3(h(0, 0, 1), fx, fy, fz - 1),     grad3(h(1, 0, 1), fx - 1, fy, fz - 1), u);
  const x11 = lerp(grad3(h(0, 1, 1), fx, fy - 1, fz - 1), grad3(h(1, 1, 1), fx - 1, fy - 1, fz - 1), u);
  return lerp(lerp(x00, x10, v), lerp(x01, x11, v), w);
}

function perlin4(x, y, z, w) {
  const X = Math.floor(x), Y = Math.floor(y), Z = Math.floor(z), W = Math.floor(w);
  const fx = x - X, fy = y - Y, fz = z - Z, fw = w - W;
  const u = fade(fx), v = fade(fy), t = fade(fz), s = fade(fw);

  const g = (i, j, k, l) =>
    grad4(
      hashUint4((X + i) >>> 0, (Y + j) >>> 0, (Z + k) >>> 0, (W + l) >>> 0),
      fx - i, fy - j, fz - k, fw - l
    );
  const tri = (l) =>
    lerp(
      lerp(lerp(g(0, 0, 0, l), g(1, 0, 0, l), u), lerp(g(0, 1, 0, l), g(1, 1, 0, l), u), v),
      lerp(lerp(g(0, 0, 1, l), g(1, 0, 1, l), u), lerp(g(0, 1, 1, l), g(1, 1, 1, l), u), v),
      t
    );
  return lerp(tri(0), tri(1), s);
}

/* ---------------- 符号付きノイズ（Blender の snoise_3d / snoise_4d） ---------------- */

// 巨大な座標で精度が落ちるのを防ぐ Blender の補正
function precisionCorrect(p) {
  const corr = Math.abs(p) >= 1000000 ? 0.5 : 0;
  return (p % 100000) + corr;
}

function snoise3(x, y, z) {
  return 0.982 * perlin3(precisionCorrect(x), precisionCorrect(y), precisionCorrect(z));
}

function snoise4(x, y, z, w) {
  return 0.8344 * perlin4(precisionCorrect(x), precisionCorrect(y), precisionCorrect(z), precisionCorrect(w));
}

/* ---------------- Hybrid Multifractal ---------------- */

/**
 * Blender の Noise Texture（Type: Hybrid Multifractal）と同じ値を返す
 * @param {number[]} vector [x, y, z]：ノードの Vector 入力
 * @param {object}   params ノードと同じ名前のパラメータ。w を渡すと 4D になる
 */
export function hybridMultiFractal(vector, {
  scale = 5,
  detail = 2,
  roughness = 0.5,
  lacunarity = 2,
  offset = 0,
  gain = 1,
  w = undefined,
} = {}) {
  detail = Math.min(Math.max(detail, 0), 15);
  roughness = Math.max(roughness, 0);

  let px = vector[0] * scale;
  let py = vector[1] * scale;
  let pz = (vector[2] ?? 0) * scale;
  let pw = w === undefined ? 0 : w * scale;
  const noise = w === undefined
    ? () => snoise3(px, py, pz)
    : () => snoise4(px, py, pz, pw);

  let pwr = 1;
  let value = 0;
  let weight = 1;

  const n = Math.floor(detail);
  for (let i = 0; weight > 0.001 && i <= n; i++) {
    if (weight > 1) weight = 1;
    const signal = (noise() + offset) * pwr;
    pwr *= roughness;
    value += weight * signal;
    weight *= gain * signal;
    px *= lacunarity; py *= lacunarity; pz *= lacunarity; pw *= lacunarity;
  }

  // Detail の小数部分ぶん、次のオクターブを混ぜる
  const rmd = detail - n;
  if (rmd !== 0 && weight > 0.001) {
    if (weight > 1) weight = 1;
    const signal = (noise() + offset) * pwr;
    value += rmd * weight * signal;
  }

  return value;
}

/**
 * 0〜1 に正規化した Hybrid Multifractal を返す関数を作る
 *
 * 出力範囲はパラメータによって変わるため、作成時にランダムサンプリングで
 * 最小値・最大値を推定し、その範囲で 0〜1 に変換する（範囲外は clamp）。
 *
 * 使い方:
 *   const noise = createNormalizedHybridMultiFractal({ scale: 0.5, detail: 2, w: 0 });
 *   const v = noise([x, y, z]);      // 0〜1
 *   const v4 = noise([x, y, z], t);  // 4D のとき、第2引数で W を変えられる
 *   noise.min, noise.max             // 推定した元の範囲
 *
 * @param params  hybridMultiFractal と同じパラメータ。w を指定すると 4D になる
 * @param options.range   [min, max] を自分で指定したい場合（サンプリングしない）
 * @param options.samples サンプリング数（初期値 20000）
 */
export function createNormalizedHybridMultiFractal(params = {}, { range, samples = 20000 } = {}) {
  const is4D = params.w !== undefined;
  const opts = { ...params };

  let min, max;
  if (range) {
    [min, max] = range;
  } else {
    // ノイズは場所によらず同じ統計的性質を持つので、広い範囲からランダムに拾う
    min = Infinity;
    max = -Infinity;
    const spread = 1000;
    for (let i = 0; i < samples; i++) {
      if (is4D) opts.w = (Math.random() - 0.5) * spread;
      const v = hybridMultiFractal(
        [(Math.random() - 0.5) * spread, (Math.random() - 0.5) * spread, (Math.random() - 0.5) * spread],
        opts
      );
      if (v < min) min = v;
      if (v > max) max = v;
    }
    opts.w = params.w;
  }
  const span = max - min || 1;

  function noise(vector, w = params.w) {
    if (is4D) opts.w = w;
    const v = (hybridMultiFractal(vector, opts) - min) / span;
    return v < 0 ? 0 : v > 1 ? 1 : v;
  }
  noise.min = min;
  noise.max = max;
  return noise;
}
