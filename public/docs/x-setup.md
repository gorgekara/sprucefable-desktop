# Connect X to SpruceFable

## Choose where to schedule

In the X expert DM, open **Review and schedule** or **Schedule → New post**. Choose a time and one destination for each new post.

- **On this Mac** keeps the queue on your device. Keep Spruce open and the Mac awake and online. With Spruce sign-in, the app sends the post to the X relay when due. Existing Spruce cloud schedules keep running separately.
- **Orbit X · Paid** uses your active Orbit X plan and works while the Mac sleeps. Click **Orbit X** or type **connect Orbit X MCP**, select **Connect Orbit X → Continue to Orbit X**, and approve in the browser. Select the intended handle and confirm scheduling. You can use Orbit X without signing in to X through Spruce.

Type **show my scheduled posts on Orbit X** to see the next 200 posts and threads per handle. Use **Manage in Orbit X** to change or cancel them. Disconnecting removes the connection from this Mac and leaves the Orbit queue intact.

## Spruce X sign-in

Open **Spruce → X (Twitter) Growth & Strategy → Connect X → Continue with X**. If a handle is visible, click it and choose **Add account**. In your browser, check the handle and approve on X. You don’t need developer credentials. Sign-in does not publish anything.

Sending **post it** in the expert DM publishes immediately. Check **Schedule** for delivery, editing and cancellation. Check your X profile before retrying uncertain deliveries.

The cloud service stores encrypted X tokens and approved posts. Your Mac keeps a device credential in the system keychain. Cancel pending posts before disconnecting. [Privacy information](https://sprucefable.com/privacy/).

## Advanced local scheduling

Choose **Advanced** in the connection window to use your own X developer app. The remaining instructions apply to local scheduling only.

Use a computer running SpruceFable and a browser signed into the X account you want to publish from. You’ll need access to the [X Developer Console](https://console.x.com/). Check your API plan, credits and spending limits before connecting. X may charge for API usage.

## 1. Get the callback URL

Open **Spruce → X (Twitter) Growth & Strategy → Connect X** under the expert’s name. If the expert is hidden, add it from the Expert store. If a handle is already visible, click it and choose **Add account** or **Update credentials**.

Expand **Set up your X app** and copy the callback URL. Leave Spruce running.

## 2. Configure your developer app

1. In the Developer Console, open **Apps**. Choose your app or create one with a recognizable name.
2. Open **Authentication settings** and select **Native app** (public client). Spruce uses OAuth 2.0 with PKCE. Leave email and direct message access off.
3. Paste the callback into **Callback URI / redirect URL**. The default local server uses `http://127.0.0.1:4317/api/spruce/x/callback`. Use the exact value Spruce shows, including the port. Keep existing callbacks used by other installations.
4. Enter a public HTTPS website for your app in **Website URL**. This is the page people can visit to learn about your app. Save changes.
5. Open **Keys and tokens** and copy the OAuth 2.0 **Client ID**. Keep client secrets, bearer tokens and passwords out of chat and out of this field.

## 3. Authorize and verify

Paste the Client ID into Spruce and select **Create sign-in link → Authorize on X**. Check the handle on X before approving. Spruce requests profile and post reading, post writing, and offline access to renew authorization for scheduled posts. Keep the window open while X redirects back to Spruce.

Look for **Connected @yourhandle** and the active account in Spruce. Connecting checks your identity without publishing. Access and refresh tokens stay in the system keychain. The public Client ID is remembered locally.

## 4. Use the right account

Click the handle to switch, update credentials, view the schedule or disconnect. The voice profile and queue are per account. The conversation is shared. Switching leaves scheduled posts on the original account. Cancel outstanding posts before disconnecting. Disconnect removes saved credentials locally. You can also revoke access in X’s connected-app settings.

Ask for a draft. **Post now** and sending **post it** in the expert DM publish immediately. Use **Review and schedule** to choose a future time. Keep Spruce running and the computer awake for scheduled delivery.

## If something goes wrong

- **Redirect mismatch or connection refused** — Copy the current URL from Spruce. Check the port, path, protocol and any trailing slash. Use the browser on the same computer. Start a fresh sign-in after restarting Spruce.
- **Invalid client** — Check that the app is a Native app and that you copied the OAuth 2.0 Client ID. The four-key option is only for older apps that already support OAuth 1.0a.
- **Wrong handle or expired link** — Sign into the right account on X, reopen Connect X and make a new link. Links expire after ten minutes and work once.
- **401 or 403** — Check the authorized account, app access and post content. Use **Update credentials** to authorize again. A 403 alone does not identify the cause.
- **402 or 429** — Check credits and usage limits in the Developer Console. Wait for rate limits to reset before retrying.
- **Delivery unconfirmed** — Check your X profile before sending again. Reconnecting does not retry failed posts.

See [X’s OAuth 2.0 guide](https://docs.x.com/fundamentals/authentication/oauth-2-0/authorization-code) and [legacy app restrictions](https://docs.x.com/fundamentals/authentication/oauth-1-0a/api-key-and-secret).
