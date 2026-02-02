import { Application, Container } from 'pixi.js';
import { Player } from './entities';
import { Collectible } from './entities';

const NUM_COLLECTIBLES = 5;
const COLLECT_DISTANCE = 24;

export default class MainScene {
  private app: Application;
  private onScore: (score: number) => void;
  private container: Container;
  private player!: Player;
  private collectibles: Collectible[] = [];
  private score = 0;
  private keys: Record<string, boolean> = {};

  constructor(app: Application, onScore: (score: number) => void) {
    this.app = app;
    this.onScore = onScore;
    this.container = new Container();
    this.app.stage.addChild(this.container);
    this.handleKeyDown = this.handleKeyDown.bind(this);
    this.handleKeyUp = this.handleKeyUp.bind(this);
  }

  init() {
    const { width, height } = this.app.screen;

    this.player = new Player(width / 2, height / 2);
    this.container.addChild(this.player.graphic);

    for (let i = 0; i < NUM_COLLECTIBLES; i++) {
      const c = new Collectible(width, height);
      this.collectibles.push(c);
      this.container.addChild(c.graphic);
    }

    window.addEventListener('keydown', this.handleKeyDown);
    window.addEventListener('keyup', this.handleKeyUp);
  }

  update(dt: number) {
    let dx = 0;
    let dy = 0;
    if (this.keys['ArrowLeft'] || this.keys['a']) dx -= 1;
    if (this.keys['ArrowRight'] || this.keys['d']) dx += 1;
    if (this.keys['ArrowUp'] || this.keys['w']) dy -= 1;
    if (this.keys['ArrowDown'] || this.keys['s']) dy += 1;

    const { width, height } = this.app.screen;
    this.player.move(dx, dy, dt, width, height);

    for (const c of this.collectibles) {
      const dist = Math.hypot(this.player.x - c.x, this.player.y - c.y);
      if (dist < COLLECT_DISTANCE) {
        this.score++;
        c.respawn(width, height);
        this.onScore(this.score);
      }
    }
  }

  destroy() {
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
    this.container.destroy({ children: true });
  }

  private handleKeyDown(e: KeyboardEvent) {
    this.keys[e.key] = true;
  }

  private handleKeyUp(e: KeyboardEvent) {
    this.keys[e.key] = false;
  }
}
