import * as THREE from 'three';
import { createNormalizedHybridMultiFractal } from './lib/blenderNoise.js';
import { blenderNoiseGLSL } from './lib/blenderNoise.glsl.js';
import { colorRampGLSL, toRampUniforms } from './lib/colorRamp.glsl.js';

/**
 * Noise Grid
 * 50×50 のグリッドの各頂点に小さな平面をインスタンスとして並べ、
 * Blender と同じ Hybrid Multifractal ノイズ → カラーランプでサイズと色を決める作品。
 * ノイズとカラーランプの計算はすべて GPU（頂点シェーダー）で行い、CPU は毎フレーム時刻を渡すだけ。
 *
 * 使い方:
 *   import { createNoiseGrid } from './noise-grid/noiseGrid.js';
 *   const grid = createNoiseGrid(document.querySelector('#hero'), { speed: 0.001 });
 *   grid.destroy(); // ページ遷移などで不要になったら
 *
 * 詳しくは README.md を参照。
 */

/** 初期設定（オプションで部分的に上書きできる） */
export const defaultOptions = {
  background: '#ffffff',

  // ベースのグリッド（この頂点の位置にインスタンスを置く）
  grid: {
    size: 10,        // 一辺の長さ
    resolution: 50,  // 一辺の頂点数（50 → 50×50 = 2500 個）
  },

  // インスタンス（小さな平面）の一辺の長さ。サイズのランプの値 1 のときこの大きさになる
  instanceSize: 0.42,

  // アニメーションの速さ（ノイズの W = 経過ミリ秒 × speed）
  speed: 0.002,

  // Blender の Noise Texture（Type: Hybrid Multifractal, 4D）と同じパラメータ
  noise: { scale: 0.2, detail: 2, roughness: 1, lacunarity: 1, offset: 0, gain: 0 },

  // ノイズの座標をずらす（Blender で Vector や W をずらすのと同じ）。
  // 複数の作品を並べるとき、作品ごとに w を変えると別の模様になる（例: 0, 100, 200, 300）
  noiseOffset: { x: 0, y: 0, z: 0, w: 0 },

  // 正規化の範囲 [min, max]。null なら起動時に自動推定（毎回わずかに変わる）
  noiseRange: null,

  // ノイズの値（0〜1）→ インスタンスのサイズ
  scaleRamp: {
    stops: [
      { position: 0.4, value: 0 },
      { position: 0.55, value: 0.2 },
      { position: 0.7, value: 1.0 },
    ],
    interpolation: 'linear',
  },

  // ノイズの値（0〜1）→ インスタンスの色
  colorRamp: {
    stops: [
      { position: 0.5, value: '#ffffff' },
      { position: 0.6, value: '#000000' },
      { position: 1, value: '#000000' },
    ],
    interpolation: 'linear',
  },

  // グリッドを canvas にどう収めるか（平行投影）
  //   'cover'  : 隙間なく埋める。canvas の縦横比によって、上下か左右のグリッドが切れる
  //   'contain': グリッド全体を収める。縦横比によって、上下か左右に余白ができる
  fit: 'cover',

  maxPixelRatio: 2,           // 高解像度ディスプレイでの描画倍率の上限（重いときは 1 に）
  pauseWhenOffscreen: true,   // 画面外にあるときはアニメーションを止める
  respectReducedMotion: true, // OS の「視差効果を減らす」設定がオンなら静止画にする
};

/**
 * @param {HTMLElement} container 描画先の要素。この要素の大きさに合わせて描画される（高さが必要）
 * @param {object} options defaultOptions の一部を上書きする
 */
export function createNoiseGrid(container, options = {}) {
  if (!(container instanceof HTMLElement)) {
    throw new Error('createNoiseGrid: 描画先の要素（container）が見つかりません');
  }
  const o = mergeOptions(defaultOptions, options);
  if (o.fit !== 'cover' && o.fit !== 'contain') {
    throw new Error(`createNoiseGrid: fit '${o.fit}' は使えません（'cover' | 'contain'）`);
  }

  /* ---------- シーン ---------- */

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(o.background);

  // 平行投影：遠近がつかず、インスタンスは画面のどこでも同じ大きさに見える。
  // 見える範囲（left / right / top / bottom）は resize() で canvas の縦横比に合わせて決める
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 100);
  camera.position.z = 10;

  const renderer = new THREE.WebGLRenderer();
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, o.maxPixelRatio));
  const canvas = renderer.domElement;
  canvas.style.display = 'block';
  canvas.style.width = '100%';
  canvas.style.height = '100%';
  container.prepend(canvas); // 先頭に入れて、コンテナ内の文字などが canvas の上に重なるようにする

  /* ---------- グリッドとインスタンス ---------- */

  const seg = o.grid.resolution - 1;
  // グリッドの点はマスの中心なので、両端に半マスずつ足した範囲がマス目で敷き詰められる範囲になる
  const extent = o.grid.size + o.grid.size / seg;
  const baseGeometry = new THREE.PlaneGeometry(o.grid.size, o.grid.size, seg, seg);
  const points = baseGeometry.attributes.position.array.slice(); // 頂点の座標だけ使う
  const count = baseGeometry.attributes.position.count;
  baseGeometry.dispose();

  // 小さな平面1枚を、グリッドの点の数だけインスタンスとして描く。
  // 各インスタンスの位置（グリッドの点）は aPoint 属性で渡し、サイズと色はシェーダーで決める
  const instanceGeometry = new THREE.InstancedBufferGeometry();
  instanceGeometry.copy(new THREE.PlaneGeometry(o.instanceSize, o.instanceSize));
  instanceGeometry.instanceCount = count;
  instanceGeometry.setAttribute('aPoint', new THREE.InstancedBufferAttribute(points, 3));

  /* ---------- ノイズとカラーランプ（シェーダー） ---------- */

  // 正規化の範囲は、JS 版のノイズ（GPU 版と同じ計算）で起動時に1回だけ推定する
  const noiseParams = { ...defaultOptions.noise, ...o.noise };
  const range = o.noiseRange ?? (() => {
    const n = createNormalizedHybridMultiFractal({ ...noiseParams, w: 0 });
    return [n.min, n.max];
  })();

  const scaleRamp = toRampUniforms(o.scaleRamp.stops, o.scaleRamp.interpolation);
  const colorRamp = toRampUniforms(o.colorRamp.stops, o.colorRamp.interpolation);
  const off = { ...defaultOptions.noiseOffset, ...o.noiseOffset };

  const material = new THREE.ShaderMaterial({
    // ノイズのループ回数を Detail から決まる必要な回数に固定して、シェーダーのコンパイルを速くする
    defines: { BN_MAX_ITER: Math.floor(Math.min(Math.max(noiseParams.detail, 0), 15)) + 2 },
    uniforms: {
      uTime: { value: 0 },
      uNoiseOffset: { value: new THREE.Vector4(off.x, off.y, off.z, off.w) },
      uScale: { value: noiseParams.scale },
      uDetail: { value: noiseParams.detail },
      uRoughness: { value: noiseParams.roughness },
      uLacunarity: { value: noiseParams.lacunarity },
      uOffset: { value: noiseParams.offset },
      uGain: { value: noiseParams.gain },
      uRange: { value: new THREE.Vector2(range[0], range[1]) },
      uScalePos: { value: scaleRamp.pos },
      uScaleVal: { value: scaleRamp.val },
      uScaleCount: { value: scaleRamp.count },
      uScaleInterp: { value: scaleRamp.interp },
      uColorPos: { value: colorRamp.pos },
      uColorVal: { value: colorRamp.val },
      uColorCount: { value: colorRamp.count },
      uColorInterp: { value: colorRamp.interp },
    },
    vertexShader: /* glsl */ `
      attribute vec3 aPoint; // このインスタンスのグリッドの点

      uniform float uTime;
      uniform vec4 uNoiseOffset;
      uniform float uScale, uDetail, uRoughness, uLacunarity, uOffset, uGain;
      uniform vec2 uRange;

      ${colorRampGLSL}
      uniform float uScalePos[RAMP_MAX_STOPS];
      uniform float uScaleVal[RAMP_MAX_STOPS];
      uniform int uScaleCount, uScaleInterp;
      uniform float uColorPos[RAMP_MAX_STOPS];
      uniform vec3 uColorVal[RAMP_MAX_STOPS];
      uniform int uColorCount, uColorInterp;

      ${blenderNoiseGLSL}

      varying vec3 vColor;

      void main() {
        // Blender の Noise Texture（4D）と同じ：(Vector, W) に Scale を掛けてからノイズを取る
        vec4 p = vec4(aPoint + uNoiseOffset.xyz, uTime + uNoiseOffset.w) * uScale;
        float raw = hybridMultiFractal4(p, uDetail, uRoughness, uLacunarity, uOffset, uGain);
        float v = clamp((raw - uRange.x) / (uRange.y - uRange.x), 0.0, 1.0); // 0〜1 に正規化

        float s = rampFloat(v, uScalePos, uScaleVal, uScaleCount, uScaleInterp); // ランプで補正した値をサイズに
        vColor = rampColor(v, uColorPos, uColorVal, uColorCount, uColorInterp);

        vec3 transformed = vec3(position.xy * s, position.z) + aPoint;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(transformed, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec3 vColor;

      void main() {
        gl_FragColor = vec4(vColor, 1.0);
        #include <colorspace_fragment>
      }
    `,
  });

  const instances = new THREE.Mesh(instanceGeometry, material);
  instances.frustumCulled = false; // 位置はシェーダーで決めるので、Three.js の画面外判定は使わない
  scene.add(instances);

  /* ---------- 描画 ---------- */

  let lastTime = 0;
  function renderFrame(time = lastTime) {
    lastTime = time;
    material.uniforms.uTime.value = time * o.speed; // CPU がするのはこれだけ
    renderer.render(scene, camera);
  }

  /* ---------- 再生・停止 ---------- */

  const reducedMotion =
    o.respectReducedMotion && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  let running = false;
  let destroyed = false;
  let compiled = false;

  function start() {
    if (running || destroyed || reducedMotion || !compiled) return;
    running = true;
    renderer.setAnimationLoop(renderFrame);
  }

  function stop() {
    running = false;
    renderer.setAnimationLoop(null);
  }

  /* ---------- サイズ変更 ---------- */

  function resize() {
    const w = container.clientWidth;
    const h = container.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h, false); // false: canvas の CSS サイズは 100% のまま
    fitCamera(w / h);
    if (!running) renderFrame(); // 止まっているときも、サイズが変わったら描き直す
  }

  // 平行投影カメラの見える範囲を、グリッド（extent × extent の正方形）と canvas の縦横比から決める
  function fitCamera(aspect) {
    const half = extent / 2;
    // cover は短い辺、contain は長い辺をグリッドの幅に合わせる
    const matchWidth = o.fit === 'contain' ? aspect < 1 : aspect >= 1;
    const halfW = matchWidth ? half : half * aspect;
    const halfH = matchWidth ? half / aspect : half;
    camera.left = -halfW;
    camera.right = halfW;
    camera.top = halfH;
    camera.bottom = -halfH;
    camera.updateProjectionMatrix();
  }

  const resizeObserver = new ResizeObserver(resize);
  let intersectionObserver = null;

  // シェーダーのコンパイルを非同期で済ませてから描画を始める（コンパイル中もページが固まらない）
  const ready = renderer.compileAsync(scene, camera).then(() => {
    if (destroyed) return;
    compiled = true;
    resizeObserver.observe(container);
    resize();
    if (o.pauseWhenOffscreen) {
      intersectionObserver = new IntersectionObserver(([entry]) => {
        entry.isIntersecting ? start() : stop();
      });
      intersectionObserver.observe(container);
    } else {
      start();
    }
  });

  /* ---------- 後片付け ---------- */

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    stop();
    resizeObserver.disconnect();
    intersectionObserver?.disconnect();
    instanceGeometry.dispose();
    material.dispose();
    renderer.dispose();
    renderer.forceContextLoss(); // ブラウザが同時に持てる WebGL コンテキスト数には上限があるため解放する
    canvas.remove();
  }

  return { start, stop, destroy, ready, renderer, scene, camera };
}

/* ---------- オプションの統合（1階層下のオブジェクトまで部分的に上書きできる） ---------- */

function mergeOptions(defaults, overrides) {
  const result = { ...defaults };
  for (const [key, value] of Object.entries(overrides)) {
    const base = defaults[key];
    result[key] = isPlainObject(base) && isPlainObject(value) ? { ...base, ...value } : value;
  }
  return result;
}

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}
