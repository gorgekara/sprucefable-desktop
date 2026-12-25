# SpruceFable

SpruceFable is a local AI workspace for Mac and the web. It brings project chats, specialist agents, Git worktrees, file previews, voice tools and project handoffs into one place.

## Run locally

Use Node.js 24 or newer, npm and Git. From the repository root run

```sh
npm ci
npm run dev
```

Open http://127.0.0.1:4318 and configure a provider in Settings. The local API listens on port 4317. Use trusted project folders and review permissions before allowing agents to run commands.

## Development

- Run `npm run typecheck` for the client and server type checks.
- Run `npm test` for the test suite.
- Run `npm run build` followed by `npm start` to serve the built app locally.
- Build a local standalone app with `SPRUCEFABLE_LOCAL_DEVELOPER_MODE=1 npm run mac:standalone` to enable **Settings → General → Developer Mode**. The live interface uses this checkout while the bundled server keeps running. Keep the flag off for distribution.
- See `macos/` and `scripts/` for the native Mac shell and packaging scripts.

The [public website](website/README.md), [X scheduling service](x-cloud/README.md) and [opt-in usage collector](usage-cloud/README.md) have separate deployment instructions. Usage sharing is off by default.
