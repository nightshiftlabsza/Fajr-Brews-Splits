# Prompt 1 of 6: Roaster suggestions with logos (ALREADY BUILT, commits 361774a and 9e487ca on claude/project-thread-d0wvas; kept for the record)

TASK: Roaster name suggestions with logos in the roaster picker.
Branch: continue on claude/project-thread-d0wvas. It already contains the data (do not edit it): src/data/roasterLibrary.json (236 entries: id, name, region, website) and public/roaster-logos/<id>.png (tiny 1-bit PNGs).
Read first: AGENTS.md, src/components/roaster/RoasterPicker.tsx, RoasterAvatar.tsx, src/lib/roasters.ts, createRoaster in src/store/appStore.ts (it already accepts logoUrl).

GOAL: When someone types in the roaster picker (for example "dak"), roasters from the built-in list are suggested under their own saved roasters, each with its logo. Picking one saves it as a roaster for the workspace (with that logo) and selects it. The existing "add a roaster by hand with a logo upload" option stays exactly as it is.

FILES: new src/lib/roasterLibrary.ts + roasterLibrary.test.ts; modify RoasterPicker.tsx (+ its test).

REQUIREMENTS
- roasterLibrary.ts loads the JSON with a dynamic import() the first time the picker opens, so the main bundle does not grow. Export a matcher: case- and accent-insensitive; ranks whole-name start, then word start, then anywhere; ignores filler words (coffee, roasters, roasting, roastery, company, the) for ranking; returns at most 6. "dak" must return Dak Coffee Roasters first. Also export findLibraryRoasterByWebsiteHost(host) (strip www.).
- Suggestions hide any entry whose name already exists in the workspace (use normalizeRoasterName).
- Picking a suggestion calls createRoaster({ name, logoUrl: '/roaster-logos/<id>.png' }) then selects the result.
- Section label "Suggested roasters". The add-by-hand link text becomes "Add a roaster that isn't listed". Plain words only.
- Check that a same-site relative logo URL renders in RoasterAvatar and does not break PDF generation or the Content-Security-Policy.
- No new dependencies. Do not touch supabase/.

ACCEPTANCE: "dak", "la cab" and "tobys" find the right roaster (Onyx is not in the library); picking creates and selects once, no duplicates; main bundle within +2 KB; typecheck, test and build pass.
REPORT: AGENTS.md format.
