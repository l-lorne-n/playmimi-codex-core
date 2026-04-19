---
name: art_design
description: Define the visual language and image-generation rules for a project.
---

# Purpose

Use this skill when the game needs generated images or a strong visual identity.

# Output

- Write the result to `.mimo/art-style.md` in the current workspace.

# Working Rules

1. Keep the style consistent with the game design and target audience.
2. Prefer reusable style language that can drive repeated image generation.
3. Be explicit about perspective, palette, lighting, shape language, texture, and UI tone.
4. Distinguish background art, character art, props, and effects when the game needs them.

# Image Generation Rules

- Use real generated images, never placeholders.
- Standard size: `1024x1024`.
- Landscape backgrounds: `1792x1024`.
- Portrait scenes: `1024x1792`.
- Transparent background is appropriate for sprites, characters, and icons.
- Only reveal generated images after loading completes to avoid blank placeholders in the UI.
