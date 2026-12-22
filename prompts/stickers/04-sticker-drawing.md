# Prompt 4 of 6: Sticker drawing (layout and picture only, no screen yet)

TASK: Draw the sticker picture.
Branch: continue on claude/project-thread-d0wvas (holds Prompts 1 to 3).
Read first: AGENTS.md, src/styles/tokens.css, src/lib/roasters.ts, src/types/index.ts.

GOAL: Pure functions that turn sticker details into a 1-bit black-and-white PNG sized for a Niimbot B21 label at 203 dpi.

FILES: new src/lib/stickerLayout.ts + stickerLayout.test.ts (pure), src/lib/stickerRender.ts (canvas drawing, thin).

DETAILS
- Sizes: "40x30" is 320 x 240 px (default), "50x30" is 400 x 240 px. Landscape. Margin 12 px.
- StickerDetails: roasterName, roasterLogoUrl?, coffeeName, country?, variety?, process?, tastingNotes[], roastDate? (YYYY-MM-DD), doseGrams?.
- Layout (top to bottom): row 1: roaster logo on the left, at most 40% of the width and 56 px tall, scaled with smoothing off to keep edges crisp; if there is no logo, the roaster name in bold text. Roast date on the right, written "ROASTED 14 DEC 2026"; if no date, draw "ROASTED ______" so it can be filled by hand. Row 2: coffee name, bold, up to 2 lines, shrinking from 40 px down to 26 px before cutting off with an ellipsis. Row 3: one line "Country · Variety · Process" with missing parts dropped, shrinking down to 20 px then cut with an ellipsis. Row 4: tasting notes, up to 3 lines at 20 px minimum, joined with " · ", cut with an ellipsis when too long. Bottom right: "18 g" when doseGrams is set.
- stickerLayout.ts does all the fitting with an injected measureText(text, px, bold) function so it is testable without a canvas. Tests: long name shrinks then cuts, missing parts drop cleanly, empty notes leave no gap, no date gives the blank line, text never goes outside the margins.
- stickerRender.ts: draws black on white on a canvas using the app's body font family (wait for document.fonts.ready), then thresholds every pixel to pure black or white (128 cut-off, no grey) and returns a PNG Blob. Logo images load from same-site URLs; a failed logo load falls back to the roaster name.
- No new dependencies. Do not add UI in this prompt.

ACCEPTANCE: layout tests pass; npm run typecheck && npm test && npm run build pass.
REPORT: AGENTS.md format. Say plainly that the canvas drawing itself is only checked visually in Prompt 5.
