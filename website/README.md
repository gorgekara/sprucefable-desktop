# Spruce Fable public website

The Cloudflare Worker `sprucefable-site` only serves static files from `website/site`. The desktop server and its API stay private. The homepage leads with the open-source Mac desktop app download and a GitHub link. The header uses the same mark as the Mac app. The workspace screenshot links to the full capture, with a pure-CSS scroll-driven perspective settle and a static fallback for reduced motion. On phones the page frames the conversation. The feature GIFs use isolated app components with sample data, including an illustrative CSS edit. Reduced motion defaults to stills with manual playback. Keep the no-transform response headers to prevent analytics injection. The X guide remains at /setup/ and the old #scheduling link opens the scheduling FAQ.

## Preview and checks

Run `node --test website/*.test.cjs` from the repository root to check the feature search, playback, metadata, structured data, internal links and sitemap. For local testing with Cloudflare's headers and compression, run `npx wrangler@4 dev --local -c website/wrangler.jsonc`. The site permits same-origin connections for browser tools that read resources such as `robots.txt`.

For a simple static preview, run with `python3 -m http.server 4189 --bind 127.0.0.1 --directory website/site`. Check the homepage, blog, comparisons, setup and privacy pages on a phone-sized screen and desktop.

Run `npx wrangler@4 deploy --dry-run -c website/wrangler.jsonc` before deploying. To publish the site to sprucefable.com and www.sprucefable.com, use `npx wrangler@4 deploy -c website/wrangler.jsonc`.

## Editorial pages and artwork

The blog and comparison hubs and their individual articles are ordinary static HTML. Each page includes its own canonical URL, social metadata, author or publisher information and JSON-LD. When adding content, update the relevant hub, sitemap, `llms.txt` and internal links. Keep comparison sources and review dates current. The home page links to the featured articles. The fictional Woodland Software Awards section is excluded from snippets and structured data.

The homepage guide finder links to each article and specific sections. Put shortcut aliases and alternate search terms in the relevant row’s `data-keywords`. The site tests compare the blog index with the published routes and check the shortcut reference against the built-in composer commands in ChatCanvas. The review and handoff guides use self-contained Trailhead examples. Old links to #workspace land on the screenshot.

The homepage uses DM Sans, the existing app mark and inline vector contours. The social preview is a 1200 × 630 browser capture. The earlier landscape and avatar artwork is documented in [the art archive](ART.md). Run `node website/icons.cjs` to regenerate the Lucide sprite.

Review the setup, privacy and Orbit X guide pages whenever the Mac app changes account handling, scheduling or data storage. Spruce sign-in and queue location are separate choices. New posts can be scheduled on this Mac or through Orbit X.
