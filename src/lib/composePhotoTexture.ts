/**
 * composePhotoTexture.ts
 * ------------------------------------------------------------------
 * 把一张图片预合成成「完整照片 + 香槟金细边」的卡片纹理。
 *
 * 为什么用 Canvas 预合成而不是双层 mesh：
 * - 相框只有 2.5% 宽，双层 mesh 的贴合边在 mipmap 下会出现锯齿/缝；
 * - 预合成后是一次纹理采样，GPU 开销更低，且只在上传时算一次。
 *
 * 注意：这里只负责"画"，不负责 objectURL 的回收 —— 同一个 URL 还被 HUD 缩略图
 * 和可能的 StrictMode 重挂载使用，回收时机由 hooks/useImageUpload 统一管理。
 */

import * as THREE from "three";
import { CARD_EDGE_RATIO, TEXTURE_DOWNGRADE_COUNT, TEXTURE_HIGH, TEXTURE_LOW } from "./constants";

export type ComposeOptions = {
  /** 画布宽（像素） */
  width: number;
  /** 画布高（像素） */
  height: number;
  /** 相框占宽度的比例，默认 2.5% */
  edgeRatio?: number;
  /** 由 renderer.capabilities.getMaxAnisotropy() 传入 */
  anisotropy?: number;
};

/** 卡片数量多时降纹理分辨率，省显存 */
export function textureSizeFor(cardCount: number) {
  return cardCount > TEXTURE_DOWNGRADE_COUNT ? TEXTURE_LOW : TEXTURE_HIGH;
}

export function composePhotoTexture(
  image: HTMLImageElement,
  { width, height, edgeRatio = CARD_EDGE_RATIO, anisotropy = 4 }: ComposeOptions,
): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;

  const ctx = canvas.getContext("2d");
  if (!ctx) {
    // 极端情况下拿不到 2d context：返回一张纯白纹理，至少不崩
    const blank = new THREE.CanvasTexture(canvas);
    blank.colorSpace = THREE.SRGBColorSpace;
    return blank;
  }

  // 暗色衬底容纳不同比例的照片，避免竖图两侧出现大块白边。
  ctx.fillStyle = "#191914";
  ctx.fillRect(0, 0, width, height);

  const frame = ctx.createLinearGradient(0, 0, width, height);
  frame.addColorStop(0, "#fff1cd");
  frame.addColorStop(0.48, "#b59560");
  frame.addColorStop(1, "#efdcb3");
  ctx.strokeStyle = frame;
  ctx.lineWidth = width * 0.023;
  ctx.strokeRect(0, 0, width, height);

  // 保持原始比例和完整画面。
  const margin = Math.round(width * edgeRatio);
  const innerW = width - margin * 2;
  const innerH = height - margin * 2;
  const iw = image.naturalWidth || image.width;
  const ih = image.naturalHeight || image.height;

  if (iw > 0 && ih > 0 && innerW > 0 && innerH > 0) {
    const scale = Math.min(innerW / iw, innerH / ih);
    const dw = iw * scale;
    const dh = ih * scale;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(image, (width - dw) / 2, (height - dh) / 2, dw, dh);
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.anisotropy = anisotropy;
  texture.needsUpdate = true;
  return texture;
}
