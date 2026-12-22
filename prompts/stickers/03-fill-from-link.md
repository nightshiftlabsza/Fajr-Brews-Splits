# Prompt 3 of 6: "Fill in from a link" and the extra coffee details

TASK: "Fill in from a link" when adding a coffee, and store the extra coffee details.
Branch: continue on claude/project-thread-d0wvas (holds Prompts 1 and 2).
Read first: AGENTS.md, src/types/index.ts (CoffeeLot), src/components/order/CoffeeLotsSection.tsx, src/lib/orderWizard.ts, src/lib/roasterLibrary.ts, src/lib/coffeeInfoParser.ts, src/lib/supabase.ts, the order JSON mapping in src/store/appStore.ts.

GOAL: In the Coffees step, above the name box when adding a coffee, there is a box "Paste a link to the coffee" and a button "Fill in". It calls /api/coffee-info with the signed-in user's access token and fills what it finds. The person can always type everything by hand.

REQUIREMENTS
- Add optional fields to CoffeeLot: country, region, variety, process (strings), tastingNotes (string[]), productUrl (string), roastDate (YYYY-MM-DD). Lots are stored as JSON, so no database change. Do not edit supabase/.
- IMPORTANT: check that every place that rebuilds or copies a coffee (orderWizard expand/collapse bag drafts, store normalisers, orderIntegrity, duplicate-order code) keeps these new fields. Add a test that proves they survive an edit-and-save round trip. Also read the privacy projection SQL in supabase/ and report (do not change) whether a non-owner member would lose these fields.
- New src/lib/coffeeInfoClient.ts + test (mocked fetch): fetchCoffeeInfo(url). Plain error messages: "That doesn't look like a web link.", "Couldn't read that page. You can type the details in yourself.", "Sign in again and retry."
- Fill rules: name is filled only when empty (or when the person taps "Replace name"); details fields always fill when empty. After filling, show one line: "Filled in: name, country, notes." Never touch price, bags or grams.
- A collapsed "Coffee details" section on each coffee shows editable boxes: Country, Region, Variety, Process, Tasting notes (comma-separated). These are what the stickers use. Keep the Coffees step uncluttered: closed by default.
- If the order has no roaster yet and the page's site matches a roaster in the library (findLibraryRoasterByWebsiteHost, or name match on roasterName), select it using the same path as Prompt 1 (create the workspace roaster if missing). If nothing matches, do nothing.
- Plain words in every label and message. No "lot", "parse", "scrape", "API". No per-gram figures anywhere.
- Mobile first: the box and button stack on phones, tap targets at least 44 px.

ACCEPTANCE
1. Pasting a link fills the empty details and shows the "Filled in" line (component test with mocked client).
2. A failed read shows the plain error and leaves everything typed intact (test).
3. New fields survive save and reload round trip (test).
4. npm run typecheck && npm test && npm run build pass.
REPORT: AGENTS.md format, plus screenshots at 390 px and 1280 px wide under docs/evidence/stickers/03-*.png.
