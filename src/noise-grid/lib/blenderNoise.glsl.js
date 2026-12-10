/**
 * Blender (Cycles / EEVEE) の Noise Texture（Hybrid Multifractal, 4D）の GLSL 版
 *
 * blenderNoise.js（JS 版）と同じ計算をシェーダーで行う。WebGL2（GLSL ES 3.00）が必要。
 * Three.js の ShaderMaterial はシェーダーを #version 300 es でコンパイルするので、そのまま使える。
 *
 * 提供する関数:
 *   float hybridMultiFractal4(vec4 p, float detail, float roughness, float lacunarity, float offset, float gain)
 *     p はすでに Scale を掛けた座標（Blender の Vector × Scale と W × Scale）
 *
 *   シェーダーの先頭で #define BN_MAX_ITER（= floor(detail) + 2）を指定すると、コンパイルが速くなる
 */
export const blenderNoiseGLSL = /* glsl */ `
/* ---------- ハッシュ（Bob Jenkins lookup3。Blender と同じもの） ---------- */

uint bn_rot(uint x, uint k) { return (x << k) | (x >> (32u - k)); }

void bn_final(inout uint a, inout uint b, inout uint c) {
  c ^= b; c -= bn_rot(b, 14u);
  a ^= c; a -= bn_rot(c, 11u);
  b ^= a; b -= bn_rot(a, 25u);
  c ^= b; c -= bn_rot(b, 16u);
  a ^= c; a -= bn_rot(c, 4u);
  b ^= a; b -= bn_rot(a, 14u);
  c ^= b; c -= bn_rot(b, 24u);
}

void bn_mix(inout uint a, inout uint b, inout uint c) {
  a -= c; a ^= bn_rot(c, 4u);  c += b;
  b -= a; b ^= bn_rot(a, 6u);  a += c;
  c -= b; c ^= bn_rot(b, 8u);  b += a;
  a -= c; a ^= bn_rot(c, 16u); c += b;
  b -= a; b ^= bn_rot(a, 19u); a += c;
  c -= b; c ^= bn_rot(b, 4u);  b += a;
}

uint bn_hash4(uint kx, uint ky, uint kz, uint kw) {
  uint a, b, c;
  a = b = c = 0xdeadbeefu + (4u << 2u) + 13u;
  a += kx;
  b += ky;
  c += kz;
  bn_mix(a, b, c);
  a += kw;
  bn_final(a, b, c);
  return c;
}

/* ---------- Perlin noise（4D） ---------- */

float bn_fade(float t) { return t * t * t * (t * (t * 6.0 - 15.0) + 10.0); }

float bn_grad4(uint hash, vec4 f) {
  uint h = hash & 31u;
  float u = h < 24u ? f.x : f.y;
  float v = h < 16u ? f.y : f.z;
  float s = h < 8u ? f.z : f.w;
  return ((h & 1u) != 0u ? -u : u) + ((h & 2u) != 0u ? -v : v) + ((h & 4u) != 0u ? -s : s);
}

float bn_perlin4(vec4 p) {
  vec4 fl = floor(p);
  vec4 f = p - fl;
  ivec4 i = ivec4(fl);
  uint X = uint(i.x), Y = uint(i.y), Z = uint(i.z), W = uint(i.w);
  vec4 u = vec4(bn_fade(f.x), bn_fade(f.y), bn_fade(f.z), bn_fade(f.w));

  float r[2];
  for (int l = 0; l < 2; l++) {
    uint wl = W + uint(l);
    float fw = f.w - float(l);
    float c000 = bn_grad4(bn_hash4(X,      Y,      Z,      wl), vec4(f.x,       f.y,       f.z,       fw));
    float c100 = bn_grad4(bn_hash4(X + 1u, Y,      Z,      wl), vec4(f.x - 1.0, f.y,       f.z,       fw));
    float c010 = bn_grad4(bn_hash4(X,      Y + 1u, Z,      wl), vec4(f.x,       f.y - 1.0, f.z,       fw));
    float c110 = bn_grad4(bn_hash4(X + 1u, Y + 1u, Z,      wl), vec4(f.x - 1.0, f.y - 1.0, f.z,       fw));
    float c001 = bn_grad4(bn_hash4(X,      Y,      Z + 1u, wl), vec4(f.x,       f.y,       f.z - 1.0, fw));
    float c101 = bn_grad4(bn_hash4(X + 1u, Y,      Z + 1u, wl), vec4(f.x - 1.0, f.y,       f.z - 1.0, fw));
    float c011 = bn_grad4(bn_hash4(X,      Y + 1u, Z + 1u, wl), vec4(f.x,       f.y - 1.0, f.z - 1.0, fw));
    float c111 = bn_grad4(bn_hash4(X + 1u, Y + 1u, Z + 1u, wl), vec4(f.x - 1.0, f.y - 1.0, f.z - 1.0, fw));
    r[l] = mix(
      mix(mix(c000, c100, u.x), mix(c010, c110, u.x), u.y),
      mix(mix(c001, c101, u.x), mix(c011, c111, u.x), u.y),
      u.z
    );
  }
  return mix(r[0], r[1], u.w);
}

/* ---------- 符号付きノイズ（Blender の snoise_4d） ---------- */

// C の fmod と同じ（GLSL の mod は負の数で結果が違うため）
vec4 bn_fmod(vec4 x, float y) { return x - y * trunc(x / y); }

float bn_snoise4(vec4 p) {
  // 巨大な座標で精度が落ちるのを防ぐ Blender の補正
  vec4 corr = 0.5 * step(1000000.0, abs(p));
  p = bn_fmod(p, 100000.0) + corr;
  return 0.8344 * bn_perlin4(p);
}

/* ---------- Hybrid Multifractal ---------- */

// ループの最大回数。Detail から決まる必要な回数（floor(detail) + 2）を、使う側が #define で指定する。
// 回数が少ないほどシェーダーのコンパイルが速くなる（GPU はループを展開してコンパイルするため）
#ifndef BN_MAX_ITER
#define BN_MAX_ITER 17
#endif

float hybridMultiFractal4(vec4 p, float detail, float roughness, float lacunarity, float offset, float gain) {
  detail = clamp(detail, 0.0, 15.0);
  roughness = max(roughness, 0.0);

  float pwr = 1.0;
  float value = 0.0;
  float weight = 1.0;
  int n = int(floor(detail));
  float rmd = detail - floor(detail);

  // 0〜n 回目は通常のオクターブ、n+1 回目は Detail の小数部分ぶんを混ぜるオクターブ
  // （ノイズを呼ぶ場所を1か所にして、コンパイル後のコードを小さくしている）
  for (int i = 0; i < BN_MAX_ITER; i++) {
    bool isRemainder = i > n;
    if (weight <= 0.001 || (isRemainder && rmd == 0.0)) break;
    if (weight > 1.0) weight = 1.0;
    float signal = (bn_snoise4(p) + offset) * pwr;
    if (isRemainder) {
      value += rmd * weight * signal;
      break;
    }
    pwr *= roughness;
    value += weight * signal;
    weight *= gain * signal;
    p *= lacunarity;
  }
  return value;
}
`;
