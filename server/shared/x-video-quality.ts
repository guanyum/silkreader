// Store the preference, never a level index. X uses a different ladder per clip.
export const xVideoQualities = ['default', 'low', '360p', '480p', '720p', '1080p', 'highest'] as const;
export type XVideoQuality = typeof xVideoQualities[number];

export function isXVideoQuality(value: unknown): value is XVideoQuality {
  return typeof value === 'string' && xVideoQualities.includes(value as XVideoQuality);
}

export const xVideoQualityLabels: Record<XVideoQuality, string> = {
  default: '默认', low: '最低码率', '360p': '360p', '480p': '480p', '720p': '720p', '1080p': '1080p', highest: '最高画质',
};
