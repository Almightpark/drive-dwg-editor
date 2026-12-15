// AutoCAD Color Index -> CSS colour. 1-9 are fixed; 10-249 follow the hue/value/saturation grid; 250-255 greys.
const FIXED = ['#000000', '#ff0000', '#ffff00', '#00ff00', '#00ffff', '#0000ff', '#ff00ff', '#ffffff', '#808080', '#c0c0c0'];
const GREYS = [51, 91, 132, 173, 214, 255];
const VALUES = [1, 0.8, 0.6, 0.5, 0.3];

function hsv(h: number, s: number, v: number): string {
  const f = (n: number) => {
    const k = (n + h / 60) % 6;
    return Math.round(255 * (v - v * s * Math.max(0, Math.min(k, 4 - k, 1))));
  };
  return '#' + [f(5), f(3), f(1)].map((c) => c.toString(16).padStart(2, '0')).join('');
}

export const ACI: string[] = Array.from({ length: 256 }, (_, i) => {
  if (i < 10) return FIXED[i];
  if (i >= 250) { const g = GREYS[i - 250].toString(16).padStart(2, '0'); return '#' + g + g + g; }
  const hue = Math.floor((i - 10) / 10) * 15;
  const k = i % 10;
  return hsv(hue, k % 2 ? 0.5 : 1, VALUES[k >> 1]);
});

export const rgbCss = (rgb: number) => '#' + rgb.toString(16).padStart(6, '0');
