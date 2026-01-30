import Phaser from 'phaser'

// 游戏常量
const TILE_SIZE = 32
const MAP_WIDTH = 20
const MAP_HEIGHT = 15
const PLAYER_SPEED = 200

// 颜色
const COLORS = {
  floor: 0x2d3436,
  wall: 0x636e72,
  player: 0x00ff88,
  coin: 0xffd700,
  enemy: 0xff6b6b,
}

interface Player {
  x: number
  y: number
  sprite: Phaser.GameObjects.Rectangle
}

interface Coin {
  x: number
  y: number
  sprite: Phaser.GameObjects.Arc
}

interface Enemy {
  x: number
  y: number
  sprite: Phaser.GameObjects.Rectangle
  vx: number
  vy: number
}

export class MainScene extends Phaser.Scene {
  private player!: Player
  private coins: Coin[] = []
  private enemies: Enemy[] = []
  private map: number[][] = []
  private cursors!: Phaser.Types.Input.Keyboard.CursorKeys
  private wasd!: { W: Phaser.Input.Keyboard.Key; A: Phaser.Input.Keyboard.Key; S: Phaser.Input.Keyboard.Key; D: Phaser.Input.Keyboard.Key }
  private score = 0
  private scoreText!: Phaser.GameObjects.Text
  private gameOver = false

  constructor() {
    super({ key: 'MainScene' })
  }

  create() {
    // 生成地图
    this.generateMap()
    
    // 绘制地图
    this.drawMap()
    
    // 创建玩家
    this.createPlayer()
    
    // 创建金币
    this.createCoins(10)
    
    // 创建敌人
    this.createEnemies(3)
    
    // 设置输入
    this.cursors = this.input.keyboard!.createCursorKeys()
    this.wasd = {
      W: this.input.keyboard!.addKey(Phaser.Input.Keyboard.KeyCodes.W),
      A: this.input.keyboard!.addKey(Phaser.Input.Keyboard.KeyCodes.A),
      S: this.input.keyboard!.addKey(Phaser.Input.Keyboard.KeyCodes.S),
      D: this.input.keyboard!.addKey(Phaser.Input.Keyboard.KeyCodes.D),
    }
    
    // 自动聚焦
    this.game.canvas.focus()
    this.input.on('pointerdown', () => this.game.canvas.focus())
    
    // 创建 UI
    this.createUI()
    
    // 设置摄像机
    this.cameras.main.setBounds(0, 0, MAP_WIDTH * TILE_SIZE, MAP_HEIGHT * TILE_SIZE)
    this.cameras.main.startFollow(this.player.sprite, true, 0.1, 0.1)
  }

  generateMap() {
    this.map = []
    for (let y = 0; y < MAP_HEIGHT; y++) {
      this.map[y] = []
      for (let x = 0; x < MAP_WIDTH; x++) {
        // 边界是墙
        if (x === 0 || x === MAP_WIDTH - 1 || y === 0 || y === MAP_HEIGHT - 1) {
          this.map[y][x] = 1
        } else if (Math.random() < 0.1) {
          this.map[y][x] = 1
        } else {
          this.map[y][x] = 0
        }
      }
    }
    
    // 确保中心区域是空的
    for (let y = MAP_HEIGHT / 2 - 2; y < MAP_HEIGHT / 2 + 2; y++) {
      for (let x = MAP_WIDTH / 2 - 2; x < MAP_WIDTH / 2 + 2; x++) {
        this.map[Math.floor(y)][Math.floor(x)] = 0
      }
    }
  }

  drawMap() {
    for (let y = 0; y < MAP_HEIGHT; y++) {
      for (let x = 0; x < MAP_WIDTH; x++) {
        const px = x * TILE_SIZE + TILE_SIZE / 2
        const py = y * TILE_SIZE + TILE_SIZE / 2
        
        if (this.map[y][x] === 1) {
          this.add.rectangle(px, py, TILE_SIZE - 2, TILE_SIZE - 2, COLORS.wall)
        } else {
          this.add.rectangle(px, py, TILE_SIZE - 2, TILE_SIZE - 2, COLORS.floor, 0.3)
        }
      }
    }
  }

  createPlayer() {
    const pos = this.findEmptyPosition()
    const x = pos.x * TILE_SIZE + TILE_SIZE / 2
    const y = pos.y * TILE_SIZE + TILE_SIZE / 2
    
    const sprite = this.add.rectangle(x, y, TILE_SIZE - 8, TILE_SIZE - 8, COLORS.player)
    sprite.setDepth(10)
    
    this.player = { x, y, sprite }
  }

  createCoins(count: number) {
    for (let i = 0; i < count; i++) {
      const pos = this.findEmptyPosition()
      const x = pos.x * TILE_SIZE + TILE_SIZE / 2
      const y = pos.y * TILE_SIZE + TILE_SIZE / 2
      
      const sprite = this.add.circle(x, y, 8, COLORS.coin)
      sprite.setDepth(5)
      
      this.coins.push({ x, y, sprite })
    }
  }

  createEnemies(count: number) {
    for (let i = 0; i < count; i++) {
      const pos = this.findEmptyPosition()
      const x = pos.x * TILE_SIZE + TILE_SIZE / 2
      const y = pos.y * TILE_SIZE + TILE_SIZE / 2
      
      const sprite = this.add.rectangle(x, y, TILE_SIZE - 8, TILE_SIZE - 8, COLORS.enemy)
      sprite.setDepth(8)
      
      this.enemies.push({
        x, y, sprite,
        vx: (Math.random() - 0.5) * 100,
        vy: (Math.random() - 0.5) * 100,
      })
    }
  }

  findEmptyPosition(): { x: number; y: number } {
    let attempts = 0
    while (attempts < 100) {
      const x = Math.floor(Math.random() * (MAP_WIDTH - 2)) + 1
      const y = Math.floor(Math.random() * (MAP_HEIGHT - 2)) + 1
      
      if (this.map[y][x] === 0) {
        return { x, y }
      }
      attempts++
    }
    return { x: Math.floor(MAP_WIDTH / 2), y: Math.floor(MAP_HEIGHT / 2) }
  }

  createUI() {
    this.scoreText = this.add.text(10, 10, 'Score: 0', {
      fontSize: '24px',
      fontFamily: 'Arial, sans-serif',
      color: '#ffffff',
      backgroundColor: '#000000cc',
      padding: { x: 12, y: 8 },
      resolution: 2,
    })
    this.scoreText.setScrollFactor(0)
    this.scoreText.setDepth(100)
    
    const helpText = this.add.text(10, 55, 'WASD / Arrow Keys to move\nCollect coins, avoid enemies!', {
      fontSize: '14px',
      fontFamily: 'Arial, sans-serif',
      color: '#aaaaaa',
      resolution: 2,
    })
    helpText.setScrollFactor(0)
    helpText.setDepth(100)
  }

  update(_time: number, delta: number) {
    if (this.gameOver) return
    
    this.updatePlayerMovement(delta)
    this.updateEnemies(delta)
    this.checkCollisions()
  }

  updatePlayerMovement(delta: number) {
    let dx = 0
    let dy = 0
    
    if (this.cursors.left.isDown || this.wasd.A.isDown) dx -= 1
    if (this.cursors.right.isDown || this.wasd.D.isDown) dx += 1
    if (this.cursors.up.isDown || this.wasd.W.isDown) dy -= 1
    if (this.cursors.down.isDown || this.wasd.S.isDown) dy += 1
    
    if (dx !== 0 || dy !== 0) {
      const len = Math.sqrt(dx * dx + dy * dy)
      dx /= len
      dy /= len
      
      const speed = PLAYER_SPEED * (delta / 1000)
      const newX = this.player.x + dx * speed
      const newY = this.player.y + dy * speed
      
      if (!this.checkWallCollision(newX, newY)) {
        this.player.x = newX
        this.player.y = newY
        this.player.sprite.setPosition(newX, newY)
      }
    }
  }

  updateEnemies(delta: number) {
    for (const enemy of this.enemies) {
      let newX = enemy.x + enemy.vx * (delta / 1000)
      let newY = enemy.y + enemy.vy * (delta / 1000)
      
      // 边界反弹
      if (this.checkWallCollision(newX, enemy.y)) {
        enemy.vx *= -1
        newX = enemy.x
      }
      if (this.checkWallCollision(enemy.x, newY)) {
        enemy.vy *= -1
        newY = enemy.y
      }
      
      enemy.x = newX
      enemy.y = newY
      enemy.sprite.setPosition(newX, newY)
    }
  }

  checkWallCollision(x: number, y: number): boolean {
    const tileX = Math.floor(x / TILE_SIZE)
    const tileY = Math.floor(y / TILE_SIZE)
    
    if (tileX < 0 || tileX >= MAP_WIDTH || tileY < 0 || tileY >= MAP_HEIGHT) {
      return true
    }
    
    return this.map[tileY][tileX] === 1
  }

  checkCollisions() {
    // 检查金币
    for (let i = this.coins.length - 1; i >= 0; i--) {
      const coin = this.coins[i]
      const dist = Math.sqrt(
        Math.pow(this.player.x - coin.x, 2) + 
        Math.pow(this.player.y - coin.y, 2)
      )
      
      if (dist < TILE_SIZE / 2) {
        this.score += 10
        this.scoreText.setText(`Score: ${this.score}`)
        coin.sprite.destroy()
        this.coins.splice(i, 1)
        
        if (this.coins.length === 0) {
          this.showMessage('🎉 YOU WIN! All coins collected!')
          this.gameOver = true
        }
      }
    }
    
    // 检查敌人
    for (const enemy of this.enemies) {
      const dist = Math.sqrt(
        Math.pow(this.player.x - enemy.x, 2) + 
        Math.pow(this.player.y - enemy.y, 2)
      )
      
      if (dist < TILE_SIZE / 2) {
        this.showMessage('💀 GAME OVER! Hit by enemy!')
        this.gameOver = true
        this.player.sprite.setFillStyle(0x666666)
      }
    }
  }

  showMessage(text: string) {
    const msg = this.add.text(
      this.cameras.main.centerX,
      this.cameras.main.centerY,
      text,
      {
        fontSize: '32px',
        color: '#ffffff',
        backgroundColor: '#000000cc',
        padding: { x: 20, y: 15 },
      }
    )
    msg.setOrigin(0.5)
    msg.setScrollFactor(0)
    msg.setDepth(200)
  }
}
