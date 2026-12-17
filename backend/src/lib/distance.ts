/** 捕獲できる距離（m）。鎮魂も同じ。13m から 20m に広げた（近づきすぎず、立ち止まって操作できるように）。固定配置・計算配置で共通。frontend/app.js の CAPTURE_RADIUS_M と揃えること */
export const CAPTURE_RADIUS_M = 20;

export function distanceMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6_371_000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

/** 地図上の座標として正しいか（数値・有限・緯度±90・経度±180）。受け取った座標は必ずこれで確かめる */
export function isValidCoord(lat: unknown, lon: unknown): boolean {
  return typeof lat === 'number' && typeof lon === 'number'
    && Number.isFinite(lat) && Number.isFinite(lon)
    && lat >= -90 && lat <= 90 && lon >= -180 && lon <= 180;
}
