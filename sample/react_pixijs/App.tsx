import { useRef, useEffect, useState } from 'react';
import { Application } from 'pixi.js';
import MainScene from './game/MainScene';
import './styles.css';

/**
 * Safe destroy for a Pixi v8 Application.
 *
 * Pixi v8's ResizePlugin.destroy calls `this._cancelResize()` — that field is
 * only wired up if you pass a `resizeTo` to `app.init(...)`, and even then it
 * isn't assigned until init fully resolves. Calling destroy BEFORE init
 * resolves (easy to do under React 19's strict-mode double effect) leaves
 * _cancelResize as `null` and throws "_cancelResize is not a function".
 *
 * We guard against that by only calling destroy after init has resolved, AND
 * we still wrap in try/catch as defense-in-depth — destroy is idempotent
 * from our side, and any residual Pixi cleanup noise must not crash React.
 */
function safeDestroyApp(app: Application): void {
  try {
    app.destroy({ removeView: true }, { children: true });
  } catch (err) {
    // eslint-disable-next-line no-console
    console.warn('[pixi] destroy threw during cleanup (ignored):', err);
  }
}

export default function App() {
  const containerRef = useRef<HTMLDivElement>(null);
  const [score, setScore] = useState(0);

  useEffect(() => {
    let scene: MainScene | null = null;
    let destroyed = false;
    let inited = false;

    const app = new Application();

    (async () => {
      await app.init({
        width: 480,
        height: 360,
        background: '#0f3460',
        antialias: true,
        // resizeTo wires up ResizePlugin._cancelResize so destroy() won't
        // throw "is not a function" when Pixi's cleanup runs.
        resizeTo: window,
      });

      // Mark init as done BEFORE the destroyed check so the cleanup function
      // (which may have already run under strict mode) can see inited=true if
      // it fires again after this point.
      inited = true;

      if (destroyed) {
        // Cleanup already ran while we were awaiting init. Clean up here
        // because the cleanup function skipped destroy (inited was false).
        safeDestroyApp(app);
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
      // Only destroy if init finished. If init is still pending, the async
      // IIFE above will see destroyed=true after init resolves and clean up
      // itself. Destroying a half-inited Pixi app throws internally.
      if (inited) {
        safeDestroyApp(app);
      }
    };
  }, []);

  return (
    <div className="app">
      <div className="hud">Score: {score}</div>
      <div ref={containerRef} className="game-container" />
    </div>
  );
}
