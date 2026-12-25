# Spruce Fable public website

The Cloudflare Worker `sprucefable-site` only serves static files from `website/site`. The desktop server and its API stay private. The homepage presents the Mac harness. The main tour renders an interactive HTML workspace in a shadow root with a screenshot fallback. Projects, experts, messages, handoffs and Git actions are simulated in memory. The composer has no network or AI connection. Feature links also open focused browser examples. Trail search and Markdown export run locally. The simulated terminal shows real in-browser checks of those functions. Agent replies, diffs, usage and schedules are scripted. Edited handoffs live in memory until page reload. The landing page opens at sunset. Night mode switches to a matching starlit scene. Forest sound is opt-in, synthesized in the browser and stops when the tab is hidden. Keep the no-transform response headers to prevent analytics injection. The X guide remains at /setup/ and the old #scheduling link opens the scheduling FAQ.

## Preview and checks

Run `node --test website/*.test.cjs` from the repository root to check the workspace examples, metadata, structured data, internal links and sitemap. For local testing with Cloudflare's headers and compression, run `npx wrangler@4 dev --local -c website/wrangler.jsonc`. The site permits same-origin connections for browser tools that read resources such as `robots.txt`. The demo makes no requests to AI providers.

For a simple static preview, run with `python3 -m http.server 4189 --bind 127.0.0.1 --directory website/site`. Check the homepage, demo, blog, comparisons, setup and privacy pages on a phone-sized screen and desktop.

Run `npx wrangler@4 deploy --dry-run -c website/wrangler.jsonc` before deploying. To publish the site to sprucefable.com and www.sprucefable.com, use `npx wrangler@4 deploy -c website/wrangler.jsonc`.

## Editorial pages and artwork

The blog and comparison hubs and their individual articles are ordinary static HTML. Each page includes its own canonical URL, social metadata, author or publisher information and JSON-LD. When adding content, update the relevant hub, sitemap, `llms.txt` and internal links. Keep comparison sources and review dates current. The home page links to the featured articles. The fictional Woodland Software Awards section is excluded from snippets and structured data.

The review walkthrough opens `/?demo=trail#workspace` and the model handoff walkthrough opens `/?demo=handoff#workspace`. Both use the same interactive examples as the feature browser.

The rendered artwork is checked in. See [art direction and prompts](ART.md) for the hero, typography and social previews. Regenerate the pixel-art woodland experts with `node website/characters.cjs` and the Lucide sprite with `node website/icons.cjs`. The older landscape and app avatar scripts only produce legacy assets.

Review the setup and privacy pages whenever the Mac app changes account handling, scheduling or data storage. The setup page describes the default cloud and optional local X client flows.
