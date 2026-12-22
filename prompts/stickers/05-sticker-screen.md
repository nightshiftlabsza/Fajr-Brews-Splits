# Prompt 5 of 6: The Stickers screen

TASK: The Stickers screen: preview, fill in the roast date in one tap, share or save the picture.
Branch: continue on claude/project-thread-d0wvas (holds Prompts 1 to 4).
Read first: AGENTS.md, src/lib/stickerLayout.ts, stickerRender.ts, src/components/ui/ConfirmModal.tsx (modal pattern), src/components/order/OrderSummary.tsx, src/components/pages/HistoryPage.tsx, src/lib/orderLifecycle.ts, the order update actions in src/store/appStore.ts.

GOAL: Each coffee in an order has a "Stickers" button (in the order summary and in Past orders). It opens a sheet with a live preview and the few things to fill in, then one button to send the picture to the Niimbot app.

SHEET CONTENTS (plain words)
- Preview of the sticker (re-drawn on every change).
- "Roast date" box with a "Today" button; opens already set to the saved roast date, or today if none saved. A "Same as the last coffee" link copies the date from the previous coffee in this order.
- "Grams per dose" box, default 18, with a line under it: "A 250 g bag is about 13 doses. Ask for that many copies in the Niimbot app." (uses this coffee's real bag size).
- "Label size": 40 x 30 mm or 50 x 30 mm (remember the choice on this device).
- Country, Variety, Process and Tasting notes boxes, pre-filled from the coffee, editable.
- Primary button "Share to Niimbot app" using navigator.share({ files }) when navigator.canShare({ files }) is true, otherwise it downloads the picture with a file name like "cream-donut.png". Second button "Save picture". Under the buttons, three short steps: 1 Tap Share and choose the Niimbot app, or save the picture. 2 In the Niimbot app, add the picture to your label. 3 Set the number of copies and print.
- Saving: roast date and the detail boxes are saved back onto the coffee through one narrow store action that works even when the order is locked or completed (roast date is only known after the coffee arrives). Check orderLifecycle and RLS rules in supabase/ first. If the current person cannot edit the order, still allow filling in and sharing, do not save, and show "Changes here aren't saved." If saving is blocked by something you cannot fix without a database change, stop and say so in the report.
- Mobile first: the sheet is full-height on phones, preview on top, buttons reachable with the thumb, tap targets at least 44 px.

EVIDENCE (needed to pass): commit PNGs under docs/evidence/stickers/: (a) rendered sticker for Cream Donut by Dak Coffee Roasters (Colombia, Pitalito, Caturra Chiroso, Yeast Inoculated Natural, notes Cherry Filled Doughnut, Chocolate Milk, Vanilla, dose 18) with a date, (b) the same with no date, (c) a long-name coffee with no logo and no notes, (d) the sheet at 390 px wide and at 1280 px wide. Produce them with Playwright or the browser from the running app with a mocked store; say how.

ACCEPTANCE
1. The Today button sets today's date; the saved date reappears next time (tests).
2. Share path and download fallback both covered by tests with mocked navigator.
3. Stickers are readable: no text outside the label, nothing grey (all pixels pure black or white; add a test on the rendered pixels if the canvas can be created in tests, else say how you checked).
4. npm run typecheck && npm test && npm run build pass.
REPORT: AGENTS.md format, including exact Playwright commands and the evidence file list.
