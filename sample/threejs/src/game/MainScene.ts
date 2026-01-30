import * as THREE from 'three'

// 游戏常量
const TILE_SIZE = 1
const MAP_WIDTH = 20
const MAP_HEIGHT = 15
const PLAYER_SPEED = 5

// 颜色
const COLORS = {
  floor: 0x3d5a3d,
  wall: 0x6b5344,
  wallTop: 0x8b7355,
  player: 0x00ff88,
  coin: 0xffd700,
  enemy: 0xff6b6b,
}

interface Player {
  x: number
  z: number
  mesh: THREE.Group
}

interface Coin {
  x: number
  z: number
  mesh: THREE.Mesh
}

interface Enemy {
  x: number
  z: number
  mesh: THREE.Mesh
  vx: number
  vz: number
}

export class MainScene {
  private scene: THREE.Scene
  private camera: THREE.PerspectiveCamera
  private player!: Player
  private coins: Coin[] = []
  private enemies: Enemy[] = []
  private map: number[][] = []
  private keys: { [key: string]: boolean } = {}
  private clock = new THREE.Clock()
  private score = 0
  private gameOver = false
  private statusDiv!: HTMLDivElement
  private messageDiv!: HTMLDivElement
  private tick = 0

  constructor(scene: THREE.Scene, camera: THREE.PerspectiveCamera) {
    this.scene = scene
    this.camera = camera
  }

  init() {
    // 设置俯视角相机
    this.camera.position.set(MAP_WIDTH / 2, 15, MAP_HEIGHT / 2 + 10)
    this.camera.lookAt(MAP_WIDTH / 2, 0, MAP_HEIGHT / 2)
    this.camera.fov = 50
    this.camera.updateProjectionMatrix()

    // 添加光照
    const ambientLight = new THREE.AmbientLight(0xffffff, 0.6)
    this.scene.add(ambientLight)

    const dirLight = new THREE.DirectionalLight(0xffffff, 0.8)
    dirLight.position.set(10, 20, 10)
    dirLight.castShadow = true
    this.scene.add(dirLight)

    // 生成地图
    this.generateMap()
    this.drawMap()

    // 创建游戏对象
    this.createPlayer()
    this.createCoins(10)
    this.createEnemies(3)

    // 设置输入
    this.setupInput()

    // 创建 UI
    this.createUI()

    // 设置背景色
    this.scene.background = new THREE.Color(0x1a1a2e)
  }

  private generateMap() {
    this.map = []
    for (let z = 0; z < MAP_HEIGHT; z++) {
      this.map[z] = []
      for (let x = 0; x < MAP_WIDTH; x++) {
        if (x === 0 || x === MAP_WIDTH - 1 || z === 0 || z === MAP_HEIGHT - 1) {
          this.map[z][x] = 1
        } else if (Math.random() < 0.1) {
          this.map[z][x] = 1
        } else {
          this.map[z][x] = 0
        }
      }
    }

    // 确保中心区域空旷
    for (let z = Math.floor(MAP_HEIGHT / 2) - 2; z < Math.floor(MAP_HEIGHT / 2) + 2; z++) {
      for (let x = Math.floor(MAP_WIDTH / 2) - 2; x < Math.floor(MAP_WIDTH / 2) + 2; x++) {
        if (z >= 0 && z < MAP_HEIGHT && x >= 0 && x < MAP_WIDTH) {
          this.map[z][x] = 0
        }
      }
    }
  }

  private drawMap() {
    const floorMat = new THREE.MeshLambertMaterial({ color: COLORS.floor })
    const wallMat = new THREE.MeshLambertMaterial({ color: COLORS.wall })
    const wallTopMat = new THREE.MeshLambertMaterial({ color: COLORS.wallTop })

    for (let z = 0; z < MAP_HEIGHT; z++) {
      for (let x = 0; x < MAP_WIDTH; x++) {
        // 地板
        const floorGeom = new THREE.BoxGeometry(TILE_SIZE * 0.98, 0.2, TILE_SIZE * 0.98)
        const floor = new THREE.Mesh(floorGeom, floorMat)
        floor.position.set(x * TILE_SIZE + TILE_SIZE / 2, -0.1, z * TILE_SIZE + TILE_SIZE / 2)
        floor.receiveShadow = true
        this.scene.add(floor)

        if (this.map[z][x] === 1) {
          const wallHeight = 1
          const wallGeom = new THREE.BoxGeometry(TILE_SIZE * 0.95, wallHeight, TILE_SIZE * 0.95)
          const materials = [wallMat, wallMat, wallTopMat, wallMat, wallMat, wallMat]
          const wall = new THREE.Mesh(wallGeom, materials)
          wall.position.set(x * TILE_SIZE + TILE_SIZE / 2, wallHeight / 2, z * TILE_SIZE + TILE_SIZE / 2)
          wall.castShadow = true
          this.scene.add(wall)
        }
      }
    }
  }

  private createPlayer() {
    const pos = this.findEmptyPosition()
    const group = new THREE.Group()

    // 身体
    const bodyGeom = new THREE.BoxGeometry(0.5, 0.7, 0.5)
    const bodyMat = new THREE.MeshLambertMaterial({ color: COLORS.player })
    const body = new THREE.Mesh(bodyGeom, bodyMat)
    body.position.y = 0.35
    body.castShadow = true
    group.add(body)

    // 头部
    const headGeom = new THREE.BoxGeometry(0.4, 0.4, 0.4)
    const headMat = new THREE.MeshLambertMaterial({ color: 0x00cc66 })
    const head = new THREE.Mesh(headGeom, headMat)
    head.position.y = 0.9
    head.castShadow = true
    group.add(head)

    group.position.set(pos.x * TILE_SIZE + TILE_SIZE / 2, 0, pos.z * TILE_SIZE + TILE_SIZE / 2)
    this.scene.add(group)

    this.player = {
      x: group.position.x,
      z: group.position.z,
      mesh: group,
    }
  }

  private createCoins(count: number) {
    for (let i = 0; i < count; i++) {
      const pos = this.findEmptyPosition()
      const geom = new THREE.CylinderGeometry(0.2, 0.2, 0.05, 16)
      const mat = new THREE.MeshLambertMaterial({ color: COLORS.coin, emissive: COLORS.coin, emissiveIntensity: 0.3 })
      const mesh = new THREE.Mesh(geom, mat)
      mesh.rotation.x = Math.PI / 2
      mesh.position.set(pos.x * TILE_SIZE + TILE_SIZE / 2, 0.4, pos.z * TILE_SIZE + TILE_SIZE / 2)
      this.scene.add(mesh)

      this.coins.push({
        x: mesh.position.x,
        z: mesh.position.z,
        mesh,
      })
    }
  }

  private createEnemies(count: number) {
    for (let i = 0; i < count; i++) {
      const pos = this.findEmptyPosition()
      const geom = new THREE.BoxGeometry(0.5, 0.5, 0.5)
      const mat = new THREE.MeshLambertMaterial({ color: COLORS.enemy })
      const mesh = new THREE.Mesh(geom, mat)
      mesh.position.set(pos.x * TILE_SIZE + TILE_SIZE / 2, 0.25, pos.z * TILE_SIZE + TILE_SIZE / 2)
      mesh.castShadow = true
      this.scene.add(mesh)

      this.enemies.push({
        x: mesh.position.x,
        z: mesh.position.z,
        mesh,
        vx: (Math.random() - 0.5) * 3,
        vz: (Math.random() - 0.5) * 3,
      })
    }
  }

  private findEmptyPosition(): { x: number; z: number } {
    let attempts = 0
    while (attempts < 100) {
      const x = Math.floor(Math.random() * (MAP_WIDTH - 2)) + 1
      const z = Math.floor(Math.random() * (MAP_HEIGHT - 2)) + 1
      if (this.map[z][x] === 0) {
        return { x, z }
      }
      attempts++
    }
    return { x: Math.floor(MAP_WIDTH / 2), z: Math.floor(MAP_HEIGHT / 2) }
  }

  private setupInput() {
    window.addEventListener('keydown', (e) => { this.keys[e.code] = true })
    window.addEventListener('keyup', (e) => { this.keys[e.code] = false })
    document.addEventListener('click', () => document.body.focus())
  }

  private createUI() {
    this.statusDiv = document.createElement('div')
    this.statusDiv.style.cssText = `
      position: fixed; top: 10px; left: 10px; padding: 15px;
      background: rgba(0,0,0,0.85); color: white; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Arial, sans-serif;
      font-size: 14px; border-radius: 8px; z-index: 1000; line-height: 1.8;
      border: 1px solid #444; backdrop-filter: blur(4px);
      -webkit-font-smoothing: antialiased; -moz-osx-font-smoothing: grayscale;
    `
    document.body.appendChild(this.statusDiv)

    this.messageDiv = document.createElement('div')
    this.messageDiv.style.cssText = `
      position: fixed; top: 50%; left: 50%; transform: translate(-50%, -50%);
      padding: 20px 40px; background: rgba(0,0,0,0.9); color: white;
      font-family: Arial; font-size: 28px; border-radius: 10px;
      z-index: 1001; display: none; text-align: center; border: 2px solid #00ff88;
    `
    document.body.appendChild(this.messageDiv)
  }

  update() {
    if (this.gameOver) return

    const delta = this.clock.getDelta()
    this.tick++

    this.updatePlayerMovement(delta)
    this.updateEnemies(delta)
    this.updateCoins()
    this.checkCollisions()
    this.updateCamera()
    this.updateUI()
  }

  private updatePlayerMovement(delta: number) {
    let dx = 0
    let dz = 0

    if (this.keys['KeyA'] || this.keys['ArrowLeft']) dx -= 1
    if (this.keys['KeyD'] || this.keys['ArrowRight']) dx += 1
    if (this.keys['KeyW'] || this.keys['ArrowUp']) dz -= 1
    if (this.keys['KeyS'] || this.keys['ArrowDown']) dz += 1

    if (dx !== 0 || dz !== 0) {
      const len = Math.sqrt(dx * dx + dz * dz)
      dx /= len
      dz /= len

      const speed = PLAYER_SPEED * delta
      const newX = this.player.x + dx * speed
      const newZ = this.player.z + dz * speed

      if (!this.checkWallCollision(newX, newZ)) {
        this.player.x = newX
        this.player.z = newZ
        this.player.mesh.position.x = newX
        this.player.mesh.position.z = newZ
        this.player.mesh.rotation.y = Math.atan2(dx, dz)
      }
    }
  }

  private updateEnemies(delta: number) {
    for (const enemy of this.enemies) {
      let newX = enemy.x + enemy.vx * delta
      let newZ = enemy.z + enemy.vz * delta

      if (this.checkWallCollision(newX, enemy.z)) {
        enemy.vx *= -1
        newX = enemy.x
      }
      if (this.checkWallCollision(enemy.x, newZ)) {
        enemy.vz *= -1
        newZ = enemy.z
      }

      enemy.x = newX
      enemy.z = newZ
      enemy.mesh.position.x = newX
      enemy.mesh.position.z = newZ
      enemy.mesh.rotation.y += delta * 2
    }
  }

  private updateCoins() {
    for (const coin of this.coins) {
      coin.mesh.rotation.z += 0.03
      coin.mesh.position.y = 0.4 + Math.sin(this.tick * 0.05) * 0.1
    }
  }

  private checkWallCollision(x: number, z: number): boolean {
    const tileX = Math.floor(x / TILE_SIZE)
    const tileZ = Math.floor(z / TILE_SIZE)
    if (tileX < 0 || tileX >= MAP_WIDTH || tileZ < 0 || tileZ >= MAP_HEIGHT) return true
    return this.map[tileZ][tileX] === 1
  }

  private checkCollisions() {
    // 金币
    for (let i = this.coins.length - 1; i >= 0; i--) {
      const coin = this.coins[i]
      const dist = Math.sqrt(Math.pow(this.player.x - coin.x, 2) + Math.pow(this.player.z - coin.z, 2))
      if (dist < TILE_SIZE * 0.5) {
        this.score += 10
        this.scene.remove(coin.mesh)
        this.coins.splice(i, 1)
        
        if (this.coins.length === 0) {
          this.showMessage('🎉 YOU WIN!')
          this.gameOver = true
        }
      }
    }

    // 敌人
    for (const enemy of this.enemies) {
      const dist = Math.sqrt(Math.pow(this.player.x - enemy.x, 2) + Math.pow(this.player.z - enemy.z, 2))
      if (dist < TILE_SIZE * 0.5) {
        this.showMessage('💀 GAME OVER!')
        this.gameOver = true
      }
    }
  }

  private updateCamera() {
    const targetX = this.player.x
    const targetZ = this.player.z + 8
    this.camera.position.x += (targetX - this.camera.position.x) * 0.05
    this.camera.position.z += (targetZ - this.camera.position.z) * 0.05
    this.camera.lookAt(this.player.x, 0, this.player.z)
  }

  private updateUI() {
    this.statusDiv.innerHTML = `
      <div style="color: #00ff88; font-weight: bold;">3D DEMO</div>
      <div>🪙 Score: ${this.score}</div>
      <div>💎 Coins: ${this.coins.length}</div>
      <div style="margin-top: 10px; color: #888; font-size: 12px;">WASD / Arrows to move</div>
    `
  }

  private showMessage(text: string) {
    this.messageDiv.textContent = text
    this.messageDiv.style.display = 'block'
  }
}
