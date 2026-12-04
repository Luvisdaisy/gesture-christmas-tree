/**
 * composePhotoTexture.ts
 * ------------------------------------------------------------------
 * 把一张图片预合成成「图片铺满 + 四周一圈细白边」的卡片纹理。
 *
 * 为什么用 Canvas 预合成而不是双层 mesh：
 * - 白边只有 2.5% 宽，双层 mesh 的贴合边在 mipmap 下会出现锯齿/缝；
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
  /** 白边占宽度的比例，默认 2.5% */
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

  // 1) 铺白底
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, width, height);

  // 2) 按 contain 把图片画在内部，四周留出细白边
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
