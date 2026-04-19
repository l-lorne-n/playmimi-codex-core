---
name: initialize_project
description: Choose the right template and start a workspace without confusing project artifacts with global skills.
---

# Purpose

Use this skill before writing a brand new game project.

# Core Rule

Initialize the project workspace first, then generate `.mimo/*.md` planning artifacts inside that workspace. `.mimo/*` is never part of the global Codex skill package.

# Template Selection

- `react` — best for dialogue games, simulations, visual novels, and UI-heavy experiences.
- `react_pixijs` — best for 2D sprite games, particles, polished animation, or WebGL-accelerated rendering.
- `react_threejs` — best for 3D scenes and spatial visual effects.

# Project Conventions

- TypeScript template flow uses `App.tsx` as the main entry.
- Keep files focused and aligned with the selected sample template.
- Run design steps before major code generation: `game_design` -> `architect` -> `art_design` -> `character_design` -> `prompt_engineering` as needed.

# PlayKit Rules

- React/ESM projects use `import { PlayKitSDK } from 'playkit-sdk'` or the default import, then `new PlayKitSDK(...)`.
- Do not use the UMD namespace pattern in ESM React code.
- Prefer streaming text/NPC APIs for player-facing AI responses.

# Save Rules

- Small saves live in `localStorage`.
- Large generated data lives in IndexedDB `mimo_save` after awaiting `window._pms_idbReady`.
