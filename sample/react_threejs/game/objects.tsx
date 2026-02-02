import { forwardRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { useRef } from 'react';
import type { Mesh } from 'three';

interface PlayerProps {
  position: [number, number, number];
}

export const Player = forwardRef<Mesh, PlayerProps>(({ position }, ref) => (
  <mesh ref={ref} position={position} castShadow>
    <boxGeometry args={[0.6, 0.6, 0.6]} />
    <meshStandardMaterial color="#53d8fb" />
  </mesh>
));

Player.displayName = 'Player';

interface CollectibleProps {
  position: [number, number, number];
  color: string;
}

export function Collectible({ position, color }: CollectibleProps) {
  const meshRef = useRef<Mesh>(null!);

  useFrame((_, delta) => {
    meshRef.current.rotation.y += delta * 2;
    meshRef.current.rotation.x += delta * 0.5;
  });

  return (
    <mesh ref={meshRef} position={position} castShadow>
      <sphereGeometry args={[0.25, 16, 16]} />
      <meshStandardMaterial color={color} />
    </mesh>
  );
}

export function Ground() {
  return (
    <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.3, 0]} receiveShadow>
      <planeGeometry args={[20, 20]} />
      <meshStandardMaterial color="#16213e" />
    </mesh>
  );
}
