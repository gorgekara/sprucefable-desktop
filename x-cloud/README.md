# Spruce Fable X service

The production Worker is sprucefable-x at https://x.sprucefable.com. The separate website Worker does not have access to this service’s secrets. The registered native OAuth client uses the exact redirect https://x.sprucefable.com/callback. The desktop server generates the PKCE verifier, consumes the single-use state and completes the exchange through the Worker. Only the device credential goes into the Mac keychain. A new authorization replaces the previous device for the account.

Run npm install and npm test in this directory to exercise the queue in workerd with mock X requests. Run npx wrangler@4 deploy from here to publish. The public Client ID is in wrangler.jsonc. DATA_KEY is already set as a Worker secret. Never replace it without migrating encrypted account data. Losing this key makes existing schedules unreadable.

Each account has one SQLite-backed Durable Object. The object serializes mutations and token rotation. It persists a publishing claim before contacting X and arms a recovery alarm. Lost responses are marked uncertain, never automatically re-posted. The service limits the active queue and recent history to 40 entries and allows 25 publish attempts per rolling day per account. Check the X Developer Console for app-level billing and spending limits before wider rollout.

GET /health returns configuration status only. Test with a mock account before changing authorization, alarm or storage code. Do not use real posts for smoke tests.
