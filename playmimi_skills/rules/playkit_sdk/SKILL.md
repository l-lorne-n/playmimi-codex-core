---
name: playkit_sdk
description: Apply playmimi's PlayKit SDK conventions, streaming defaults, and save contracts.
---

# Purpose

Use this skill whenever implementation details depend on PlayKit integration rules.

# Import Rules

## UMD / browser script tag

- Use `new PlayKitSDK.PlayKitSDK(config)`.

## ESM / React

- Use `import { PlayKitSDK } from 'playkit-sdk'` or `import PlayKitSDK from 'playkit-sdk'`.
- Instantiate with `new PlayKitSDK(config)`.
- Never write `new PlayKitSDK.PlayKitSDK(...)` in an ESM React project.

# API Usage Rules

- Text generation uses the configured default chat client.
- Prefer streaming APIs for chat and NPC dialogue when the player is waiting on visible output.
- Use generated image paths immediately after creation; do not swap in placeholders later.

# Image Rules

- `imageClient.generate(prompt, size?, transparent?)`
- `prompt` must be a string, never an object.
- Use transparent backgrounds for sprites, character cutouts, and icons.
- Only show generated images after they are fully loaded.

# Save Contract

- `localStorage` for small state.
- IndexedDB database `mimo_save` for large payloads.
- Always await `window._pms_idbReady` before IndexedDB access.
- Check cache before generating expensive assets again.
