import * as THREE from 'three';

/**
 * カラーランプ（colorRamp.js）の GLSL 版
 *
 * ストップは uniform の配列で渡す。toRampUniforms() で JS のストップ定義から uniform を作れる。
 *
 * 提供する関数:
 *   float rampFloat(float t, float pos[RAMP_MAX_STOPS], float val[RAMP_MAX_STOPS], int count, int interp)
 *   vec3  rampColor(float t, float pos[RAMP_MAX_STOPS], vec3  val[RAMP_MAX_STOPS], int count, int interp)
 */

export const RAMP_MAX_STOPS = 16;

const INTERPOLATION = { linear: 0, ease: 1, constant: 2 };

export const colorRampGLSL = /* glsl */ `
#define RAMP_MAX_STOPS ${RAMP_MAX_STOPS}

// t を挟む2つのストップの番号 ia, ib と、その間の補間係数 f を求める（範囲外は端のストップ）
void rampLocate(float t, float pos[RAMP_MAX_STOPS], int count, int interp, out int ia, out int ib, out float f) {
  ia = 0; ib = 0; f = 0.0;
  if (t <= pos[0]) return;
  if (t >= pos[count - 1]) { ia = count - 1; ib = count - 1; return; }

  for (int i = 0; i < RAMP_MAX_STOPS - 1; i++) {
    if (i + 1 >= count) break;
    if (t < pos[i + 1]) {
      ia = i;
      ib = i + 1;
      f = (t - pos[i]) / (pos[i + 1] - pos[i]);
      break;
    }
  }
  if (interp == 2) f = 0.0;                          // constant
  else if (interp == 1) f = f * f * (3.0 - 2.0 * f); // ease
}

float rampFloat(float t, float pos[RAMP_MAX_STOPS], float val[RAMP_MAX_STOPS], int count, int interp) {
  int ia, ib; float f;
  rampLocate(t, pos, count, interp, ia, ib, f);
  return mix(val[ia], val[ib], f);
}

vec3 rampColor(float t, float pos[RAMP_MAX_STOPS], vec3 val[RAMP_MAX_STOPS], int count, int interp) {
  int ia, ib; float f;
  rampLocate(t, pos, count, interp, ia, ib, f);
  return mix(val[ia], val[ib], f);
}
`;

/**
 * JS のストップ定義（colorRamp.js と同じ形式）から、シェーダーに渡す uniform を作る
 * @param {{ position: number, value: number | string | THREE.Color }[]} stops
 * @param {'linear' | 'ease' | 'constant'} interpolation
 * @returns {{ pos: number[], val: number[] | THREE.Color[], count: number, interp: number }}
 */
export function toRampUniforms(stops, interpolation = 'linear') {
  if (!stops.length) throw new Error('カラーランプ: ストップが1つ以上必要です');
  if (stops.length > RAMP_MAX_STOPS) {
    throw new Error(`カラーランプ: ストップは ${RAMP_MAX_STOPS} 個までです`);
  }
  if (!(interpolation in INTERPOLATION)) {
    throw new Error(`カラーランプ: interpolation '${interpolation}' は使えません（'linear' | 'ease' | 'constant'）`);
  }

  const sorted = [...stops].sort((a, b) => a.position - b.position);
  const isNumber = typeof sorted[0].value === 'number';
  if (sorted.some((s) => (typeof s.value === 'number') !== isNumber)) {
    throw new Error('カラーランプ: 数値と色のストップは混ぜられません');
  }

  // 配列の長さは固定（RAMP_MAX_STOPS）。使わない分は最後のストップで埋める
  const pos = [];
  const val = [];
  for (let i = 0; i < RAMP_MAX_STOPS; i++) {
    const s = sorted[Math.min(i, sorted.length - 1)];
    pos.push(s.position);
    // THREE.Color はリニアの値を持つので、シェーダーではリニアで補間される（Blender の RGB モードと同じ）
    val.push(isNumber ? s.value : new THREE.Color(s.value));
  }
  return { pos, val, count: sorted.length, interp: INTERPOLATION[interpolation] };
}
