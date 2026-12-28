# XP Flight Tracker — AIP PDF proxy

## Deploy to Cloudflare Workers

The Worker is intentionally restricted to the official aeronautical-information hosts in `workers/aip-pdf-proxy.js`. It is not a general URL proxy.

From the repository root on macOS:

```bash
npx wrangler login
npx wrangler deploy
```

Wrangler will open Cloudflare authorization in the browser. No API token needs to be pasted into the terminal or committed to Git.

The Worker name is `xpft-aip-pdf-proxy`. With Workers.dev enabled, Cloudflare returns a URL in this form:

```
https://xpft-aip-pdf-proxy.<your-account-subdomain>.workers.dev
```

## Connect the deployed URL to XP Flight Tracker

Open the deployed XP Flight Tracker site, open the browser developer console, and run the following with the exact URL printed by Wrangler:

```js
localStorage.setItem(
  'xpft_aip_proxy_url',
  'https://xpft-aip-pdf-proxy.<your-account-subdomain>.workers.dev'
);
location.reload();
```

The Charts loader reads this setting and uses the Worker after a direct PDF request fails. The URL is stored only in that browser profile; repeat this step in another browser if needed.

## Verify deployment

Replace the example URL with the actual Worker URL and request a known official PDF:

```bash
curl -I 'https://xpft-aip-pdf-proxy.<your-account-subdomain>.workers.dev/?url=https%3A%2F%2Fwww.gcaa.gov.ae%2Fen%2Fais%2FAIPHtmlFiles%2FAIP%2FCurrent%2FAIRACs%2F2026-P12%2Fgraphics%2FOMDB-AD-2-43_2026-12.pdf'
```

A successful HEAD response should be HTTP 200 with `Content-Type: application/pdf`. Then open OMDB in Charts and select a PDF chart; the viewer should render the document inside XP Flight Tracker.

Do not treat a successful Worker response as proof that a chart is current. Always verify the source AIRAC effective date and current NOTAM separately.
