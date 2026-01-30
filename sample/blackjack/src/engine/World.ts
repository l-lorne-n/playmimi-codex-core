/**
 * Phaser 2D World - 世界管理
 * 
 * 管理游戏世界中的实体和状态
 */

export interface Entity {
  id: string;
  type: string;
  x: number;
  y: number;
  [key: string]: any;
}

export class World {
  private entities: Map<string, Entity> = new Map();
  private entityIdCounter: number = 0;
  
  // 世界边界
  public bounds: { x: number; y: number; width: number; height: number } = {
    x: 0,
    y: 0,
    width: 800,
    height: 600,
  };
  
  constructor() {}
  
  // 生成唯一 ID
  generateId(): string {
    return `entity_${++this.entityIdCounter}`;
  }
  
  // 添加实体
  addEntity(entity: Entity): void {
    this.entities.set(entity.id, entity);
  }
  
  // 移除实体
  removeEntity(id: string): boolean {
    return this.entities.delete(id);
  }
  
  // 获取实体
  getEntity(id: string): Entity | undefined {
    return this.entities.get(id);
  }
  
  // 获取所有实体
  getAllEntities(): Entity[] {
    return Array.from(this.entities.values());
  }
  
  // 根据类型获取实体
  getEntitiesByType(type: string): Entity[] {
    return this.getAllEntities().filter(e => e.type === type);
  }
  
  // 查找范围内的实体
  getEntitiesInRange(x: number, y: number, range: number): Entity[] {
    return this.getAllEntities().filter(e => {
      const dx = e.x - x;
      const dy = e.y - y;
      return Math.sqrt(dx * dx + dy * dy) <= range;
    });
  }
  
  // 清空世界
  clear(): void {
    this.entities.clear();
    this.entityIdCounter = 0;
  }
  
  // 设置世界边界
  setBounds(x: number, y: number, width: number, height: number): void {
    this.bounds = { x, y, width, height };
  }
  
  // 检查点是否在边界内
  isInBounds(x: number, y: number): boolean {
    return (
      x >= this.bounds.x &&
      x <= this.bounds.x + this.bounds.width &&
      y >= this.bounds.y &&
      y <= this.bounds.y + this.bounds.height
    );
  }
  
  // 获取实体数量
  get entityCount(): number {
    return this.entities.size;
  }
}
