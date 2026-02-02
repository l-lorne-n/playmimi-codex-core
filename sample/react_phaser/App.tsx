import { useRef, useEffect, useState } from 'react';
import Phaser from 'phaser';
import MainScene from './game/MainScene';
import './styles.css';

export default function App() {
  const containerRef = useRef<HTMLDivElement>(null);
  const gameRef = useRef<Phaser.Game | null>(null);
  const [score, setScore] = useState(0);

  useEffect(() => {
    const handleScore = (e: Event) => {
      setScore((e as CustomEvent<number>).detail);
    };
    window.addEventListener('phaser-score', handleScore);

    const game = new Phaser.Game({
      type: Phaser.AUTO,
      parent: containerRef.current!,
      width: 480,
      height: 360,
      backgroundColor: '#0f3460',
      physics: {
        default: 'arcade',
        arcade: { gravity: { x: 0, y: 0 }, debug: false },
      },
      scene: [MainScene],
      scale: {
        mode: Phaser.Scale.FIT,
        autoCenter: Phaser.Scale.CENTER_BOTH,
      },
    });

    gameRef.current = game;

    return () => {
      window.removeEventListener('phaser-score', handleScore);
      game.destroy(true);
      gameRef.current = null;
    };
  }, []);

  return (
    <div className="app">
      <div className="hud">Score: {score}</div>
      <div ref={containerRef} className="game-container" />
    </div>
  );
}
