import { AssetItem, AssetMetadata, ModuleId } from '@/lib/types';

export const ASSET_CATEGORY_META: Array<{
  key: string;
  label: string;
  shortLabel: string;
}> = [
  { key: 'image', label: 'Images', shortLabel: 'IMG' },
  { key: 'logo', label: 'Logos', shortLabel: 'LOGO' },
  { key: 'video', label: 'Video Plates', shortLabel: 'VID' },
  { key: 'audio', label: 'Audio Clips', shortLabel: 'AUD' },
  { key: 'model_3d', label: '3D Models', shortLabel: '3D' },
  { key: 'font', label: 'Fonts', shortLabel: 'FONT' },
  { key: 'document', label: 'Documents', shortLabel: 'DOC' },
  { key: 'lut', label: 'LUTs (.cube)', shortLabel: 'LUT' },
  { key: 'other', label: 'Other', shortLabel: 'FILE' },
];

export function getCategoryLabel(cat: string): string {
  const found = ASSET_CATEGORY_META.find((c) => c.key === cat);
  return found ? found.label : cat || 'Other';
}

export function getCategoryBadge(cat: string): string {
  const found = ASSET_CATEGORY_META.find((c) => c.key === cat);
  return found ? found.shortLabel : 'FILE';
}

export function parseAssetMetadata(raw: string | undefined | null): AssetMetadata {
  if (!raw) return {};
  try {
    const obj = JSON.parse(raw);
    return obj && typeof obj === 'object' ? (obj as AssetMetadata) : {};
  } catch {
    return {};
  }
}

export function parseAssetTags(tagsJson: string | undefined | null, legacyTags?: string): string[] {
  if (tagsJson) {
    try {
      const arr = JSON.parse(tagsJson);
      if (Array.isArray(arr)) {
        return arr.map((x) => String(x).trim()).filter(Boolean);
      }
    } catch {
      // fallback
    }
  }
  if (legacyTags) {
    return legacyTags.split(',').map((s) => s.trim()).filter(Boolean);
  }
  return [];
}

export function resolveAssetFileUrl(asset: AssetItem): string {
  if (asset.source_type === 'google_drive' && asset.drive_view_url) {
    return asset.drive_view_url;
  }
  return asset.file_url || `/api/assets/${asset.project_id}/${asset.id}/file`;
}

export function resolveAssetThumbUrl(asset: AssetItem): string {
  if (asset.thumb_url) return asset.thumb_url;
  if (asset.thumbnail_path) return `/api/assets/${asset.project_id}/${asset.id}/thumb`;
  if (asset.source_type !== 'google_drive' && (asset.category === 'image' || asset.category === 'logo')) {
    return resolveAssetFileUrl(asset);
  }
  return '';
}

export function routeForBacklink(entityType: string): ModuleId | null {
  const et = (entityType || '').toLowerCase();
  if (et === 'scene') return 'screenplay';
  if (et === 'shot') return 'shot-list';
  if (et === 'storyboard') return 'storyboard';
  if (et === 'character' || et === 'location') return 'story-lab';
  if (et === 'task') return 'production';
  if (et === 'mind_node') return 'mind-maps';
  return null;
}

export const CHECKERBOARD_STYLE: React.CSSProperties = {
  backgroundColor: '#1a1d24',
  backgroundImage:
    'linear-gradient(45deg, #242934 25%, transparent 25%), linear-gradient(-45deg, #242934 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #242934 75%), linear-gradient(-45deg, transparent 75%, #242934 75%)',
  backgroundSize: '16px 16px',
  backgroundPosition: '0 0, 0 8px, 8px -8px, -8px 0px',
};
