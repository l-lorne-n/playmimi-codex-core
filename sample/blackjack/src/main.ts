import Phaser from 'phaser'
import { MainScene } from './game/MainScene'
import { PlatformBridge } from './platform/Bridge'

// 初始化平台通信
const bridge = new PlatformBridge()

// Phaser 游戏配置
const config: Phaser.Types.Core.GameConfig = {
  type: Phaser.AUTO,
  parent: 'game-container',
  width: 800,
  height: 600,
  backgroundColor: '#1a1a2e',
  pixelArt: false,
  antialias: true,
  scale: {
    mode: Phaser.Scale.FIT,
    autoCenter: Phaser.Scale.CENTER_BOTH,
  },
  render: {
    pixelArt: false,
    antialias: true,
    antialiasGL: true,
  },
  scene: [MainScene],
}

// 创建游戏实例
let game: Phaser.Game | null = null

function startGame() {
  if (game) return
  
  game = new Phaser.Game(config)
  
  // 隐藏加载屏幕
  const loadingScreen = document.getElementById('loading-screen')
  if (loadingScreen) {
    loadingScreen.classList.add('hidden')
  }
  
  // 通知平台游戏已就绪
  bridge.sendReady()
  bridge.sendStateChange({
    status: 'running',
    tick: 0,
    fps: 60,
    objectCount: 0,
  })
}

function pauseGame() {
  if (game) {
    game.pause()
    bridge.sendStateChange({ status: 'paused' })
  }
}

function resumeGame() {
  if (game) {
    game.resume()
    bridge.sendStateChange({ status: 'running' })
  }
}

function resetGame() {
  if (game) {
    game.destroy(true)
    game = null
    startGame()
  }
}

// 监听平台消息
bridge.onMessage((msg) => {
  switch (msg.type) {
    case 'play':
      resumeGame()
      break
    case 'pause':
      pauseGame()
      break
    case 'reset':
      resetGame()
      break
  }
})

// 启动游戏
startGame()
