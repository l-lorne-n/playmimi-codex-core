/**
 * PixiJS 2D Game - Main Entry
 */

import { Application } from 'pixi.js';
import { Engine } from './engine/Engine';
import { MainScene } from './game/MainScene';
import { PlatformBridge } from './platform/Bridge';

async function main() {
  // Remove loading indicator
  const loading = document.querySelector('.loading');
  if (loading) loading.remove();

  // Create PixiJS Application
  const app = new Application();
  
  await app.init({
    width: window.innerWidth,
    height: window.innerHeight,
    backgroundColor: 0x0a0a15,
    antialias: true,
    resolution: window.devicePixelRatio || 1,
    autoDensity: true,
  });

  // Add canvas to container
  const container = document.getElementById('game-container');
  if (container) {
    container.appendChild(app.canvas);
  }

  // Initialize platform bridge
  const bridge = new PlatformBridge();

  // Create engine
  const engine = new Engine(app);

  // Create main scene
  const scene = new MainScene(engine);
  engine.setScene(scene);

  // Handle resize
  window.addEventListener('resize', () => {
    app.renderer.resize(window.innerWidth, window.innerHeight);
    scene.onResize(window.innerWidth, window.innerHeight);
  });

  // Notify platform that game is ready
  bridge.sendReady();

  // Listen for platform commands
  bridge.onCommand((cmd) => {
    switch (cmd.type) {
      case 'play':
        engine.play();
        break;
      case 'pause':
        engine.pause();
        break;
      case 'reset':
        engine.reset();
        break;
    }
  });

  // Start the game
  engine.start();

  // Focus canvas for keyboard input
  app.canvas.focus();
  app.canvas.tabIndex = 0;
}

main().catch(console.error);
