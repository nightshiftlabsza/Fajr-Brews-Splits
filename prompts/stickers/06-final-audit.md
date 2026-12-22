# Prompt 6 of 6: Final audit of the Niimbot sticker feature (report only, change nothing)

Branch: claude/project-thread-d0wvas after Prompts 1 to 5 are in. This is an adversarial end-to-end audit. The owner wants no bugs, no annoyances and no rough edges. Assume there are some and find them.

Do all of this and paste real output:
1. npm ci && npm run typecheck && npm test && npm run build. Give test counts and main bundle size now vs before Prompt 1 (105.27 kB main bundle, 24.29 kB lazy library chunk after Prompt 1).
2. Walk the whole flow in the running app with a mocked store, at 390 px and 1280 px: pick a roaster by typing "dak", paste the Cream Donut link (mock the reply), fill in, open Stickers, press Today, check the preview, press Save picture. Screenshots under docs/evidence/stickers/06-*.png.
3. Attack it: paste a link to http://localhost, a 10.x address, a non-coffee page, an empty string, a 5 MB page (mocked). Confirm plain errors and nothing typed is lost. Try double taps, slow replies, closing the sheet mid-save, a locked and a completed order, a person who cannot edit, no roaster, no logo, very long coffee and roaster names, emoji and non-English letters, an empty tasting-notes list, a date in the past and in the future.
4. Annoyance pass: count taps from "add coffee" to "sticker shared"; list anything that needs scrolling, any layout shift, any label that is not plain everyday English, any button smaller than 44 px on phone, any focus or keyboard trap, anything that hides on small screens.
5. Search the diff and UI text for jargon (lot, API, parse, scrape, token), per-gram prices, leftover TODOs, unused exports (findLibraryRoasterByWebsiteHost must now be used), dead code, hard-coded colours, filler comments.
6. Confirm no .env files, keys or service-role keys were added, that supabase/ is untouched, and that docs/roaster-logo-sources.json plus public/roaster-logos are unchanged since Prompt 1.
7. Open every sticker PNG in docs/evidence/stickers and judge it as printed 40 x 30 mm at 203 dpi: is the smallest text still readable, is anything clipped, is any pixel grey.
8. List what only the owner can verify: Cloudflare Pages settings SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY, the live link reader on the deployed site, and a real print on the Niimbot B21 from an iPhone and an Android (picture orientation, whether the Niimbot app shows in the share list).
REPORT: AGENTS.md format. Findings as a list, each with severity (bug, annoyance, rough edge), file and line, and a suggested fix. "No problems" only if you ran every step.
