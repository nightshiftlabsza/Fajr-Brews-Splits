# Prompt 2 of 6: Coffee link reader (server function)

TASK: A small server function that reads a coffee page and returns the coffee's details.
Branch: continue on claude/project-thread-d0wvas (it already holds Prompt 1).
Read first: AGENTS.md, public/_headers, docs/SECURITY_HEADERS.md, src/lib/supabase.ts.

GOAL: GET /api/coffee-info?url=<product page link> returns JSON with the coffee's name, roaster name, country, region, producer, altitude, variety, process, tasting notes and image link. The site is on Cloudflare Pages, so this is a Pages Function.

FILES: new functions/api/coffee-info.ts (thin), src/lib/coffeeInfoParser.ts, src/lib/safeUrl.ts, tests for both; add "functions" to tsconfig.json include. No new dependencies (declare the tiny Pages types you need inline). Do not add wrangler.

PARSER (pure, in src/lib, fully tested). Merge sources per field, first source wins:
 1. JSON-LD Product (name, description, brand).
 2. Labelled pairs in the page text: a label line followed by its value, where the label is one of Origin or Country; Region; Producer or Farm; Altitude; Varietal, Variety or Cultivar; Process or Processing; Tasting notes, Flavour notes, Flavor notes, Notes. Match labels case-insensitively. Strip tags, decode entities, ignore script and style.
 3. Open Graph tags: og:title (name; remove a trailing " - Site" or " | Site" using og:site_name), og:site_name (roaster name), og:image.
 4. If the link path contains /products/<handle> and fields are still missing, the function also fetches <origin>/products/<handle>.json (Shopify) and runs the same labelled-pair reader on its body_html, using title for the name.
 Tasting notes split on comma, slash, pipe or middle dot; trim; keep original capitals; maximum 6.
 Return type CoffeeInfo with every field optional plus sourceUrl.
 Fixture for the main test (WooCommerce page, no JSON-LD), text in order: "Cream Donut", then "Origin" "Colombia" "Region" "Pitalito" "Producer / Farm" "Produced by Frank Hoyos, Finca El Encanto" "Harvest" "2026" "Tasting notes" "Cherry Filled Doughnut, Chocolate Milk, Vanilla" "Altitude" "1650masl" "Varietal" "Caturra Chiroso" "Process" "Yeast Inoculated Natural", page title "Cream Donut &#8211; Dak Coffee Roasters". Expected: name Cream Donut, country Colombia, region Pitalito, variety Caturra Chiroso, process Yeast Inoculated Natural, notes [Cherry Filled Doughnut, Chocolate Milk, Vanilla], altitude 1650masl. Also write a Shopify body_html test and a JSON-LD test.

FUNCTION RULES (safeUrl.ts holds the checks)
- Caller must send Authorization: Bearer <Supabase access token>. Verify with GET {env.SUPABASE_URL}/auth/v1/user using headers apikey: env.SUPABASE_PUBLISHABLE_KEY and the same bearer. Missing or invalid gives 401. Missing env vars gives 500 with a plain message.
- Only https links, default port, no username or password, hostname must contain a dot, reject IP addresses (v4 and v6), localhost, .local and .internal. Invalid gives 400.
- Follow redirects manually, at most 3, re-checking every hop with the same rules. 8 second timeout. Read at most 1.5 MB. Accept only html, json or text content types. Generic User-Agent "FajrBrewsSplits/1.0".
- Nothing found gives 422 with { error: "Couldn't read that page." }. Never return page HTML. Response header Cache-Control: private, max-age=600.
- Tests: call the handler with a mocked fetch. Cover 401, bad links (http, localhost, 127.0.0.1, [::1], 10.0.0.5, user:pass@host), redirect to a private address, oversize body, success with the Dak fixture.

You cannot run it live. State exactly what you could not verify, and list the Cloudflare Pages settings the owner must add: SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY.

ACCEPTANCE: all tests above pass; npm run typecheck && npm test && npm run build pass; main bundle size unchanged (report numbers).
REPORT: AGENTS.md format.
