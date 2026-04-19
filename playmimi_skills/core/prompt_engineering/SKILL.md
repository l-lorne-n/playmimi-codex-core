---
name: prompt_engineering
description: Define reusable AI prompt contracts and response formats for the project.
---

# Purpose

Use this skill after the main design artifacts exist so AI behaviors stay consistent across the game.

# Output

- Write the result to `.mimo/prompt-engineering.md` in the current workspace.

# Working Rules

1. Reference the existing game design, art style, and character design artifacts.
2. Optimize for reliable in-game behavior, not literary flourish.
3. Prefer explicit output formats and guardrails.
4. If dialogue is player-facing, favor streaming-friendly response shapes.

# Include

- Prompt goals per AI feature
- Tone and guardrails
- Required context variables
- Response formatting expectations
- Failure fallback behavior
- Character voice constraints
- Asset prompt conventions that stay consistent with `.mimo/art-style.md`
