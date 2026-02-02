import Phaser from 'phaser';

const PLAYER_SIZE = 24;
const PLAYER_SPEED = 200;
const COLLECTIBLE_RADIUS = 10;

export class Player extends Phaser.GameObjects.Rectangle {
  private cursors: Phaser.Types.Input.Keyboard.CursorKeys;

  constructor(scene: Phaser.Scene, x: number, y: number) {
    super(scene, x, y, PLAYER_SIZE, PLAYER_SIZE, 0x53d8fb);
    scene.add.existing(this);
    scene.physics.add.existing(this);

    const body = this.body as Phaser.Physics.Arcade.Body;
    body.setCollideWorldBounds(true);

    this.cursors = scene.input.keyboard!.createCursorKeys();
  }

  update() {
    const body = this.body as Phaser.Physics.Arcade.Body;
    body.setVelocity(0);

    if (this.cursors.left.isDown) body.setVelocityX(-PLAYER_SPEED);
    else if (this.cursors.right.isDown) body.setVelocityX(PLAYER_SPEED);

    if (this.cursors.up.isDown) body.setVelocityY(-PLAYER_SPEED);
    else if (this.cursors.down.isDown) body.setVelocityY(PLAYER_SPEED);
  }
}

export class Collectible extends Phaser.GameObjects.Arc {
  constructor(scene: Phaser.Scene) {
    const x = Phaser.Math.Between(20, scene.scale.width - 20);
    const y = Phaser.Math.Between(20, scene.scale.height - 20);
    super(scene, x, y, COLLECTIBLE_RADIUS, 0, 360, false, 0xf7b731);
    scene.add.existing(this);
    scene.physics.add.existing(this);
  }

  respawn(width: number, height: number) {
    this.setPosition(
      Phaser.Math.Between(20, width - 20),
      Phaser.Math.Between(20, height - 20)
    );
  }
}
