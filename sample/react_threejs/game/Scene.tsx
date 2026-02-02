import { useRef, useState, useEffect, useCallback } from 'react';
import { useFrame } from '@react-three/fiber';
import type { Mesh } from 'three';
import { Player, Collectible, Ground } from './objects';

const COLORS = ['#e94560', '#f7b731', '#26de81', '#a55eea', '#fc5c65'];
const SPEED = 4;
const COLLECT_DIST = 0.8;
const NUM_COLLECTIBLES = 5;

function randomPos(): [number, number, number] {
  return [(Math.random() - 0.5) * 8, 0, (Math.random() - 0.5) * 8];
}

function initCollectibles() {
  return Array.from({ length: NUM_COLLECTIBLES }, (_, i) => ({
    id: i,
    position: randomPos(),
    color: COLORS[i % COLORS.length],
  }));
}

interface Props {
  onScore: () => void;
}

export default function Scene({ onScore }: Props) {
  const playerRef = useRef<Mesh>(null!);
  const keysRef = useRef<Record<string, boolean>>({});
  const [collectibles, setCollectibles] = useState(initCollectibles);

  useEffect(() => {
    const down = (e: KeyboardEvent) => { keysRef.current[e.key] = true; };
    const up = (e: KeyboardEvent) => { keysRef.current[e.key] = false; };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
    };
  }, []);

  const handleCollect = useCallback((id: number) => {
    setCollectibles((prev) =>
      prev.map((c) => (c.id === id ? { ...c, position: randomPos() } : c))
    );
    onScore();
  }, [onScore]);

  useFrame((_, delta) => {
    const keys = keysRef.current;
    const player = playerRef.current;
    if (!player) return;

    let dx = 0;
    let dz = 0;
    if (keys['ArrowLeft'] || keys['a']) dx -= 1;
    if (keys['ArrowRight'] || keys['d']) dx += 1;
    if (keys['ArrowUp'] || keys['w']) dz -= 1;
    if (keys['ArrowDown'] || keys['s']) dz += 1;

    player.position.x += dx * SPEED * delta;
    player.position.z += dz * SPEED * delta;

    for (const c of collectibles) {
      const dist = Math.hypot(
        player.position.x - c.position[0],
        player.position.z - c.position[2]
      );
      if (dist < COLLECT_DIST) {
        handleCollect(c.id);
      }
    }
  });

  return (
    <>
      <Player ref={playerRef} position={[0, 0, 0]} />
      {collectibles.map((c) => (
        <Collectible key={c.id} position={c.position} color={c.color} />
      ))}
      <Ground />
    </>
  );
}
