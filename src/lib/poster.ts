import * as THREE from "three";
import QRCode from "qrcode";
import { createTreeGeometry, createTreeMaterial } from "@/components/ParticleTree";
import { mulberry32, PARTICLE_COUNT } from "./treeGeometry";
import { MAX_CARDS } from "./constants";

const WIDTH = 1080;
const HEIGHT = 1920;
const CENTER = WIDTH / 2;
const URL_Y = HEIGHT - 94;
const POSTER_URL = "https://christmas-tree.haotiantzz.me/";
const GOLD = "#f5d697";
const backgrounds = new WeakMap<THREE.WebGLRenderer, HTMLCanvasElement>();

type Context = CanvasRenderingContext2D;

function makeCanvas(height = HEIGHT) {
  const canvas = document.createElement("canvas");
  canvas.width = WIDTH;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas unavailable");
  return ctx;
}

// 只借用 WebGL 上下文。独立相机、完整粒子数和固定动画相位，完全隔离实时手势、照片和 DPR。
function captureTree(gl: THREE.WebGLRenderer) {
  const height = 1636;
  const ctx = makeCanvas(height);
  const target = new THREE.WebGLRenderTarget(WIDTH, height, {
    colorSpace: THREE.SRGBColorSpace,
    depthBuffer: false,
  });
  const previous = gl.getRenderTarget();
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0);
  const camera = new THREE.PerspectiveCamera(37.6, WIDTH / height, 0.1, 60);
  camera.position.set(0, 4.8, 21);
  camera.lookAt(0, 3.15, 0);
  const geometry = createTreeGeometry(PARTICLE_COUNT);
  const material = createTreeMaterial();
  const u = material.uniforms;
  u.uIntro.value = 4;
  u.uScatter.value = 0;
  u.uTime.value = 2.4;
  u.uPixelRatio.value = 3.8;
  scene.add(new THREE.Points(geometry, material));

  try {
    gl.setRenderTarget(target);
    gl.render(scene, camera);
    const pixels = new Uint8Array(WIDTH * height * 4);
    gl.readRenderTargetPixels(target, 0, 0, WIDTH, height, pixels);
    if (gl.getContext().isContextLost() || !pixels.some((v, i) => i % 4 === 0 && v > 100)) {
      throw new Error("Tree render unavailable");
    }
    ctx.putImageData(new ImageData(new Uint8ClampedArray(pixels.buffer), WIDTH, height), 0, 0);
    return ctx.canvas;
  } finally {
    gl.setRenderTarget(previous);
    target.dispose();
    geometry.dispose();
    material.dispose();
  }
}

function glint(ctx: Context, x: number, y: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x, y - r);
  for (const [dx, dy] of [
    [0.7, 0],
    [0, 1],
    [-0.7, 0],
    [0, -1],
  ]) {
    ctx.quadraticCurveTo(x, y, x + dx * r, y + dy * r);
  }
  ctx.fill();
}

function background(gl: THREE.WebGLRenderer) {
  const cached = backgrounds.get(gl);
  if (cached) return cached;

  const ctx = makeCanvas();
  const night = ctx.createRadialGradient(CENTER, 1040, 0, CENTER, 1040, 1060);
  night.addColorStop(0, "#0d4133");
  night.addColorStop(0.65, "#061916");
  night.addColorStop(1, "#04070a");
  ctx.fillStyle = night;
  ctx.fillRect(0, 0, WIDTH, HEIGHT);

  const random = mulberry32(1225);
  ctx.save();
  for (let i = 0; i < 1400; i++) {
    const x = random() * WIDTH;
    const y = random() * HEIGHT;
    ctx.globalAlpha = 0.14 + random() * 0.65;
    // 压暗网址背后的星点，避免高光穿过字母。
    if (Math.abs(y - URL_Y) < 40 && Math.abs(x - CENTER) < 300) ctx.globalAlpha *= 0.06;
    ctx.fillStyle = i % 3 ? "#fff8e7" : GOLD;
    if (i % 38 === 0) {
      glint(ctx, x, y, random() * 13 + 5);
    } else {
      ctx.beginPath();
      ctx.arc(x, y, 0.6 + random() ** 4 * 2.8, 0, 2 * Math.PI);
      ctx.fill();
    }
  }
  ctx.restore();

  const tree = captureTree(gl);
  ctx.save();
  // WebGL 从左下角读像素。用叠加混合和柔光保留粒子间的夜空。
  const treeBottom = 1850;
  const star = treeBottom - 422;
  ctx.translate(0, treeBottom);
  ctx.scale(1, -1);
  ctx.globalCompositeOperation = "screen";
  const glow = ctx.createRadialGradient(CENTER, star, 0, CENTER, star, 185);
  glow.addColorStop(0, "#ffc36070");
  glow.addColorStop(1, "#ffc36000");
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, WIDTH, tree.height);
  ctx.drawImage(tree, 0, 0);
  tree.width = 0;
  ctx.restore();
  backgrounds.set(gl, ctx.canvas);
  return ctx.canvas;
}

// 每行照片数、行中心高度、照片最大边长。各档错开吊点，树顶和底部二维码始终留空。
type Row = [count: number, y: number, size: number];
const ROWS: Row[][] = [
  [],
  [[1, 1165, 507]],
  [
    [1, 894, 365],
    [1, 1400, 409],
  ],
  [
    [1, 838, 338],
    [2, 1363, 375],
  ],
  [
    [2, 902, 303],
    [2, 1425, 360],
  ],
  [
    [1, 709, 256],
    [2, 1106, 286],
    [2, 1530, 305],
  ],
  [
    [1, 709, 256],
    [2, 1104, 281],
    [3, 1524, 267],
  ],
  [
    [2, 765, 235],
    [2, 1126, 264],
    [3, 1536, 268],
  ],
  [
    [1, 664, 181],
    [2, 943, 211],
    [2, 1264, 229],
    [3, 1610, 231],
  ],
  [
    [1, 664, 181],
    [2, 943, 211],
    [3, 1264, 223],
    [3, 1610, 231],
  ],
  [
    [1, 664, 181],
    [2, 943, 211],
    [3, 1264, 218],
    [4, 1598, 211],
  ],
];

function drawPhotos(ctx: Context, photos: HTMLCanvasElement[]) {
  let i = 0;
  for (const [count, y, size] of ROWS[photos.length]) {
    const spacing = count === 2 ? size * 1.36 : size * 1.2;
    for (let j = 0; j < count; j++, i++) {
      const photo = photos[i];
      const scale = size / Math.max(photo.width, photo.height);
      const w = photo.width * scale;
      const h = photo.height * scale;
      const x = CENTER + (j - (count - 1) / 2) * spacing;
      ctx.save();
      ctx.translate(x, y + (count === 1 ? 0 : j % 2 ? 12 : -12));
      ctx.rotate((i % 2 ? 1 : -1) * (0.055 + (i % 3) * 0.018));
      ctx.strokeStyle = GOLD;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(0, -h / 2);
      ctx.lineTo(0, -h / 2 - 36);
      ctx.stroke();
      ctx.fillStyle = GOLD;
      glint(ctx, 0, -h / 2 - 36, 11);

      ctx.shadowColor = "#000b";
      ctx.shadowBlur = 22;
      ctx.shadowOffsetY = 10;
      ctx.fillStyle = "#fff9eb";
      ctx.fillRect(-w / 2 - 6, -h / 2 - 6, w + 12, h + 18);
      ctx.shadowColor = "transparent";
      ctx.drawImage(photo, -w / 2, -h / 2, w, h);
      ctx.restore();
    }
  }
}

export async function composePoster(
  gl: THREE.WebGLRenderer,
  photos: HTMLCanvasElement[],
  nickname: string,
  greeting: string,
) {
  if (!photos.length || photos.length > MAX_CARDS) throw new Error("Invalid photo count");
  const script = '88px "Brand Script"';
  const nick = '60px "Brand Nick"';
  const [qr] = await Promise.all([
    QRCode.toCanvas(POSTER_URL, {
      scale: 4,
      margin: 4,
      errorCorrectionLevel: "M",
      color: { dark: "#020f0c", light: "#648e80" },
    }),
    document.fonts.load(script, greeting),
    nickname && document.fonts.load(nick, nickname),
  ]);

  const ctx = makeCanvas();
  ctx.drawImage(background(gl), 0, 0);
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const gold = ctx.createLinearGradient(0, 90, 0, 230);
  gold.addColorStop(0, GOLD);
  gold.addColorStop(0.48, "#fff3d8");
  gold.addColorStop(1, "#d9a754");
  ctx.fillStyle = gold;
  ctx.font = script;
  ctx.shadowColor = "#f9be5266";
  ctx.shadowBlur = 22;
  ctx.fillText(greeting, CENTER, nickname ? 145 : 185, 945);
  ctx.font = nick;
  const offset = Math.min(ctx.measureText(nickname).width / 2, 380) + 52;
  ctx.fillStyle = GOLD;
  if (nickname) {
    glint(ctx, CENTER - offset, 265, 16);
    glint(ctx, CENTER + offset, 265, 16);
  }
  ctx.fillStyle = "#fff";
  ctx.fillText(nickname, CENTER, 265, 760);
  ctx.shadowColor = "transparent";

  ctx.imageSmoothingQuality = "high";
  drawPhotos(ctx, photos);

  // 仅裁圆底色的外角，保留定位图案四周的静区。
  const inset = 20;
  const qrX = WIDTH - inset - qr.width;
  const qrY = HEIGHT - inset - qr.height;
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(qrX, qrY, qr.width, qr.height, 12);
  ctx.clip();
  ctx.drawImage(qr, qrX, qrY);
  ctx.restore();

  ctx.font = "30px system-ui, sans-serif";
  ctx.fillStyle = "#a5b9ac";
  ctx.fillText(POSTER_URL, CENTER, URL_Y, WIDTH - 2 * (inset + qr.width + 20));

  return new Promise<File>((resolve, reject) => {
    ctx.canvas.toBlob((blob) => {
      ctx.canvas.width = 0;
      if (!blob) return reject(new Error("PNG encoding failed"));
      resolve(new File([blob], "Merry-Christmas.png", { type: blob.type }));
    }, "image/png");
  });
}
