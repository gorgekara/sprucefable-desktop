# SpruceFable feature counts

Settings → General → Share usage data is off by default per local app origin.
The separate sprucefable-usage Worker only stores fixed event names. IP addresses
are used for rate limiting and are excluded from Analytics Engine data points.
Events are best effort and can be spoofed. Counts measure actions, not unique
people. The first active view counts once on startup if already opted in.
Messages count when accepted, including separate queue and steering events.

Run in Cloudflare Analytics Engine SQL for the last 30 days:

```sql
SELECT toDate(timestamp) AS day, blob1 AS event, SUM(_sample_interval) AS actions
FROM sprucefable_usage
WHERE timestamp >= NOW() - INTERVAL '30' DAY
GROUP BY day, event ORDER BY day DESC, actions DESC
```

Run `node_modules/.bin/tsx --test tests/productUsage.test.ts` from the project root.
Deploy independently with `npx wrangler@4 deploy -c usage-cloud/wrangler.jsonc`.
Feedback goes directly to https://stareglare.com/r/sprucefable via an external link.
