# 光影圣诞树 · Gallery Christmas Tree

## 简介

45,000 个发光粒子组成的 3D 圣诞树，树身周围环绕你上传的照片，用手势控制：

- **张开五指**：照片环绕树身，场景缓缓自转；
- **握拳**：照片落到正对镜头的水平画廊自动轮播，粒子散成星云；
- **只伸食指**：聚焦离镜头最近的那张照片，张掌或握拳退出。

在线体验：<https://christmas-tree.haotiantzz.me/>（摄像头需要 HTTPS 或 localhost）

| 环绕模式 | 画廊模式 |
| --- | --- |
| ![环绕](docs/preview-ring.jpg) | ![画廊](docs/preview-gallery.jpg) |

- 全部计算在浏览器本地完成：手势推理、自转、画廊滚动、纹理合成，不上传任何画面。
- 节奏随照片数量自适应：自转「越少越快」（1 张 9 秒一圈，12 张 52 秒），画廊「越多越快」，切换有阻尼过渡不跳速。
- 摄像头画面默认不可见，只有主动点开右上角相机按钮才显示预览。
- 字体、手势 WASM 与模型均同源自托管，不依赖境外 CDN；首次进入填一个昵称（可留空），存在 localStorage。

技术细节见 [docs/TECHNICAL.md](docs/TECHNICAL.md)，提交规范见 [CONTRIBUTING.md](CONTRIBUTING.md)。

## 快速开始

```bash
npm install
npm run dev      # http://localhost:3000
npm run build    # 生产构建
npm start        # 运行生产包
```

首次打开会先要求填昵称（可留空），随后弹出设置卡：开手势控制 → 允许摄像头即可。没有摄像头时可用鼠标拖拽旋转。

> `next build` 会整体重写 `.next/`。dev 正在跑时请换目录构建：`NEXT_DIST_DIR=.next-build npm run build`；已经冲突就 `rm -rf .next` 后重启 dev。
> 在 WorkBuddy 终端里跑 dev/build 需加 `env -u NODE_OPTIONS`（注入的 fs shim 会让 `mkdir .next/static/development` 报 EIO）。

## 目录结构

```
app/
  page.tsx                  # CSR 挂载 <ChristmasTreeScene />
  layout.tsx / globals.css
  fonts/                    # 品牌区自托管字体（woff2 + OFL），next/font/local
components/
  ChristmasTreeScene.tsx    # Canvas、相机、SceneMotion（状态机/自转）、Bloom、LOD 降级、HUD
  ParticleTree.tsx          # 45k 粒子 + 自定义 ShaderMaterial（uScatter / uDim）
  PhotoCards.tsx            # 照片卡片：环绕 ↔ 画廊、billboard、聚焦、边缘羽化
  HandTracker.tsx           # 无 UI 挂载点：把手势引擎接到 bus
  GestureOverlay.tsx        # 引导浮层、上传、摄像头预览、极简 HUD
  BrandMark.tsx             # 左上角品牌区（花字 + 可编辑昵称）
hooks/
  useHandGestures.ts        # MediaPipe 初始化 + 摄像头 + 推理循环 → 五指姿态写 bus
  useImageUpload.ts         # 文件选择、objectURL 生命周期
lib/
  constants.ts              # 自转/画廊/卡片尺寸/环绕半径/姿态阈值等全部可调参数
  treeGeometry.ts           # 45k 粒子的树形/星云坐标、颜色、尺寸
  fingerPose.ts             # 五指伸直度 → 姿态分类（OPEN/FIST/POINT）+ 三层去抖
  gestureMath.ts            # 阻尼与插值
  gestureStateMachine.ts    # 纯函数状态机（FOCUSED / GALLERY / IDLE）
  gestureAssets.ts          # WASM / 模型地址、首屏预热与进度
  composePhotoTexture.ts    # 图片 → CanvasTexture（铺满 + 细白边）
public/
  wasm/1.3.0/               # MediaPipe Vision WASM（同源自托管）
  models/                   # hand_landmarker 模型
docs/
  preview-*.jpg             # 预览图
  TECHNICAL.md              # 技术细节与验收对照
```

## 许可证

[MIT](LICENSE) © 2026 田昊天
