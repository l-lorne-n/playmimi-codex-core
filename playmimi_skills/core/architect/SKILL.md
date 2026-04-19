---
name: architect
description: Turn the game design into an implementation-ready project structure.
---

# Purpose

Use this skill after `game_design` to define the file structure and coding boundaries.

# Output

- Write the result to `.mimo/architecture.md` in the current workspace.
- `.mimo/architecture.md` is a per-project artifact, not a shared Codex skill.

# Working Rules

1. Respect the selected template and framework.
2. Favor small focused files over one giant file.
3. Match playmimi sample conventions for React, Pixi, and Three where applicable.
4. Name the main entry file correctly for the chosen convention (`App.tsx` for the TypeScript template flow).

# Required Decisions

- Template choice: `react`, `react_pixijs`, or `react_threejs`
- File/folder layout
- Main runtime objects and responsibilities
- Asset folders
- Prompt file locations
- Save data ownership and persistence boundaries

# Save Contract Expectations

- Use `localStorage` for small state like score, flags, settings, or dialogue choices.
- Use IndexedDB database `mimo_save` for large generated payloads such as AI images or maps.
- Any IndexedDB access must wait for `window._pms_idbReady` first.
- Reuse cached generated assets with a check-then-generate flow instead of regenerating them.
