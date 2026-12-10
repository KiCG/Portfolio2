# Noise Grid

50×50 のグリッドの各頂点に小さな平面を並べ、Blender と同じ Hybrid Multifractal ノイズとカラーランプで、平面のサイズと色をアニメーションさせる作品です。作品の上に重ねた文字は、黒い部分の上では白、白い部分の上では黒に反転します。

ノイズとカラーランプの計算はすべて GPU（頂点シェーダー）で行っています。CPU は毎フレーム時刻を1つ渡すだけなので、1ページに複数並べても軽く動きます。WebGL2 が必要です（現在の主要ブラウザはすべて対応しています）。

## ファイル

```
noise-grid/
├── noiseGrid.js        作品本体（createNoiseGrid を export）
├── noise-grid.css      コンテナと、重ねる文字のスタイル
└── lib/
    ├── blenderNoise.glsl.js  Blender の Noise Texture（Hybrid Multifractal, 4D）の GLSL 版
    ├── colorRamp.glsl.js     Blender の ColorRamp と同じ考え方のマッピング（GLSL 版）
    └── blenderNoise.js       同じノイズの JS 版。起動時に正規化の範囲を推定するのに使う
```

## 別のページへの移植手順

1. `noise-grid/` フォルダをそのままコピーする
2. `three` をインストールする：`npm i three`
3. HTML に CSS を読み込み、作品を入れる要素を置く

```html
<link rel="stylesheet" href="/noise-grid/noise-grid.css">

<div id="hero" class="noise-grid" style="height: 600px">
  <div class="noise-grid__overlay">好きな文字</div>  <!-- 不要なら消してよい -->
</div>
```

4. JS から呼び出す

```js
import { createNoiseGrid } from './noise-grid/noiseGrid.js';

const grid = createNoiseGrid(document.getElementById('hero'));
```

- **コンテナには高さが必要です。** 作品はコンテナの大きさに合わせて描画されます。コンテナの大きさが変わったときも自動で追従します。
- **正方形の枠にぴったり収めたい場合**は、`noise-grid--square` クラスを足して幅だけ指定します。グリッドを収める範囲も正方形なので、切れも余白もなく収まります。

```html
<div id="hero" class="noise-grid noise-grid--square" style="width: 600px">…</div>
```

- 文字の大きさやフォントは、ページ側の CSS で `.noise-grid__overlay` に指定してください。

### バンドラーを使わないページ（CDN）の場合

`three` を import map で読み込めば、そのまま動きます。

```html
<script type="importmap">
  { "imports": {
      "three": "https://cdn.jsdelivr.net/npm/three@0.187.0/build/three.module.js"
  } }
</script>
<script type="module" src="./main.js"></script>
```

## オプション

指定した項目だけが上書きされ、それ以外は初期設定（`noiseGrid.js` の `defaultOptions`）のままになります。`noise` や `grid` のようなオブジェクトも、中の一部だけを指定できます。

```js
createNoiseGrid(el, {
  speed: 0.001,
  noise: { scale: 0.3 },  // scale 以外の noise のパラメータは初期設定のまま
  colorRamp: {
    stops: [
      { position: 0.5, value: '#ffffff' },
      { position: 0.6, value: '#ff3300' },
    ],
  },
});
```

| オプション | 初期値 | 内容 |
|---|---|---|
| `background` | `'#ffffff'` | 背景色 |
| `grid.size` / `grid.resolution` | `10` / `50` | グリッドの一辺の長さ / 一辺の頂点数 |
| `instanceSize` | `0.42` | インスタンスの一辺の長さ（サイズのランプの値が 1 のとき） |
| `speed` | `0.002` | アニメーションの速さ |
| `noise` | `scale: 0.2` ほか | Blender の Noise Texture と同じパラメータ（`scale`, `detail`, `roughness`, `lacunarity`, `offset`, `gain`） |
| `noiseOffset` | `{ x: 0, y: 0, z: 0, w: 0 }` | ノイズの座標をずらす（Blender で Vector や W をずらすのと同じ）。複数並べるときは、作品ごとに `w` を変えると別の模様になる |
| `noiseRange` | `null` | 正規化の範囲 `[min, max]`。`null` なら起動時に自動推定する（毎回わずかに変わる） |
| `scaleRamp` | 3 ストップ | ノイズ値（0〜1）→ サイズ。`{ stops, interpolation }` |
| `colorRamp` | 白 → 黒 | ノイズ値（0〜1）→ 色。`{ stops, interpolation }` |
| `fit` | `'cover'` | グリッドの収め方。`'cover'`：隙間なく埋める（縦横比によって上下か左右が切れる）/ `'contain'`：全体を収める（余白ができる） |
| `maxPixelRatio` | `2` | 高解像度ディスプレイでの描画倍率の上限。重いときは `1` にする |
| `pauseWhenOffscreen` | `true` | 画面外にあるときはアニメーションを止める |
| `respectReducedMotion` | `true` | OS の「視差効果を減らす」設定がオンなら静止画にする |

`interpolation` は `'linear'` / `'ease'` / `'constant'` から選べます。ランプのストップは 16 個までです。

## 戻り値

```js
const grid = createNoiseGrid(el);

grid.stop();     // 一時停止
grid.start();    // 再開
grid.destroy();  // 停止して、canvas と GPU のリソースを解放する
grid.ready;      // シェーダーのコンパイルが終わり、描画が始まると解決する Promise
grid.renderer;   // THREE.WebGLRenderer
grid.scene;      // THREE.Scene
grid.camera;     // THREE.OrthographicCamera（平行投影）
```

React や Vue、ページ遷移のあるサイトでは、作品を表示しているコンポーネントが消えるときに必ず `destroy()` を呼んでください。ブラウザが同時に持てる WebGL コンテキストの数には上限（16 前後）があるので、解放しないままページを行き来すると、そのうち描画されなくなります。

```js
// React の例
useEffect(() => {
  const grid = createNoiseGrid(ref.current);
  return () => grid.destroy();
}, []);
```

## 複数並べる

```html
<div class="works">
  <div class="noise-grid noise-grid--square"><div class="noise-grid__overlay">Work 01</div></div>
  <div class="noise-grid noise-grid--square"><div class="noise-grid__overlay">Work 02</div></div>
  <div class="noise-grid noise-grid--square"><div class="noise-grid__overlay">Work 03</div></div>
  <div class="noise-grid noise-grid--square"><div class="noise-grid__overlay">Work 04</div></div>
</div>
```

```js
document.querySelectorAll('.works .noise-grid').forEach((el, i) => {
  createNoiseGrid(el, { noiseOffset: { w: i * 100 } }); // 作品ごとに別の模様にする
});
```

## 文字色の反転について

`.noise-grid__overlay` は、白い文字を `mix-blend-mode: difference` で合成しています。文字色は CSS 変数 `--noise-grid-fg` で変えられますが、反転させるには白（初期値）のままにしてください。

ページ側の `--fg` などの変数と衝突しないよう、専用の名前にしています。また `.noise-grid` に `isolation: isolate` を指定しているので、反転はこの作品の canvas との間だけで行われ、ページのほかの部分には影響しません。

## 注意

- 作品を作るたびに、シェーダーのコンパイルが行われます（Apple M2 で初回の描画まで約 0.1 秒）。`noise.detail` を大きくするほどコンパイルが重くなるので、必要以上に上げないでください。
- コンパイルは非同期で行うので、コンパイル中もページは固まりません。そのあいだ canvas は空のままです。表示を待つ処理が必要な場合は `await grid.ready` を使ってください。
- 文字は、コンテナの中央（= 平面の中心）に配置されます。これは、カメラが原点を正面から見ている前提です。
