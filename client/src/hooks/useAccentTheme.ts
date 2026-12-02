import { useEffect } from 'react';

function hexToRgb(hex: string): { r: number; g: number; b: number } | null {
  const clean = hex.replace('#', '').trim();
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return null;
  return {
    r: Number.parseInt(clean.slice(0, 2), 16),
    g: Number.parseInt(clean.slice(2, 4), 16),
    b: Number.parseInt(clean.slice(4, 6), 16),
  };
}

function getContrastFg(hex: string): string {
  const rgb = hexToRgb(hex);
  if (!rgb) return '#ffffff';
  const luminance = (0.299 * rgb.r + 0.587 * rgb.g + 0.114 * rgb.b) / 255;
  return luminance > 0.62 ? '#090d16' : '#ffffff';
}

function adjustRgb(hex: string, delta: number): string {
  const rgb = hexToRgb(hex);
  if (!rgb) return hex;
  const clamp = (n: number) => Math.max(0, Math.min(255, n));
  return `rgb(${clamp(rgb.r + delta)}, ${clamp(rgb.g + delta)}, ${clamp(rgb.b + delta)})`;
}

export function useAccentTheme(
  primaryColor: string,
  detailColor: string,
  surfaceColor: string
): void {
  useEffect(() => {
    const root = document.documentElement;
    const pRgb = hexToRgb(primaryColor) || { r: 37, g: 99, b: 235 };
    const dRgb = hexToRgb(detailColor) || { r: 6, g: 182, b: 212 };

    root.style.setProperty('--ui-primary', primaryColor);
    root.style.setProperty('--ui-primary-fg', getContrastFg(primaryColor));
    root.style.setProperty('--ui-primary-soft', `rgba(${pRgb.r}, ${pRgb.g}, ${pRgb.b}, 0.13)`);
    root.style.setProperty('--ui-primary-ring', `rgba(${pRgb.r}, ${pRgb.g}, ${pRgb.b}, 0.35)`);
    root.style.setProperty('--ui-primary-hover', adjustRgb(primaryColor, -18));

    root.style.setProperty('--ui-detail', detailColor);
    root.style.setProperty('--ui-detail-fg', getContrastFg(detailColor));
    root.style.setProperty('--ui-detail-soft', `rgba(${dRgb.r}, ${dRgb.g}, ${dRgb.b}, 0.14)`);

    root.style.setProperty('--ui-surface', surfaceColor);
    root.style.setProperty('--ui-surface-card', adjustRgb(surfaceColor, 10));
    root.style.setProperty('--ui-surface-elevated', adjustRgb(surfaceColor, 20));
  }, [primaryColor, detailColor, surfaceColor]);
}
