/**
 * Phaser 2D Input - 输入处理
 * 
 * Phaser 自带完整的输入系统，此文件提供额外的便捷方法
 */

export interface InputState {
  keys: Set<string>;
  keysJustPressed: Set<string>;
  keysJustReleased: Set<string>;
  mouseX: number;
  mouseY: number;
  mouseDown: boolean;
  mouseJustPressed: boolean;
  mouseJustReleased: boolean;
}

export class Input {
  private keys: Set<string> = new Set();
  private keysJustPressed: Set<string> = new Set();
  private keysJustReleased: Set<string> = new Set();
  
  private mouseX: number = 0;
  private mouseY: number = 0;
  private mouseDown: boolean = false;
  private mouseJustPressed: boolean = false;
  private mouseJustReleased: boolean = false;
  
  private canvas: HTMLCanvasElement;
  
  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.setupListeners();
  }
  
  private setupListeners(): void {
    // 键盘事件
    window.addEventListener('keydown', (e) => {
      if (!this.keys.has(e.code)) {
        this.keysJustPressed.add(e.code);
      }
      this.keys.add(e.code);
    });
    
    window.addEventListener('keyup', (e) => {
      this.keys.delete(e.code);
      this.keysJustReleased.add(e.code);
    });
    
    // 鼠标事件
    this.canvas.addEventListener('mousemove', (e) => {
      const rect = this.canvas.getBoundingClientRect();
      this.mouseX = e.clientX - rect.left;
      this.mouseY = e.clientY - rect.top;
    });
    
    this.canvas.addEventListener('mousedown', () => {
      if (!this.mouseDown) {
        this.mouseJustPressed = true;
      }
      this.mouseDown = true;
    });
    
    this.canvas.addEventListener('mouseup', () => {
      this.mouseDown = false;
      this.mouseJustReleased = true;
    });
  }
  
  // 在每帧结束时调用，清除 "just" 状态
  update(): void {
    this.keysJustPressed.clear();
    this.keysJustReleased.clear();
    this.mouseJustPressed = false;
    this.mouseJustReleased = false;
  }
  
  isKeyDown(code: string): boolean {
    return this.keys.has(code);
  }
  
  isKeyJustPressed(code: string): boolean {
    return this.keysJustPressed.has(code);
  }
  
  isKeyJustReleased(code: string): boolean {
    return this.keysJustReleased.has(code);
  }
  
  getMousePosition(): { x: number; y: number } {
    return { x: this.mouseX, y: this.mouseY };
  }
  
  isMouseDown(): boolean {
    return this.mouseDown;
  }
  
  isMouseJustPressed(): boolean {
    return this.mouseJustPressed;
  }
  
  isMouseJustReleased(): boolean {
    return this.mouseJustReleased;
  }
  
  getState(): InputState {
    return {
      keys: new Set(this.keys),
      keysJustPressed: new Set(this.keysJustPressed),
      keysJustReleased: new Set(this.keysJustReleased),
      mouseX: this.mouseX,
      mouseY: this.mouseY,
      mouseDown: this.mouseDown,
      mouseJustPressed: this.mouseJustPressed,
      mouseJustReleased: this.mouseJustReleased,
    };
  }
}
