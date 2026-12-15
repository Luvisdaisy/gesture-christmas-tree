export type PreparedPhoto = { canvas: HTMLCanvasElement; thumbnail: string };

export async function preparePhoto(file: File, size: number): Promise<PreparedPhoto> {
  if (typeof createImageBitmap === "function") {
    const bitmap = await createImageBitmap(file).catch(() => null);
    if (bitmap) {
      try {
        return composePhoto(bitmap, size);
      } finally {
        bitmap.close();
      }
    }
  }

  const image = new Image();
  const url = URL.createObjectURL(file);
  try {
    image.src = url;
    await image.decode();
    return composePhoto(image, size);
  } finally {
    URL.revokeObjectURL(url);
  }
}

function composePhoto(
  image: HTMLImageElement | ImageBitmap,
  maxEdge: number,
): PreparedPhoto {
  const iw = "naturalWidth" in image ? image.naturalWidth : image.width;
  const ih = "naturalHeight" in image ? image.naturalHeight : image.height;
  if (!iw || !ih) throw new Error("Invalid photo dimensions");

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

  const thumb = document.createElement("canvas");
  const previewScale = 96 / maxEdge;
  thumb.width = Math.max(1, Math.round(canvas.width * previewScale));
  thumb.height = Math.max(1, Math.round(canvas.height * previewScale));
  const preview = thumb.getContext("2d");
  if (!preview) throw new Error("Thumbnail canvas unavailable");
  preview.drawImage(canvas, 0, 0, thumb.width, thumb.height);
  return { canvas, thumbnail: thumb.toDataURL("image/png") };
}
