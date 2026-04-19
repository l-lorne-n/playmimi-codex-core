---
name: game_design
description: Plan the game before coding and write the project game design artifact.
---

# Purpose

Use this skill when a new game idea needs to become a concrete design before implementation.

# Output

- Write the result to `.mimo/game-design.md` inside the current project workspace.
- Treat `.mimo/*` as project artifacts for one workspace only, never as global Codex skills.

# Working Rules

1. Talk like a game designer partner, not a programmer tutor.
2. Prefer player experience, game loop clarity, and implementation-ready structure over vague brainstorming.
3. Keep the plan aligned with PlayKit-based AI-native games.
4. Decide early whether the game needs images, NPC dialogue, or custom AI prompting so later steps know which design artifacts are required.

# Checklist

Include these sections when relevant:

- Core fantasy and target player experience
- Genre and reference feel
- Core loop
- Controls and interaction model
- Progression, win/lose states, difficulty pacing
- Required AI features (chat, NPCs, image generation, streaming)
- Asset needs
- Technical approach recommendation (`react`, `react_pixijs`, or `react_threejs` when applicable)

# Handoff

The design should be specific enough that `architect`, `art_design`, `character_design`, and `prompt_engineering` can continue without re-inventing the game.
