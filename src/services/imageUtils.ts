/**
 * Client-side image resizing and JPEG compression for machine thumbnails
 * and fast Gemini Vision uploads over mobile gym networks.
 */

export interface PreparedScanImages {
  aiDataUrl: string;
  thumbDataUrl: string;
  width: number;
  height: number;
  method: 'bitmap' | 'objectUrl' | 'raw';
}

export interface PrepareScanOptions {
  aiMaxDimension?: number;
  thumbMaxDimension?: number;
  quality?: number;
  thumbQuality?: number;
  timeoutMs?: number;
  onStep?: (message: string) => void;
}

function fitDimensions(
  srcWidth: number,
  srcHeight: number,
  maxDimension: number,
): { width: number; height: number } {
  let width = srcWidth;
  let height = srcHeight;
  if (width > maxDimension || height > maxDimension) {
    if (width >= height) {
      height = Math.max(1, Math.round((height * maxDimension) / width));
      width = maxDimension;
    } else {
      width = Math.max(1, Math.round((width * maxDimension) / height));
      height = maxDimension;
    }
  }
  return { width, height };
}

function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  label: string,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`${label} timed out after ${timeoutMs}ms`));
    }, timeoutMs);

    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}

function renderToJpegPair(
  source: CanvasImageSource,
  srcWidth: number,
  srcHeight: number,
  aiMaxDimension: number,
  thumbMaxDimension: number,
  quality: number,
  thumbQuality: number,
): { aiDataUrl: string; thumbDataUrl: string; width: number; height: number } {
  const aiSize = fitDimensions(srcWidth, srcHeight, aiMaxDimension);
  const aiCanvas = document.createElement('canvas');
  aiCanvas.width = aiSize.width;
  aiCanvas.height = aiSize.height;
  const aiCtx = aiCanvas.getContext('2d');
  if (!aiCtx) {
    throw new Error('Could not initialize 2D canvas context');
  }
  aiCtx.drawImage(source, 0, 0, aiSize.width, aiSize.height);
  const aiDataUrl = aiCanvas.toDataURL('image/jpeg', quality);

  // Derive the smaller thumbnail directly from the already-resized AI canvas
  const thumbSize = fitDimensions(aiSize.width, aiSize.height, thumbMaxDimension);
  const thumbCanvas = document.createElement('canvas');
  thumbCanvas.width = thumbSize.width;
  thumbCanvas.height = thumbSize.height;
  const thumbCtx = thumbCanvas.getContext('2d');
  const thumbDataUrl = thumbCtx
    ? (thumbCtx.drawImage(aiCanvas, 0, 0, thumbSize.width, thumbSize.height),
      thumbCanvas.toDataURL('image/jpeg', thumbQuality))
    : aiDataUrl;

  return {
    aiDataUrl,
    thumbDataUrl,
    width: aiSize.width,
    height: aiSize.height,
  };
}

async function decodeWithBitmap(
  file: File,
  aiMaxDimension: number,
  thumbMaxDimension: number,
  quality: number,
  thumbQuality: number,
): Promise<PreparedScanImages> {
  if (typeof createImageBitmap !== 'function') {
    throw new Error('createImageBitmap unavailable');
  }
  const bitmap = await createImageBitmap(file);
  try {
    const rendered = renderToJpegPair(
      bitmap,
      bitmap.width,
      bitmap.height,
      aiMaxDimension,
      thumbMaxDimension,
      quality,
      thumbQuality,
    );
    return { ...rendered, method: 'bitmap' };
  } finally {
    bitmap.close();
  }
}

async function decodeWithObjectUrl(
  file: File,
  aiMaxDimension: number,
  thumbMaxDimension: number,
  quality: number,
  thumbQuality: number,
): Promise<PreparedScanImages> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Failed to decode image via object URL'));
      el.src = url;
    });
    const rendered = renderToJpegPair(
      img,
      img.naturalWidth || img.width,
      img.naturalHeight || img.height,
      aiMaxDimension,
      thumbMaxDimension,
      quality,
      thumbQuality,
    );
    return { ...rendered, method: 'objectUrl' };
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * Single-pass, timeout-safe compression for mobile camera photos.
 * Decodes the raw file at most once (preferring createImageBitmap, then
 * Object URL + Image), derives the thumbnail from the resized AI canvas,
 * and falls back to raw data URL for <=4 MB files (e.g., HEIC).
 */
export async function prepareScanImages(
  file: File,
  options?: PrepareScanOptions,
): Promise<PreparedScanImages> {
  const aiMaxDimension = options?.aiMaxDimension ?? 768;
  const thumbMaxDimension = options?.thumbMaxDimension ?? 320;
  const quality = options?.quality ?? 0.72;
  const thumbQuality = options?.thumbQuality ?? 0.65;
  const timeoutMs = options?.timeoutMs ?? 6000;

  const onStep = options?.onStep;

  try {
    return await withTimeout(
      (async () => {
        try {
          onStep?.('Decoding photo (bitmap)…');
          return await decodeWithBitmap(
            file,
            aiMaxDimension,
            thumbMaxDimension,
            quality,
            thumbQuality,
          );
        } catch {
          onStep?.('Decoding photo (fallback)…');
          return await decodeWithObjectUrl(
            file,
            aiMaxDimension,
            thumbMaxDimension,
            quality,
            thumbQuality,
          );
        }
      })(),
      timeoutMs,
      'Image compression',
    );
  } catch (err) {
    // Graceful fallback for formats browsers can't draw to canvas (e.g. HEIC)
    if (file.size <= 4 * 1024 * 1024) {
      onStep?.('Using raw photo fallback…');
      const rawDataUrl = await readFileAsDataUrl(file, 4000);
      return {
        aiDataUrl: rawDataUrl,
        thumbDataUrl: rawDataUrl,
        width: 0,
        height: 0,
        method: 'raw',
      };
    }
    throw new Error(
      err instanceof Error ? err.message : 'Failed to compress image',
      { cause: err },
    );
  }
}

export async function compressImageFile(
  file: File,
  maxDimension = 480,
  quality = 0.72,
): Promise<string> {
  const prepared = await prepareScanImages(file, {
    aiMaxDimension: maxDimension,
    thumbMaxDimension: maxDimension,
    quality,
  });
  return prepared.aiDataUrl;
}

export function readFileAsDataUrl(
  file: File,
  timeoutMs = 4000,
): Promise<string> {
  return withTimeout(
    new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        if (typeof reader.result === 'string') {
          resolve(reader.result);
        } else {
          reject(new Error('Could not read image file'));
        }
      };
      reader.onerror = () => reject(new Error('Failed to read image file'));
      reader.onabort = () => reject(new Error('Reading image file was aborted'));
      reader.readAsDataURL(file);
    }),
    timeoutMs,
    'File read',
  );
}

export function compressDataUrl(
  dataUrl: string,
  maxDimension = 480,
  quality = 0.72,
): Promise<string> {
  return withTimeout(
    new Promise<string>((resolve, reject) => {
      const img = new Image();
      img.onload = () => {
        const size = fitDimensions(img.width, img.height, maxDimension);
        const canvas = document.createElement('canvas');
        canvas.width = size.width;
        canvas.height = size.height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(dataUrl);
          return;
        }
        ctx.drawImage(img, 0, 0, size.width, size.height);
        resolve(canvas.toDataURL('image/jpeg', quality));
      };
      img.onerror = () => reject(new Error('Failed to decode image'));
      img.src = dataUrl;
    }),
    6000,
    'Data URL compression',
  );
}

export function stripDataUrlPrefix(dataUrl: string): {
  mimeType: string;
  base64: string;
} {
  const match = /^data:([^;]+);base64,(.+)$/.exec(dataUrl);
  if (!match) {
    return { mimeType: 'image/jpeg', base64: dataUrl };
  }
  return { mimeType: match[1], base64: match[2] };
}
