export const CANVAS_WIDTH = 480;
export const CANVAS_HEIGHT = 360;
export const TARGET_RADIUS = 18;
export const MAX_TARGETS = 5;
export const SPAWN_INTERVAL = 1500;

export const COLORS = [
  '#e94560', '#0f3460', '#16213e', '#53d8fb',
  '#f7b731', '#26de81', '#fc5c65', '#a55eea',
];

export function randomInRange(min: number, max: number): number {
  return Math.random() * (max - min) + min;
}

export function distance(x1: number, y1: number, x2: number, y2: number): number {
  return Math.sqrt((x2 - x1) ** 2 + (y2 - y1) ** 2);
}

export function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export function randomColor(): string {
  return COLORS[Math.floor(Math.random() * COLORS.length)];
}
