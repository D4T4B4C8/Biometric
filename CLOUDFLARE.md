# Deploying to Cloudflare (Netlify keeps working as before)

Copy these into your existing repo: `cloudflare/`, `wrangler.toml`,
`.assetsignore`, `.gitignore` (merge if you already have one).

## Deploy from your computer
    npx wrangler login
    npx wrangler deploy
    npx wrangler secret put ADMIN_PASSWORD

## Or deploy from GitHub
Cloudflare dashboard > Workers & Pages > Create > import your repository.
Deploy command: `npx wrangler deploy`. Then add a secret named
ADMIN_PASSWORD under the Worker's Settings > Variables and Secrets.
The Worker name in the dashboard must match `name` in wrangler.toml.

## Copy your existing data from Netlify (once, before staff use the new URL)
Cloudflare starts empty and does not sync with Netlify. Use one URL from then on.

    curl -H "X-Admin-Password: YOURPASSWORD" https://YOUR-SITE.netlify.app/.netlify/functions/data -o data.json
    curl -X POST -H "X-Admin-Password: YOURPASSWORD" -H "Content-Type: application/json" --data-binary @data.json https://YOUR-WORKER.workers.dev/.netlify/functions/data

If the password has spaces or symbols, URL-encode it in these commands.
On Windows use `curl.exe`. Check that data.json contains salaries before
uploading, and delete it afterwards.
