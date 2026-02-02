import { useRef, useEffect, useState } from 'react';
import { Application } from 'pixi.js';
import MainScene from './game/MainScene';
import './styles.css';

export default function App() {
  const containerRef = useRef<HTMLDivElement>(null);
  const [score, setScore] = useState(0);

  useEffect(() => {
    let scene: MainScene | null = null;
    let destroyed = false;

    const app = new Application();

    (async () => {
      await app.init({
        width: 480,
        height: 360,
        background: '#0f3460',
        antialias: true,
      });

      if (destroyed) {
        app.destroy(true);
        return;
      }

      containerRef.current!.appendChild(app.canvas);

      scene = new MainScene(app, setScore);
      scene.init();

      app.ticker.add((ticker) => {
        scene?.update(ticker.deltaTime);
      });
    })();

    return () => {
      destroyed = true;
      scene?.destroy();
      app.destroy(true);
    };
  }, []);

  return (
    <div className="app">
      <div className="hud">Score: {score}</div>
      <div ref={containerRef} className="game-container" />
    </div>
  );
}
