/* Browser-side photo shrink for uploads: a 3-5 MB phone camera shot becomes a
   ≤800px WebP/JPEG of ~60-150 KB, so it clears MAX_UPLOAD_BYTES (server/routes/settings.js:28)
   and the express.json 10mb body cap (server/index.js:33) instead of being rejected. */
const webpProbe = (() => {
  try {
    const c = document.createElement('canvas');
    c.width = c.height = 1;
    // An unsupported toDataURL type falls back to image/png, so a true result is reliable.
    return c.toDataURL('image/webp', 0.5).startsWith('data:image/webp');
  } catch {
    return false;
  }
})();

export async function compressImage(file, { maxEdge = 800, quality = 0.82 } = {}) {
  const fromBytes = file.size || 0;
  let bmp = null;
  let img = null;
  let objectUrl = '';
  try {
    if (typeof createImageBitmap === 'function') {
      // 'from-image' bakes the EXIF rotation in; phone JPEGs are usually orientation 5-8.
      bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
    } else {
      objectUrl = URL.createObjectURL(file);
      img = await new Promise((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('decode'));
        el.src = objectUrl;
      });
    }
    const w = bmp ? bmp.width : img.naturalWidth;
    const h = bmp ? bmp.height : img.naturalHeight;
    if (!w || !h) throw new Error('decode');

    const scale = Math.min(1, maxEdge / Math.max(w, h));
    const dw = Math.max(1, Math.round(w * scale));
    const dh = Math.max(1, Math.round(h * scale));
    const canvas = document.createElement('canvas');
    canvas.width = dw;
    canvas.height = dh;
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    const mime = webpProbe ? 'image/webp' : 'image/jpeg';
    // toBlob/toDataURL('image/jpeg') composites transparency onto black.
    if (!webpProbe) {
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, dw, dh);
    }
    ctx.drawImage(bmp || img, 0, 0, dw, dh);

    const dataUrl = canvas.toDataURL(mime, quality);
    if (!dataUrl.startsWith(`data:${mime};base64,`)) throw new Error('encode');
    const b64 = dataUrl.slice(dataUrl.indexOf(',') + 1);
    const pad = b64.endsWith('==') ? 2 : b64.endsWith('=') ? 1 : 0;
    return { dataUrl, mime, fromBytes, toBytes: Math.max(0, Math.floor(b64.length * 3 / 4) - pad) };
  } finally {
    bmp?.close?.();
    if (objectUrl) URL.revokeObjectURL(objectUrl);
  }
}

/* Center-crop a square and rasterize it to exact-size PNG data URLs. Chrome/Android
   and iOS need clean 192x192 / 512x512 PNGs for a reliable home-screen install icon.
   Done in the browser with <canvas> so the server needs no image-processing deps. */
export async function makePwaIcons(file, sizes = [192, 512]) {
  let bmp = null;
  let img = null;
  let objectUrl = '';
  try {
    if (typeof createImageBitmap === 'function') {
      bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
    } else {
      objectUrl = URL.createObjectURL(file);
      img = await new Promise((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('decode'));
        el.src = objectUrl;
      });
    }
    const w = bmp ? bmp.width : img.naturalWidth;
    const h = bmp ? bmp.height : img.naturalHeight;
    if (!w || !h) throw new Error('decode');
    const side = Math.min(w, h);
    const sx = Math.floor((w - side) / 2);
    const sy = Math.floor((h - side) / 2);
    const out = {};
    for (const size of sizes) {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = size;
      const ctx = canvas.getContext('2d');
      ctx.imageSmoothingQuality = 'high';
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, size, size);
      ctx.drawImage(bmp || img, sx, sy, side, side, 0, 0, size, size);
      const dataUrl = canvas.toDataURL('image/png');
      if (!dataUrl.startsWith('data:image/png;base64,')) throw new Error('encode');
      out[`png${size}`] = dataUrl;
    }
    return { png192: out.png192, png512: out.png512 };
  } finally {
    bmp?.close?.();
    if (objectUrl) URL.revokeObjectURL(objectUrl);
  }
}
