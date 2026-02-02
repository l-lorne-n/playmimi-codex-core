import { Graphics } from 'pixi.js';

const PLAYER_RADIUS = 14;
const PLAYER_SPEED = 3;
const COLLECTIBLE_RADIUS = 8;

export class Player {
  public graphic: Graphics;
  public x: number;
  public y: number;

  constructor(x: number, y: number) {
    this.x = x;
    this.y = y;
    this.graphic = new Graphics();
    this.draw();
  }

  private draw() {
    this.graphic.clear();
    this.graphic.circle(0, 0, PLAYER_RADIUS).fill({ color: 0x53d8fb });
    this.graphic.position.set(this.x, this.y);
  }

  move(dx: number, dy: number, dt: number, maxW: number, maxH: number) {
    this.x = Math.max(PLAYER_RADIUS, Math.min(maxW - PLAYER_RADIUS, this.x + dx * PLAYER_SPEED * dt));
    this.y = Math.max(PLAYER_RADIUS, Math.min(maxH - PLAYER_RADIUS, this.y + dy * PLAYER_SPEED * dt));
    this.graphic.position.set(this.x, this.y);
  }
}

export class Collectible {
  public graphic: Graphics;
  public x: number;
  public y: number;
  public readonly radius = COLLECTIBLE_RADIUS;

  constructor(maxW: number, maxH: number) {
    this.x = Math.random() * (maxW - 40) + 20;
    this.y = Math.random() * (maxH - 40) + 20;
    this.graphic = new Graphics();
    this.draw();
  }

  private draw() {
    this.graphic.clear();
    this.graphic.circle(0, 0, this.radius).fill({ color: 0xf7b731 });
    this.graphic.position.set(this.x, this.y);
  }

  respawn(maxW: number, maxH: number) {
    this.x = Math.random() * (maxW - 40) + 20;
    this.y = Math.random() * (maxH - 40) + 20;
    this.graphic.position.set(this.x, this.y);
  }
}
