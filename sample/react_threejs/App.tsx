import { useState, useCallback } from 'react';
import { Canvas } from '@react-three/fiber';
import Scene from './game/Scene';
import './styles.css';

export default function App() {
  const [score, setScore] = useState(0);

  const handleScore = useCallback(() => {
    setScore((s) => s + 1);
  }, []);

  return (
    <div className="app">
      <div className="hud">Score: {score}</div>
      <Canvas
        shadows
        camera={{ position: [0, 8, 8], fov: 50 }}
        style={{ width: '100vw', height: '100vh' }}
      >
        <ambientLight intensity={0.4} />
        <directionalLight
          position={[5, 10, 5]}
          intensity={1}
          castShadow
          shadow-mapSize-width={1024}
          shadow-mapSize-height={1024}
        />
        <Scene onScore={handleScore} />
      </Canvas>
    </div>
  );
}
