import React, { useEffect, useState } from 'react';

interface CapsuleSpec {
  id: string;
  width: number;
  height: number;
  radius: number;
  bezel: number;
  scale: number;
}

/**
 * Generates a single subtle convex-squircle displacement map ONLY for compact
 * uniform capsule controls (never stretched over large panels or sidebars).
 * Zero pointermove listeners, zero spotlight blobs, zero per-frame JS cost.
 */
const CAPSULE_SPEC: CapsuleSpec = {
  id: 'lg-refract-pill',
  width: 180,
  height: 44,
  radius: 22,
  bezel: 10,
  scale: 5,
};

function buildCapsuleMapUri(spec: CapsuleSpec): string {
  const { width, height, radius, bezel } = spec;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  const img = ctx.createImageData(width, height);
  const data = img.data;
  const hw = width / 2;
  const hh = height / 2;
  const r = Math.min(radius, hw, hh);
  const b = Math.max(4, bezel);

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const px = x + 0.5 - hw;
      const py = y + 0.5 - hh;

      const qx = Math.abs(px) - (hw - r);
      const qy = Math.abs(py) - (hh - r);
      const ox = Math.max(qx, 0);
      const oy = Math.max(qy, 0);
      const outsideDist = Math.hypot(ox, oy);
      const insideDist = Math.min(Math.max(qx, qy), 0);
      const sd = outsideDist + insideDist - r;

      let nx = 0;
      let ny = 0;
      let strength = 0;

      if (sd <= 0 && sd > -b) {
        if (ox > 0 || oy > 0) {
          const len = Math.max(1e-4, Math.hypot(ox, oy));
          nx = (ox / len) * (px < 0 ? -1 : 1);
          ny = (oy / len) * (py < 0 ? -1 : 1);
        } else if (qx > qy) {
          nx = px < 0 ? -1 : 1;
        } else {
          ny = py < 0 ? -1 : 1;
        }
        const t = 1 + sd / b;
        const oneMinus = Math.max(0, 1 - t);
        const squircle = Math.pow(Math.max(0, 1 - Math.pow(oneMinus, 4)), 0.25);
        strength = squircle * t;
      }

      const idx = (y * width + x) * 4;
      data[idx] = Math.max(0, Math.min(255, Math.round(128 + nx * strength * 127)));
      data[idx + 1] = Math.max(0, Math.min(255, Math.round(128 + ny * strength * 127)));
      data[idx + 2] = 0;
      data[idx + 3] = 255;
    }
  }

  ctx.putImageData(img, 0, 0);
  return canvas.toDataURL('image/png');
}

export const LiquidGlassFilters: React.FC = React.memo(() => {
  const [mapUri, setMapUri] = useState<string>('');

  useEffect(() => {
    try {
      setMapUri(buildCapsuleMapUri(CAPSULE_SPEC));
    } catch {
      // degrade cleanly to standard backdrop-filter blur
    }
  }, []);

  if (!mapUri) return null;

  return (
    <svg
      aria-hidden="true"
      focusable="false"
      style={{
        position: 'fixed',
        width: 0,
        height: 0,
        pointerEvents: 'none',
        overflow: 'hidden',
      }}
    >
      <defs>
        <filter
          id={CAPSULE_SPEC.id}
          x="0%"
          y="0%"
          width="100%"
          height="100%"
          colorInterpolationFilters="sRGB"
        >
          <feImage
            href={mapUri}
            x="0%"
            y="0%"
            width="100%"
            height="100%"
            preserveAspectRatio="none"
            result="dispMap"
          />
          <feDisplacementMap
            in="SourceGraphic"
            in2="dispMap"
            scale={CAPSULE_SPEC.scale}
            xChannelSelector="R"
            yChannelSelector="G"
            result="refracted"
          />
          <feColorMatrix in="refracted" type="saturate" values="1.15" />
        </filter>
      </defs>
    </svg>
  );
});

LiquidGlassFilters.displayName = 'LiquidGlassFilters';
