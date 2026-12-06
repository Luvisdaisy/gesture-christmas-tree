# 光影圣诞树 · Gallery Christmas Tree

45,000 个发光粒子构成的 3D 圣诞树，树周围环绕着你的照片。**张开五指**，照片环绕在树身四周、场景缓缓自转；**握拳**，照片会从树周围飞到一条水平画廊上自动轮播、同时星光散开成星云；**只伸出食指悬停某张照片 0.7 秒**即可放大查看，张开手掌（回树）或握拳（回画廊）退出。

- 没有操作时场景也在自转，而且**速度随图片数量自适应**：1 张时约 9 秒一圈，12 张时约 52 秒一圈，0 张固定 31 秒一圈；画廊滚动则相反——**图片越多滚得越快**（2 张 1.6 单位/秒 → 12 张 3.2 单位/秒）。数量变化时速度用 λ=1.5 阻尼过渡，约 2 秒完成，不会跳速。
- 纯浏览器端计算：手势推理（MediaPipe HandLandmarker）、自转、画廊滚动、纹理合成全部在本机完成，没有服务端计算，也不上传任何画面。
- 摄像头画面默认完全不可见，只在主动点开右上角相机按钮时才出现预览（带关键点骨架）。
- 左上角是品牌区：一行花字 `Merry Christmas`（主标题，字号最大）+ 下方一行白色昵称（副标题，字号更小）。两行只用本地字体文件（`app/fonts/`，`next/font/local` 构建期自托管，SIL OFL）：花字 Lugrasimo，昵称 ZCOOL KuaiLe（站酷快乐体，中英文同一字族）——不依赖访问者本机装了什么字体，构建时也不需要联网。首次进入会要求填昵称（最多 12 个字符，可留空），localStorage 持久化，不设任何默认名。


| 环绕模式 | 画廊模式 |
| --- | --- |
| ![环绕](docs/preview-ring.jpg) | ![画廊](docs/preview-gallery.jpg) |

> 左：照片围绕树身分布（超过 8 张会自动分上下两圈）；右：握拳后照片落到正对相机的水平线上循环滚动，边缘淡出，同时粒子散成星云。

## 技术栈

| 层 | 选型 |
| --- | --- |
| 框架 | Next.js 15 (App Router) + TypeScript，3D 场景纯 CSR（`dynamic(..., { ssr: false })`） |
| 3D | React Three Fiber 9 + @react-three/drei + @react-three/postprocessing |
| 手势 | @mediapipe/tasks-vision（HandLandmarker，WASM / 模型自托管 + 首屏预热） |
| 样式 | Tailwind CSS（只用于 HUD / 引导层 / 上传按钮） |
| 状态 | 不用任何状态库：一个可变的 `GestureBus` 对象充当跨组件 ref |

## 快速开始

```bash
npm install
npm run dev      # http://localhost:3000
npm run build    # 生产构建（会重写 .next/）
npm start        # 本地跑生产包
```

> ⚠️ `next build` 会整个重写 `.next/`，**dev 正在跑的时候别直接 build**，否则运行中的 dev 服务 chunk 映射会错乱，浏览器报 `__webpack_modules__[moduleId] is not a function`（热更新全挂）。真要在 dev 打开时构建，产物换个目录：
>
> ```bash
> NEXT_DIST_DIR=.next-build npm run build
> ```
>
> 已经中招了就 `rm -rf .next` 再重启 dev。
>
> 另外在 WorkBuddy 自带的终端里跑 dev/build，需要 `env -u NODE_OPTIONS npm run dev`：注入的 fs shim 会在 `mkdir .next/static/development` 时抛 EIO。

首次打开会先要求留一个昵称（可留空），随后自动弹出「设置」卡：上半部分改昵称，下半部分是玩法说明。点「开启手势控制」→ 允许摄像头 → 手势生效。没有摄像头也能用鼠标拖拽旋转。

其他操作：

- **上传照片**（左下角按钮、右上角 `+`，或直接把图片拖进窗口）：支持多选，最多 12 张；已上传的缩略图在左下角，悬停可单张移除，旁边可一键清空。
- **右上角相机图标**：呼出/隐藏摄像头预览（含 21 点骨架，五指指尖按伸直 / 弯曲高亮），预览面板里可以彻底关闭摄像头。
- **右上角齿轮**：随时打开「设置」卡——改昵称、看手势玩法。保存昵称后卡片自动关闭；点卡片外部、或电脑端按 `Esc` 也能关。
- **左上角昵称**：填了就点一下可就地改（回车/失焦保存，Esc 取消）；留空时这块什么都不显示（没有占位符、没有 `+`），要填就去右上角齿轮。

## 目录结构

```
app/
  page.tsx                  # CSR 挂载 <ChristmasTreeScene />
  layout.tsx / globals.css
  fonts/                    # 品牌区专用本地字体（woff2 + OFL 许可证），next/font/local 自托管
components/
  ChristmasTreeScene.tsx    # <Canvas>、相机、SceneMotion（状态机/自转）、Bloom、LOD 降级、HUD 装配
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
  gestureMath.ts            # 阻尼与插值（V4 起不再有捏合检测）
  gestureStateMachine.ts    # 纯函数状态机（FOCUSED / GALLERY / IDLE）
  composePhotoTexture.ts    # 图片 → CanvasTexture（铺满 + 细白边）
```

## 手势与状态

推理循环（rAF + 60ms 节流 ≈ 16fps）算好五指姿态写进 bus 的 ref，渲染循环只读，不触发任何 re-render：

| 通道 | 来源 | 用途 |
| --- | --- | --- |
| `pose {pose, fingers}` | 21 点关键点 → 五指伸直 / 弯曲 → 姿态分类（已去抖） | 树 / 画廊 / 聚焦 |

V5 起删掉了"指尖 NDC 瞄准 + 投影矩形命中 + 驻留"这一整套：`POINT` 不再要求指哪打哪，直接聚焦当前离屏幕最近的那张照片。

### 手指伸直度：弦长 / 骨链长

不用「指尖到掌心距离」这类受手指朝向影响的量，改用每根手指的**弦长 / 骨链长**：

```
straightness = |指尖 − 指根| / Σ|相邻关节距离|
```

- 完全伸直 ≈ 1.00（分子 = 分母）
- 正常握拳 ≈ 0.35~0.55（指节折起，弦长只剩骨链的一半）
- **与手的朝向、离镜头远近、左右手无关**（分子分母同比缩放）
- 优先用 `worldLandmarks`（米制 3D）：手指指向镜头时不会被透视前缩误判成弯曲

### 三种姿态（互斥，唯一出口）

| 姿态 | 判定条件（均为**已提交**的逐指状态） | 交互结果 |
| --- | --- | --- |
| `OPEN` 张掌 | 食指 / 中指 / 无名指 / 小指 **全部伸直**（拇指不参与） | 圣诞树：`IDLE`，粒子聚回树、正常自转 |
| `FIST` 握拳 | 食指 / 中指 / 无名指 / 小指 **全部弯曲**（拇指任意，含拇指外翘） | 画廊：`GALLERY`，照片落到水平线轮播、粒子散开、自转停 |
| `POINT` 指向 | **仅食指伸直**，其余三指全部弯曲（拇指任意） | 环绕形态下聚焦**离屏幕最近**的那张照片：`FOCUSED`；姿态一离开 POINT 立刻退出 |
| `OTHER` | 其余一切（含任何一根手指读数落在死区） | **不表达意图**，保持当前状态 |
| `NONE` | 连续 2 帧没有可信的手 | 同上；姿态离开 POINT 后聚焦随之退出 |

`OPEN` / `FIST` / `POINT` 在构造上就互斥——同一根手指不可能既"已提交伸直"又"已提交弯曲"；分类顺序只作防御，不承担消歧。**拇指全程参与伸直度计算，但不参与姿态分类**：单目下拇指骨链几乎总是斜叠在掌心前，比值落在 0.7~0.8 的死区，既判不成伸直也判不成弯曲，把它写进条件只会让张掌 / 握拳时灵时不灵。所以"四指全直但拇指内收"仍算张掌，"握拳时拇指外翘"仍算握拳。

### 互斥优先级

状态机（`lib/gestureStateMachine.ts`，纯函数）优先级 **FOCUSED > GALLERY > IDLE**：

| 状态 | 触发 | 自转 | 粒子 |
| --- | --- | --- | --- |
| FOCUSED | 已聚焦某张照片（`focusActive`，由 POINT 驱动） | 目标 0 | 保持进入时的值 |
| GALLERY | `FIST` **且 photoCount ≥ 1** | 目标 0 | 目标 1（散成星云） |
| IDLE | `OPEN` / `OTHER` / `NONE` | 目标 baseSpin | 目标 0 |

FOCUSED 排最高：只要 `focusActive` 为真就压住 GALLERY / IDLE。它不再是"粘滞态"——`POINT` 一消失（张掌 / 握拳 / 丢手→`NONE`）就立刻退出，因为姿态本身已有逐指 2 帧 + 整体 2 帧去抖（≈190ms），过渡帧不会把大图弹掉。

**聚焦门**：只有环绕形态才允许 `POINT` 触发聚焦——判据是 `galleryBlend < FOCUS_RING_MAX_BLEND`（0.15），而不是姿态。这样画廊态、以及"环绕 ↔ 画廊"约 0.6s 的飞行途中指着照片，都不会把卡片从半路拽出来；等形态回到环上后如果还指着，才聚焦那一刻最近的那张。

### 误触边界处理（三层去抖 + 两个门控）

1. **逐指迟滞**：伸直要 `straightness ≥ 0.88`、弯曲要 `≤ 0.74`，中间是死区；落在死区的帧**不提交**，保留上一次判定。指节在阈值附近抖动只会被吸收，不会来回翻转。
2. **逐指去抖**：单根手指的新判定要连续 2 帧（≈125ms）才提交。
3. **姿态去抖**：整个姿态要连续 2 帧（≈125ms）一致才提交；两级串联后，张掌 ↔ 握拳的切换约需 3 帧（≈190ms）。过渡动作（张掌→握拳途经的半握）只会落到 `OTHER`，而 `OTHER` 不改变任何状态，因此不会出现"树/画廊来回闪"。
4. **丢手宽限**：连续 2 帧没检测到才发布 `NONE`，单帧漏检不打断画廊或聚焦。
5. **可信度门控**：`handedness` 置信度 < 0.6，或归一化手掌尺寸（wrist→中指 MCP）< 0.04（手太远）时，整帧关键点判为不可信——单目下这时关键点会"抖成随机姿势"，宁可当作没手。
6. **聚焦二次保护**：超时退出聚焦后，食指必须先"离开那张照片"（指向了别的卡或不再命中）才允许再次聚焦；这条保护在手消失期间**不解除**，所以抬手再指回来不会瞬间又把同一张吸住。

自转角速度用 λ=3 的阻尼逼近目标，进出画廊/聚焦都有约 1s 的平滑过渡，不会突停突转。状态只写 ref 与 uniform，唯一允许的 setState 是聚焦切换那一瞬间的 `focusedCardId`。

## 速度随图片数量自适应

**自转**：图片越少，单张越该被快速轮到 → 越快。**画廊**：图片越多 → 滚得越快（长条画廊才有流动感），且起步速度比早期版本更高。两个速度都用**线性插值 + clamp**（不用指数/分段），公式与常量都在 `lib/constants.ts`：

| 张数 | 自转 rad/s | 一圈 | 画廊 单位/秒 | 每张停留 |
| --- | --- | --- | --- | --- |
| 0 | 0.20（固定） | 31s | —（不滚动） | — |
| 1 | 0.70 | 9s | 0（固定居中） | — |
| 2 | 0.65 | 9.7s | 1.60 | 2.7s |
| 4 | 0.54 | 11.6s | 1.92 | 2.2s |
| 6 | 0.44 | 14.3s | 2.24 | 1.9s |
| 12 | 0.12 | 52s | 3.20 | 1.3s |

```ts
export const SPIN_SPEED = { EMPTY: 0.2, FAST: 0.7, SLOW: 0.12, MAX_COUNT: 12 } as const;
export const GALLERY_SPEED = { SLOW: 1.6, FAST: 3.2, MIN_COUNT: 2, MAX_COUNT: 12 } as const;
```

两个速度各有一个 ref（`spinSpeedRef` 在 `SceneMotion`、`gallerySpeedRef` 在 `PhotoCards`），每帧 `damp(当前, 目标, 1.5, dt)`，目标值由纯函数按当前张数现算 —— 图片增删不写 state、不跳速。

**边界**：0 张时握拳只散开粒子、不进入 GALLERY（没有画廊可看）；1 张时进画廊但 `galleryOffset` 归零、卡片固定居中，不会出现"从右侧消失再从左侧冒出来"的空屏循环。

## 照片卡片

### 样式：Canvas 预合成，不用双层 mesh

`lib/composePhotoTexture.ts`：填满白底 → 按 `contain` 把图片画进内部 → 四周只留 **2.5% 卡宽**的细白边 → 输出 `CanvasTexture`（sRGB、mipmap、anisotropy = renderer 上限）。只在图片加载时合成一次，`useFrame` 里绝不重绘。卡片世界尺寸 **3.4 × 2.27（3:2）**。

### 环绕布局

- 半径随高度变化，中下部最宽：`ringRadiusForY()` 给出 **9.5–11**。
- 高度铺在树身中下部 `y ∈ [-1.5, 4.5]`。
- **超过 8 张自动分上下两圈**，第二圈偏半格角度交错，避免单圈角度间距过小。
- 每帧 `quaternion.copy(camera.quaternion)`，正面永远朝向相机。

### 画廊（marquee）

握拳时所有照片平滑（λ=5，约 0.6s）移到正对相机的水平平面 `[0, 3.0, 12]`，等间距 = 卡宽 × 1.25，以 1.6~3.2 单位/秒（随张数）从右向左滚动：

```
totalWidth = max(n * spacing, 可见宽 * 1.5)     // 不足时稀疏分布，不复制克隆
x = mod(i * spacing + offset + totalWidth/2, totalWidth) - totalWidth/2
```

`mod` 保证移出右侧的照片立刻从左侧连续出现；接近屏幕边缘（|ndc.x| 0.7→1.0）时材质 opacity 线性淡到 0.15 做羽化。聚焦期间 `galleryOffset` 冻结。

**每次重新进入画廊都从初始排列开始**：状态机暴露 `isGalleryEntry(prev, next)` 这个纯函数，`PhotoCards` 只在 `非 GALLERY → GALLERY` 的那一帧把 `galleryOffset` 归零一次（含"聚焦退出后回画廊"的路径）；画廊持续滚动期间不会重复重置。归零前会先把偏移折叠到 ±半个周期（`mod` 同余，画面完全等价），所以渲染用的那个偏移只要阻尼回卷半圈以内，不会出现长距离倒卷。

### 聚焦

`POINT` 只做一件事：**聚焦离屏幕最近的那张照片**。判定就是每帧比较各卡片到相机的欧氏距离，取最小值——不做指尖命中、不做投影矩形、不做驻留（相机固定在 `(0,4,20)`，环绕布局下"最近"必然是最靠前、最正对镜头的那张）。因此同一个手势在近景大卡与远景小卡上表现完全一致，也不会出现"指着边缘差一点、计时反复重置"的问题。

聚焦后放大到 2.4 倍、移到相机前方、其余照片压到 0.12、粒子树 `uDim` 0.45、Bloom 降 30%、加暖金描边。退出：姿态离开 `POINT`（张掌回树、握拳回画廊、丢手→`NONE`）立即退出，没有额外的超时与"必须先离开目标"保护。

想换一张：先松手/张掌让树继续转，转到想看的那张最靠前时再指一次。

## 性能与降级

- **粒子**：45,000 个，单 `THREE.Points` + `BufferGeometry`。树形 / 星云坐标都在 attribute 里，聚散插值在顶点着色器 `mix(position, aChaos, uScatter)` 完成，每帧只更新 3 个 uniform。
- **卡片**：纹理只合成一次；每帧只改 `position/scale/quaternion` 和已有材质的 `opacity`，不新建材质、不重建纹理。画廊循环里的 `mod` 是纯算术，无对象分配。
- **Bloom**：阈值 0.8、强度 1.2，随 `scatterT` 微调到 1.5，聚焦时降 30%（直接改 `bloomRef.intensity`，不触发重渲染）。
- **DPR**：桌面 `[1, 1.5]`，移动端 `1`。
- **运行时降级**（单向）：2 秒窗口平均帧率 `< 45` → 30,000 粒子 + Bloom 0.8；仍 `< 40` → 20,000 粒子 + 关 Bloom。只改 `drawRange` 与 Bloom，几何体不重建。
- **移动端**：直接以最低档启动（20k 粒子、无 Bloom）。
- 验收 / 录屏可锁定画质：`?lod=0`（45k+Bloom1.2）、`?lod=1`（30k+0.8）、`?lod=2`（20k+无 Bloom）。

## 调试

开发环境下 bus 会挂到 `window.__gestureBus`，没有摄像头也能注入手势做验收：

```js
const b = window.__gestureBus;
b.handPresentRef.current = true;
b.pose = "FIST";                         // 画廊 + 粒子散开（"OPEN" 回树，"POINT" 聚焦最近一张）
console.log(b.gestureState, b.scatterT, b.sceneRotationY, b.rotationVelocity, b.focusActive);
```

直接改 `b.pose` 等于伪造识别结果（渲染侧只读 bus，所以立刻生效）；真实链路里它由 `fingerPose` 写入。`POINT` 想触发聚焦，必须同时满足 `galleryBlend < 0.15`（先回到环绕形态）。姿态判定的实时结果看 `b.fingerPhases`（已提交的逐指伸直 / 弯曲），想调阈值就把 `lib/fingerPose.ts` 里的 `fingerStraightness()` 拿出来跑一段 21 点数据。

生产构建不包含这段。

## MediaPipe WASM / 模型：自托管 + 首屏预热

**资源全部自托管，不走境外 CDN。** 首访要下 ~11MB（wasm 3.25MB br + 模型 7.46MB），
走 jsDelivr / Google 存储等于跨境拉大文件，弱网下能拖到 40–90s——用户看到的就是
"手势初始化失败"。现在改成同源静态资源，配合长缓存，第二个访客基本 0 等待。

```
public/wasm/1.3.0/vision_wasm_internal.js      ← 来自 node_modules/@mediapipe/tasks-vision/wasm/
public/wasm/1.3.0/vision_wasm_internal.wasm
public/models/hand_landmarker-float16-1.task   ← hand_landmarker float16 v1
```

地址集中在 `lib/gestureAssets.ts`：

- `WASM_SOURCES` / `MODEL_SOURCES`：**自托管优先，CDN 兜底**（部署漏拷 `public/` 也不至于全挂）。
- `preloadGestureAssets()`：`requestIdleCallback` 里把三个文件灌进 HTTP 缓存；
  省流量模式 / 2G 网络自动跳过。任一失败静默放弃，不影响页面。
- `getPrefetchProgress()`：读流累计字节数算百分比，供加载卡片显示进度。
- `waitForPrefetch()`：点"开启手势控制"时先等预热落地，避免 MediaPipe 对同一个
  URL 再发一次请求、白下 11MB。

`next.config.mjs` 给这两个前缀加了 `Cache-Control: public, max-age=31536000, immutable`。
**目录 / 文件名带版本号是必须的**：`immutable` 不可刷新，换 `@mediapipe/tasks-vision`
版本时必须新建 `public/wasm/<新版本>/` 并改 `MP_VERSION`，否则老用户永远拿到旧 wasm。

升级步骤：

```bash
mkdir -p public/wasm/<新版本>
cp node_modules/@mediapipe/tasks-vision/wasm/vision_wasm_internal.{js,wasm} public/wasm/<新版本>/
# 再改 lib/gestureAssets.ts 的 MP_VERSION
```

`@mediapipe/tasks-vision` 只在客户端 `await import()`，`HandTracker` 是 `"use client"`，
WASM / 模型是 `public/` 静态文件，不会进入 Serverless Function 的 trace，不触发 Vercel 的 50MB 限制。

### 加载与失败的体验约束

- **加载不阻塞**：模型准备期间树 / 拖拽 / 上传照片全部照常可用，只弹一个底部小卡片
  报进度（带"取消"），不遮罩、不锁交互。
- **有进度**：预热还在跑时显示"正在下载手势模型 42%"。
- **有超时**：模型阶段 60s 超时（`MODEL_TIMEOUT_MS`），不会无限挂着。
- **有报错 + 重试**：失败时底部给一句人话（区分权限 / 网络 / 浏览器不支持）+「重试」按钮；
  重试会作废上一次尝试重新来（`attemptRef` 序号，不再是布尔锁）。

部署：推到 GitHub → Vercel New Project → Framework 自动识别 Next.js，无需 `vercel.json`、无需自定义 Serverless Function → 每次 push 自动部署。

> 摄像头需要安全上下文（HTTPS 或 localhost），Vercel 默认域名满足。

## 验收对照

| # | 验收项 | 实现位置 |
| --- | --- | --- |
| 1 | 45k 粒子树 + Bloom + 无需操作自动自转 | `SceneMotion` 的 `spinTargetFor` + `BASE_SPIN` |
| 2 | 图片铺满 + 细白边、卡片放大、无穿模 | `composePhotoTexture.ts` + `CARD_W/CARD_H` + `buildLayout` |
| 3 | 任意角度正面朝相机 | `PhotoCards` 每帧 `quaternion.copy` |
| 4 | 握拳 → 星云 + 水平画廊轮播 + 无缝循环 + 边缘淡出 | `GALLERY_*` + `marquee mod` + `feather` |
| 5 | 张掌 → 回环绕、粒子聚回、自转 1s 内恢复 | `galleryBlend` + `LAMBDA_SPIN` |
| 6 | 仅伸食指悬停 0.7s 放大、其余变暗、树降亮；张掌 / 握拳退出 | `PhotoCards` 命中计时 + `uDim` |
| 7 | 聚焦/画廊期间不自转 | `spinTargetFor` 返回 0 |
| 8 | 摄像头默认不可见 + 首次自动弹设置卡（玩法 + 昵称） | `HandTracker`（零 DOM）+ `GestureOverlay` |
| 9 | 6 张分两圈；2 张不克隆 | `TWO_RING_THRESHOLD` + `totalWidth` 取 max |
| 10 | build 通过 / Vercel 无 50MB / 移动端不崩 / 降级不突变 | 动态 import + CDN WASM + `isMobileEnv()` + `drawRange` |
| 11 | 0 张：自转 0.2，握拳只散粒子、不进画廊 | `getSpinTarget(0)` + 状态机 `photoCount >= 1` |
| 12 | 1 张：2 秒内平滑加速到 0.7 | `LAMBDA_SPEED` |
| 13 | 1 张进画廊：卡片固定居中不滚动 | `getGallerySpeedTarget(1) = 0` + offset 归零 |
| 14 | 6 张：自转 ≈0.44、画廊 ≈2.24 | 线性插值 |
| 15 | 12 张：自转 0.12、画廊 3.20 | 同上，clamp 到 FAST |
| 16 | 6 张删到 3 张：速度 2 秒内平滑加快 | 阻尼，无跳变 |
| 17 | 只改两个常量对象即可调参 | `lib/constants.ts` |
| 18 | 左上角品牌区：花字主标题（Lugrasimo）+ 白色昵称副标题（ZCOOL KuaiLe，中英同族），无默认名 | `BrandMark.tsx`（`brandScriptFont` / `brandNameFont`）+ `app/fonts/` + `.brand-script` / `.brand-name` |
| 19 | tab 标题固定 `ChristmasTree` | `app/layout.tsx` metadata |
| 19b | 首次进入要求填昵称（≤12 字，可留空），提示留空后可在设置卡改 | `GestureOverlay` 昵称弹层 + `readNickname` / `shouldAskName` |
| 19c | 右上角齿轮 → 设置卡：改昵称 + 玩法说明；昵称为空时品牌区不渲染任何占位 | `GestureOverlay` 设置卡（`showSettings` / `saveNameFromSettings`）+ `BrandMark`（空值返回 `null`） |
| 20 | HowToPlay 无任何示意图 | `GestureOverlay` 纯文本 |
| 21 | 每次进入画廊从初始位置开始 | `isGalleryEntry` 边沿重置 |
| 22 | 重置只发生一次，滚动中不跳回 | 同上，`prevState` 边沿判定 |

## 可调参数速查（`lib/constants.ts`）

| 参数 | 说明 |
| --- | --- |
| `SPIN_SPEED` / `GALLERY_SPEED` | 两个速度对象（EMPTY/FAST/SLOW/MAX_COUNT…），改这里即可 |
| `LAMBDA_SPEED` | 速度过渡阻尼，1.5 ≈ 2s |
| `GALLERY_Y` / `GALLERY_Z` | 画廊平面位置 |
| `GALLERY_SPACING_RATIO` / `GALLERY_MIN_SPAN_RATIO` | 画廊间距、最少铺满屏宽的倍数 |
| `CARD_W` / `CARD_H` / `CARD_EDGE_RATIO` | 卡片尺寸与白边比例 |
| `RING_R_MIN` / `RING_R_MAX` / `RING_WIDEST_Y` | 环绕半径与最宽高度 |
| `CARD_Y_MIN` / `CARD_Y_MAX` / `TWO_RING_THRESHOLD` | 高度范围与分圈阈值 |
| `FOCUS_DISTANCE` / `FOCUS_SCALE_MAX` / `DIM_OPACITY` | 聚焦距离、倍率、压暗 |
| `FOCUS_RING_MAX_BLEND` | 聚焦门：只有环绕形态（galleryBlend 低于此值）才响应 POINT |
| `POSE` | 五指伸直 / 弯曲阈值、逐指与姿态去抖帧数、丢手宽限、可信度门控 |
| `LAMBDA_CARD` / `LAMBDA_GALLERY` / `LAMBDA_SPIN` | 三档阻尼 |
| `TEXTURE_HIGH` / `TEXTURE_LOW` / `TEXTURE_DOWNGRADE_COUNT` | 纹理分辨率与降级阈值 |
