---
name: react_pixijs_template
description: Preserve the repo's React + Pixi template patterns for 2D games.
---

# Purpose

Use this skill when the project should follow the `sample/react_pixijs` style.

# Template Pattern

- `App.tsx` owns the Pixi `Application` lifecycle.
- Create the Pixi application inside `useEffect`.
- Append `app.canvas` to a React container ref after `await app.init(...)`.
- Destroy the scene and application during cleanup.

# Scene Pattern

- Keep a `MainScene` class that receives the app and any React callbacks.
- Expose `init()`, `update(dt)`, and `destroy()` methods.
- Add scene display objects to a root `Container` attached to `app.stage`.
- Register and clean up global input listeners explicitly.

# When To Choose This Template

- Sprite-based games
- Particle-heavy 2D effects
- Higher-performance rendering than plain DOM or Canvas UI layouts

# Do Not Drift

- Do not turn the Pixi runtime into a monolithic React component with all logic inline.
- Keep rendering/game-loop logic in scene or entity modules, with React handling shell UI.
