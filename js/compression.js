export async function compressMediaFile(file, { maxDimension = 1920, quality = 0.84, minBytes = 180 * 1024 } = {}) {
  if (!file || typeof document === 'undefined' || typeof createImageBitmap === 'undefined') {
    return file;
  }
  const type = String(file.type || '').toLowerCase();
  if (!type.startsWith('image/') || type === 'image/gif' || type === 'image/svg+xml') {
    return file;
  }
  if (file.size < minBytes) return file;

  try {
    const bitmap = await createImageBitmap(file);
    const { width, height } = bitmap;
    const largest = Math.max(width, height);
    const scale = largest > maxDimension ? maxDimension / largest : 1;
    const outW = Math.max(1, Math.round(width * scale));
    const outH = Math.max(1, Math.round(height * scale));

    const canvas = document.createElement('canvas');
    canvas.width = outW;
    canvas.height = outH;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      bitmap.close();
      return file;
    }
    ctx.drawImage(bitmap, 0, 0, outW, outH);
    bitmap.close();

    const targetMime = type === 'image/png' ? 'image/webp' : 'image/jpeg';
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, targetMime, quality));
    if (!blob || blob.size >= file.size * 0.92) return file;
    const ext = targetMime === 'image/webp' ? '.webp' : '.jpg';
    const baseName = String(file.name || 'image').replace(/\.[^.]+$/, '');
    return new File([blob], `${baseName}${ext}`, { type: targetMime, lastModified: Date.now() });
  } catch {
    return file;
  }
}
