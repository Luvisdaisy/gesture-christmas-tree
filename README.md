# 光影圣诞树 · Gallery Christmas Tree

## 简介

45,000 个发光粒子组成的 3D 圣诞树，树身周围环绕你上传的照片，用手势控制：

- **张开五指**：照片环绕树身，场景缓缓自转；
- **握拳**：照片落到正对镜头的水平画廊自动轮播，粒子散成星云；
- **只伸食指**：聚焦离镜头最近的那张照片，张掌或握拳退出。

## 分享海报

选择 1 到 10 张照片（每张最多 20 MB），点「生成海报」预览。可修改昵称或重选照片，改动同步到树上。下载的 PNG 为 1080 × 1920，支持文件分享的浏览器还会显示「系统分享」。

照片和海报仅在本机处理。二维码只编码当前站点首页，扫码后可制作自己的树。实际分享前请在对方可访问的站点生成海报，本地预览地址只适合测试。

## 快速开始

```bash
npm install
npm run dev      # http://localhost:4321
npm run build    # 生产构建（纯静态，产物在 dist/）
npm run preview  # 本地预览构建产物
```

## 技术栈

Astro（静态壳 + 单页）· React 19 island · react-three-fiber / three.js · MediaPipe Tasks Vision。
页面完全是客户端渲染的 3D 场景，Astro 只负责产出首字节就有内容的 HTML 外壳，
因此整站构建产物是纯静态文件，可以直接丢到任意 CDN。

## 目录结构

```
src/
  pages/index.astro         # 唯一页面：静态加载屏 / OG / 字体预加载 + client:only 挂载场景
  styles/globals.css        # Tailwind 入口 + @font-face + 加载屏样式
  components/
    ChristmasTreeScene.tsx  # Canvas、相机、SceneMotion（状态机/自转）、Bloom、LOD 降级、HUD
    ParticleTree.tsx        # 45k 粒子 + 自定义 ShaderMaterial（uScatter / uDim）
    PhotoCards.tsx          # 照片卡片：环绕 ↔ 画廊、billboard、聚焦、边缘羽化
    HandTracker.tsx         # 无 UI 挂载点：把手势引擎接到 bus
    GestureOverlay.tsx      # 引导浮层、上传、摄像头预览、极简 HUD
    PosterDialog.tsx        # 海报预览、重选、下载与系统分享
    BrandMark.tsx           # 左上角品牌区（花字 + 可编辑昵称）
    LanguageSwitch.tsx      # 中 / EN 分段切换器（工具栏与指引卡各一处）
  i18n/
    messages.ts             # 唯一文案源：zh 基准表 + en 全量对照 + 占位符替换
    LanguageProvider.tsx    # 语言上下文：读/写 localStorage、同步 <html lang> 与 meta
  hooks/
    useHandGestures.ts      # MediaPipe 初始化 + 摄像头 + 推理循环 → 五指姿态写 bus
    useImageUpload.ts       # 上传队列、限制并发解码、选择纹理尺寸
  lib/
    constants.ts            # 自转/画廊/卡片尺寸/环绕半径/姿态阈值等全部可调参数
    treeGeometry.ts         # 按初始画质生成 20k / 30k / 45k 粒子
    fingerPose.ts           # 五指伸直度 → 姿态分类（OPEN/FIST/POINT）+ 三层去抖
    gestureMath.ts          # 阻尼与插值
    gestureStateMachine.ts  # 纯函数状态机（FOCUSED / GALLERY / IDLE）
    gestureAssets.ts        # WASM / 模型地址、按需下载与进度
    handInference.ts        # Worker 通信、超时和主线程回退
    hand.worker.ts          # MediaPipe 视频帧推理，优先 GPU
    poster.ts               # 干净树底图缓存、照片排版、字体与二维码合成
    composePhotoTexture.ts  # 一次解码生成相框画布和 96px 缩略图
public/
  wasm/1.3.0/               # MediaPipe Vision WASM（同源自托管）
  models/                   # hand_landmarker 模型
  fonts/                    # 品牌区字体 woff2 + OFL 许可证
vercel.json                 # wasm / models 的 30 天缓存头（原 next.config.mjs 的 headers()）
docs/
  preview-*.jpg             # 预览图
  TECHNICAL.md              # 技术细节与验收对照
```

## 多语言（中 / 英）

右上角工具栏与「指引」卡里各有一个 `中文 / EN` 分段开关，点击即时切换，
不需要刷新；选择写入 `localStorage['xmas-lang']`，刷新、下次访问都保持。
从未选过时用中文（`DEFAULT_LANG`），英文用户的加载屏、标题、meta 描述
也会在首帧之前切好，不会闪一下中文。

加文案只改 `src/i18n/messages.ts`：

- `zh` 是基准表，键名写成 `域.用途`（如 `hud.upload`、`hand.error.timeout`）；
- `en` 的类型是 `Record<MessageKey, string>`，**漏一条就编译报错**；
- 需要插值用 `{name}`：`t("hud.selectedCount", { count: cards.length, max: MAX_CARDS })`；
- 组件里用 `const { t } = useI18n()`，运行时状态（如手势引擎的报错）只把
  「键 + 参数」写进 bus，HUD 渲染时才翻译 —— 所以切语言时已经弹出来的
  提示也会跟着变。

## 许可证

[MIT](LICENSE) © 2026 Haotian Tian
