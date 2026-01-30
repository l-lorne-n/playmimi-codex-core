/**
 * Phaser 2D Game Engine - 引擎核心
 * 
 * 提供游戏循环、状态管理等基础功能
 */

import Phaser from 'phaser';

export interface EngineConfig {
  width: number;
  height: number;
  parent?: string | HTMLElement;
  backgroundColor?: number;
}

export class Engine {
  public game: Phaser.Game;
  
  private _running: boolean = false;
  private _paused: boolean = false;
  private _tick: number = 0;
  private _elapsedTime: number = 0;
  
  constructor(config: EngineConfig, scenes: typeof Phaser.Scene[]) {
    this.game = new Phaser.Game({
      type: Phaser.AUTO,
      width: config.width,
      height: config.height,
      parent: config.parent,
      backgroundColor: config.backgroundColor ?? 0x1a1a2e,
      scene: scenes,
      physics: {
        default: 'arcade',
        arcade: {
          gravity: { x: 0, y: 0 },
          debug: false,
        },
      },
    });
  }
  
  start(): void {
    this._running = true;
    this._paused = false;
    this.game.resume();
  }
  
  stop(): void {
    this._running = false;
    this.game.pause();
  }
  
  play(): void {
    this._paused = false;
    this.game.resume();
  }
  
  pause(): void {
    this._paused = true;
    this.game.pause();
  }
  
  reset(): void {
    this._tick = 0;
    this._elapsedTime = 0;
    // 重启当前场景
    const scene = this.game.scene.getScenes(true)[0];
    if (scene) {
      this.game.scene.restart(scene.scene.key);
    }
  }
  
  get tick(): number {
    return this._tick;
  }
  
  get elapsedTime(): number {
    return this._elapsedTime;
  }
  
  get isRunning(): boolean {
    return this._running && !this._paused;
  }
  
  // Utility functions
  random(): number {
    return Math.random();
  }
  
  randomInt(min: number, max: number): number {
    return Math.floor(Math.random() * (max - min)) + min;
  }
  
  randomFloat(min: number, max: number): number {
    return Math.random() * (max - min) + min;
  }
  
  destroy(): void {
    this.game.destroy(true);
  }
}
