import { SITE_URL } from "./constants";

// 两种画质共用同一套逻辑坐标。超清在 WebGL 和合成画布中都按 1.5 倍渲染。
export function videoSize(fullHD: boolean, landscape: boolean) {
  const dpr = fullHD ? 1.5 : 1;
  const viewWidth = landscape ? 1280 : 720;
  const viewHeight = landscape ? 720 : 1280;
  return {
    landscape, dpr, viewWidth, viewHeight,
    width: viewWidth * dpr,
    height: viewHeight * dpr,
    bitrate: fullHD ? 10_000_000 : 5_000_000,
  };
}

export type VideoSize = ReturnType<typeof videoSize>;

export async function videoTitles(greeting: string, nickname: string, size: VideoSize) {
  const { viewWidth: w, viewHeight: h, dpr, landscape } = size;
  const script = landscape ? '44px "Brand Script"' : '60px "Brand Script"';
  const nick = landscape ? '28px "Brand Nick"' : '42px "Brand Nick"';
  await Promise.all([
    document.fonts.load(script, greeting),
    nickname && document.fonts.load(nick, nickname),
  ]);
  // 字形、光晕和暗角只绘制一次，不在逐帧循环里排版。
  const layer = document.createElement("canvas");
  layer.width = size.width;
  layer.height = size.height;
  const ctx = layer.getContext("2d")!;
  ctx.scale(dpr, dpr);
  const shade = ctx.createLinearGradient(0, 0, 0, h);
  shade.addColorStop(0, "#04070ad9");
  shade.addColorStop(0.24, "#04070a00");
  shade.addColorStop(0.77, "#04070a00");
  shade.addColorStop(1, "#04070ad9");
  ctx.fillStyle = shade;
  ctx.fillRect(0, 0, w, h);
  ctx.textAlign = "center";
  ctx.shadowColor = "#ffbb5380";
  ctx.shadowBlur = 20 * dpr;
  ctx.font = script;
  ctx.fillStyle = "#fff0cc";
  const titleY = landscape ? (nickname ? 60 : 80) : (nickname ? 130 : 157);
  ctx.fillText(greeting, w / 2, titleY, w - 86);
  if (nickname) {
    ctx.font = nick;
    ctx.fillStyle = "#edcc87";
    ctx.fillText(nickname, w / 2, landscape ? 103 : 205, w - 120);
  }
  ctx.shadowBlur = 0;
  ctx.font = "18px system-ui, sans-serif";
  ctx.fillStyle = "#c0c7be";
  ctx.fillText(SITE_URL, w / 2, h - (landscape ? 28 : 40), w - 96);
  return layer;
}

export function drawFrame(
  ctx: CanvasRenderingContext2D,
  scene: HTMLCanvasElement,
  titles: HTMLCanvasElement,
  camera: HTMLVideoElement | null,
  size: VideoSize,
) {
  ctx.drawImage(scene, 0, 0);
  ctx.drawImage(titles, 0, 0);
  if (!camera) return;
  // 与手势预览一致，前置镜头水平镜像。按原比例完整保留手部。
  const { landscape, dpr, viewHeight } = size;
  const scale = Math.min((landscape ? 192 : 228) / camera.videoWidth, (landscape ? 144 : 184) / camera.videoHeight);
  const w = camera.videoWidth * scale;
  const h = camera.videoHeight * scale;
  ctx.save();
  ctx.scale(dpr, dpr);
  ctx.translate(36 + w, viewHeight - (landscape ? 32 : 86) - h);
  ctx.scale(-1, 1);
  ctx.beginPath();
  ctx.roundRect(0, 0, w, h, 20);
  ctx.clip();
  ctx.drawImage(camera, 0, 0, w, h);
  ctx.strokeStyle = "#f5d697bb";
  ctx.lineWidth = 4;
  ctx.stroke();
  ctx.restore();
}
