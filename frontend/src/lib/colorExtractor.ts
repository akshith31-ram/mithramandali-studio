/**
 * Pure HTML5 Canvas dominant 5-color cinema palette extractor.
 * Zero external libraries, 100% offline.
 */

function toHex(r: number, g: number, b: number): string {
  return (
    '#' +
    [r, g, b]
      .map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0'))
      .join('')
      .toUpperCase()
  );
}

function colorDistSq(a: [number, number, number], b: [number, number, number]): number {
  const dr = a[0] - b[0];
  const dg = a[1] - b[1];
  const db = a[2] - b[2];
  return dr * dr + dg * dg + db * db;
}

export async function extractCinemaPalette(
  imageUrl: string,
  count = 5
): Promise<string[]> {
  if (!imageUrl) return [];

  const img = new Image();
  img.crossOrigin = 'anonymous';
  await new Promise<void>((resolve, reject) => {
    img.onload = () => resolve();
    img.onerror = () => reject(new Error('Image load failed'));
    img.src = imageUrl;
  });

  const sampleSize = 64;
  const canvas = document.createElement('canvas');
  canvas.width = sampleSize;
  canvas.height = sampleSize;
  const ctx = canvas.getContext('2d');
  if (!ctx) return [];

  ctx.drawImage(img, 0, 0, sampleSize, sampleSize);
  let data: Uint8ClampedArray;
  try {
    data = ctx.getImageData(0, 0, sampleSize, sampleSize).data;
  } catch {
    return [];
  }

  // Quantize into 16-step RGB buckets
  const buckets = new Map<string, { r: number; g: number; b: number; n: number }>();
  for (let i = 0; i < data.length; i += 4) {
    const a = data[i + 3];
    if (a < 180) continue;
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    const qr = Math.round(r / 24) * 24;
    const qg = Math.round(g / 24) * 24;
    const qb = Math.round(b / 24) * 24;
    const key = `${qr},${qg},${qb}`;
    const cur = buckets.get(key);
    if (cur) {
      cur.r += r;
      cur.g += g;
      cur.b += b;
      cur.n += 1;
    } else {
      buckets.set(key, { r, g, b, n: 1 });
    }
  }

  const sorted = Array.from(buckets.values())
    .sort((a, b) => b.n - a.n)
    .map((b) => [b.r / b.n, b.g / b.n, b.b / b.n] as [number, number, number]);

  // Pick distinct dominant colors (greedy distance filter)
  const chosen: Array<[number, number, number]> = [];
  for (const rgb of sorted) {
    if (chosen.length >= count) break;
    const tooClose = chosen.some((c) => colorDistSq(c, rgb) < 2200);
    if (!tooClose) chosen.push(rgb);
  }
  for (const rgb of sorted) {
    if (chosen.length >= count) break;
    if (!chosen.includes(rgb)) chosen.push(rgb);
  }

  return chosen.map(([r, g, b]) => toHex(r, g, b));
}
