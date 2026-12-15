import * as THREE from "three";
import { TEXTURE_DOWNGRADE_COUNT, TEXTURE_HIGH, TEXTURE_LOW } from "./constants";

export type ComposeOptions = {
  /** 画布宽（像素） */
  width: number;
  /** 画布高（像素） */
  height: number;
  /** 由 renderer.capabilities.getMaxAnisotropy() 传入 */
  anisotropy?: number;
};

/** 卡片数量多时降纹理分辨率，省显存 */
export function textureSizeFor(cardCount: number) {
  return cardCount > TEXTURE_DOWNGRADE_COUNT ? TEXTURE_LOW : TEXTURE_HIGH;
}

export function composePhotoTexture(
  image: HTMLImageElement,
  { width: maxEdge, anisotropy = 4 }: ComposeOptions,
): THREE.CanvasTexture {
  const iw = image.naturalWidth || image.width;
  const ih = image.naturalHeight || image.height;
  // 按短边计算两圈等宽像素边框，预留边框后再等比缩放原图。
  const scale = maxEdge / Math.max(iw, ih);
  const shortEdge = Math.min(iw, ih) * scale;
  const yellow = Math.max(1, Math.round(shortEdge * 0.006));
  const white = Math.max(1, Math.round(shortEdge * 0.009));
  const margin = yellow + white;
  const ratio = (maxEdge - 2 * margin) / Math.max(iw, ih);
  const w = Math.max(1, Math.round(iw * ratio));
  const h = Math.max(1, Math.round(ih * ratio));
  const canvas = document.createElement("canvas");
  canvas.width = w + 2 * margin;
  canvas.height = h + 2 * margin;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Photo canvas unavailable");

  ctx.fillStyle = "#f5c542";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = "#fff";
  ctx.fillRect(yellow, yellow, w + 2 * white, h + 2 * white);
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(image, margin, margin, w, h);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.anisotropy = anisotropy;
  texture.needsUpdate = true;
  return texture;
}
