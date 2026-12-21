import { VIDEO_HEIGHT as H, VIDEO_WIDTH as W } from "./beatmap";

const script = '60px "Brand Script"';
const nick = '42px "Brand Nick"';

export async function videoTitles(greeting: string, nickname: string) {
  await Promise.all([
    document.fonts.load(script, greeting),
    nickname && document.fonts.load(nick, nickname),
  ]);
  // 字形、光晕和暗角只绘制一次，不在逐帧循环里排版。
  const layer = document.createElement("canvas");
  layer.width = W;
  layer.height = H;
  const ctx = layer.getContext("2d")!;
  const shade = ctx.createLinearGradient(0, 0, 0, H);
  shade.addColorStop(0, "#04070ad9");
  shade.addColorStop(0.24, "#04070a00");
  shade.addColorStop(0.77, "#04070a00");
  shade.addColorStop(1, "#04070ad9");
  ctx.fillStyle = shade;
  ctx.fillRect(0, 0, W, H);
  ctx.textAlign = "center";
  ctx.shadowColor = "#ffbb5380";
  ctx.shadowBlur = 20;
  ctx.font = script;
  ctx.fillStyle = "#fff0cc";
  ctx.fillText(greeting, W / 2, nickname ? 130 : 157, W - 86);
  if (nickname) {
    ctx.font = nick;
    ctx.fillStyle = "#edcc87";
    ctx.fillText(nickname, W / 2, 205, W - 120);
  }
  ctx.shadowBlur = 0;
  ctx.font = "22px system-ui, sans-serif";
  ctx.fillStyle = "#c0c7be";
  ctx.fillText(new URL(window.location.origin).host, W / 2, H - 40, W - 96);
  return layer;
}

export function drawFrame(
  ctx: CanvasRenderingContext2D,
  scene: HTMLCanvasElement,
  titles: HTMLCanvasElement,
  camera: HTMLVideoElement | null,
) {
  ctx.drawImage(scene, 0, 0, W, H);
  ctx.drawImage(titles, 0, 0);
  if (!camera) return;
  // 与手势预览一致，前置镜头水平镜像。按原比例完整保留手部。
  const scale = Math.min(228 / camera.videoWidth, 184 / camera.videoHeight);
  const w = camera.videoWidth * scale;
  const h = camera.videoHeight * scale;
  ctx.save();
  ctx.translate(36 + w, H - 86 - h);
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
