import Phaser from 'phaser';
import { Player, Collectible } from './entities';

const NUM_COLLECTIBLES = 5;

export default class MainScene extends Phaser.Scene {
  private player!: Player;
  private collectibles: Collectible[] = [];
  private score = 0;

  constructor() {
    super({ key: 'MainScene' });
  }

  create() {
    this.score = 0;
    this.cameras.main.setBackgroundColor('#0f3460');

    this.player = new Player(
      this,
      this.scale.width / 2,
      this.scale.height / 2
    );

    this.collectibles = [];
    for (let i = 0; i < NUM_COLLECTIBLES; i++) {
      this.collectibles.push(new Collectible(this));
    }

    this.dispatchScore();
  }

  update() {
    this.player.update();

    const playerBody = this.player.body as Phaser.Physics.Arcade.Body;

    for (const c of this.collectibles) {
      const cBody = c.body as Phaser.Physics.Arcade.Body;
      if (
        Phaser.Math.Distance.Between(
          playerBody.center.x,
          playerBody.center.y,
          cBody.center.x,
          cBody.center.y
        ) < 24
      ) {
        this.score++;
        c.respawn(this.scale.width, this.scale.height);
        this.dispatchScore();
      }
    }
  }

  private dispatchScore() {
    window.dispatchEvent(
      new CustomEvent('phaser-score', { detail: this.score })
    );
  }
}
