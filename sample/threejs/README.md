# {{name}} - Three.js 3D Game

A 3D game built with Three.js on the VAG (Vibe AI Game Engine) platform.

## Quick Start

```bash
# Install dependencies
npm install

# Start development server
npm run dev

# Build for production
npm run build
```

## Project Structure

```
src/
├── main.ts              # Entry point
├── engine/
│   ├── Engine.ts        # Core 3D engine
│   ├── World.ts         # World & scene management
│   └── Input.ts         # Input handling
├── game/
│   └── MainScene.ts     # Main game scene
└── platform/
    └── Bridge.ts        # Platform communication
```

## Features

- **Three.js** - Powerful 3D WebGL rendering
- **TypeScript** - Type-safe development
- **Vite** - Fast development with HMR
- **Scene Management** - Built-in world system

## Controls

- **Arrow Keys / WASD** - Movement
- **Mouse** - Camera control
- Customize controls in `Input.ts`

## Author

Created with **VAG - Vibe AI Game Engine**

## Design Notes

*Add your game design notes here*

- Game concept
- 3D mechanics
- Visual style
- Camera system

## AI Prompts Used

*Record the AI prompts that helped create this game*

```
Example: "Create a first-person camera controller"
```

## License

MIT
