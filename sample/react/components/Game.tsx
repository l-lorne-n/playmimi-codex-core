import { useRef, useEffect, useCallback } from 'react';
import {
  CANVAS_WIDTH, CANVAS_HEIGHT, TARGET_RADIUS,
  MAX_TARGETS, SPAWN_INTERVAL,
  randomInRange, distance, randomColor,
} from '../utils/helpers';

interface Target {
  x: number;
  y: number;
  radius: number;
  color: string;
  createdAt: number;
}

interface Props {
  onScore: () => void;
  onGameOver: () => void;
  running: boolean;
}

function spawnTarget(now: number): Target {
  return {
    x: randomInRange(TARGET_RADIUS, CANVAS_WIDTH - TARGET_RADIUS),
    y: randomInRange(TARGET_RADIUS, CANVAS_HEIGHT - TARGET_RADIUS),
    radius: TARGET_RADIUS,
    color: randomColor(),
    createdAt: now,
  };
}

export default function Game({ onScore, onGameOver, running }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const targetsRef = useRef<Target[]>([]);
  const lastSpawnRef = useRef(0);

  const handleClick = useCallback((e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!running) return;
    const rect = canvasRef.current!.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;

    const idx = targetsRef.current.findIndex(
      (t) => distance(mx, my, t.x, t.y) < t.radius
    );
    if (idx !== -1) {
      targetsRef.current.splice(idx, 1);
      onScore();
    }
  }, [running, onScore]);

  useEffect(() => {
    if (!running) {
      targetsRef.current = [];
      lastSpawnRef.current = 0;
      return;
    }

    const canvas = canvasRef.current!;
    const ctx = canvas.getContext('2d')!;
    let animId: number;

    function loop(time: number) {
      // Spawn targets
      if (
        time - lastSpawnRef.current > SPAWN_INTERVAL &&
        targetsRef.current.length < MAX_TARGETS
      ) {
        targetsRef.current.push(spawnTarget(time));
        lastSpawnRef.current = time;
      }

      // Expire old targets (3 seconds lifetime)
      const expired = targetsRef.current.some((t) => time - t.createdAt > 3000);
      if (expired) {
        onGameOver();
        return;
      }

      // Draw
      ctx.clearRect(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT);
      ctx.fillStyle = '#0f3460';
      ctx.fillRect(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT);

      for (const t of targetsRef.current) {
        const age = (time - t.createdAt) / 3000;
        ctx.globalAlpha = 1 - age * 0.5;
        ctx.beginPath();
        ctx.arc(t.x, t.y, t.radius, 0, Math.PI * 2);
        ctx.fillStyle = t.color;
        ctx.fill();
        ctx.globalAlpha = 1;
      }

      animId = requestAnimationFrame(loop);
    }

    animId = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(animId);
  }, [running, onGameOver]);

  return (
    <canvas
      ref={canvasRef}
      width={CANVAS_WIDTH}
      height={CANVAS_HEIGHT}
      onClick={handleClick}
    />
  );
}
