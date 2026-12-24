# kwik·dash

A personal to-do list, wishlist and monthly budget that you host yourself. It's an installable phone app and runs on Cloudflare's free plan.

It comes with made-up sample data so you can see how it works. Your copy has its own database, on your own Cloudflare account, and nobody else can see it.

| Piece | Cloudflare product |
|---|---|
| Front-end (`public/`) | Workers static assets |
| API (`src/`) | Worker using Hono |
| Database (`migrations/`) | D1 (SQLite) |
| Login | Cloudflare Access: only your email can sign in |

## Try it on your computer

You need [Node.js](https://nodejs.org) 22 or newer. No Cloudflare account needed.

```bash
npm install
cp .dev.vars.example .dev.vars   # skips the login, on your computer only
npm run dev                      # open http://localhost:8787
```

## Put it online

### 1. Make your own private copy
On GitHub choose **Use this template → Create a new repository** and pick **Private**. Don't fork it: a fork of a public repo is public too, and yours will hold your email address and settings. Then clone your copy and run `npm install`.

### 2. Create the database
```bash
npx wrangler login
npx wrangler d1 create kwik-dash
```
Copy the `database_id` it prints into `wrangler.jsonc`.

### 3. Choose the address
In `wrangler.jsonc`, either:
- **You have a domain on Cloudflare:** change `dash.example.com` to the address you want.
- **You don't:** delete the `routes` line and set `workers_dev` to `true`. You'll get a free `kwik-dash.<your-name>.workers.dev` address.

Also set `CURRENCY`, and `ALLOWED_EMAIL` to the email you'll sign in with.

### 4. Deploy
```bash
npm run deploy
```
The page opens now, but it can't load any data until the login is set up. That's on purpose.

### 5. Turn on the login
1. In the Cloudflare dashboard open **Zero Trust** and pick a team name if it asks (the free plan is enough).
2. Go to **Access controls → Applications → Create new application → Self-hosted**, and give it the address from step 3. For a `workers.dev` address, open the Worker's **Access** tab instead and protect all traffic.
3. Add a policy that **allows** only your email address. One-time PIN is the simplest way to sign in.
4. In **Access controls → Applications**, select **Edit** on the application and copy, under **Additional settings**, its **Application Audience (AUD) Tag** into `ACCESS_AUD`. Put your team domain (`yourteam.cloudflareaccess.com`) in `ACCESS_TEAM_DOMAIN`.
5. Run `npm run deploy` again and open your address.

### 6. Replace the sample data
Tap any figure or name to change it. Delete the sample expenses and wishlist items, and clear the sample amounts on **Budget → Transfers** (this month and last month) and on **Extra pay**.

### Optional: deploy on every push
Create a Cloudflare API token with **Workers Scripts: Edit** and **D1: Edit** for your account, plus **Workers Routes: Edit** and **DNS: Edit** for your domain if you use one. In your GitHub repo, under **Settings → Secrets and variables → Actions**, add:
- secrets `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`
- variable `DEPLOY` = `true`

Until then GitHub only runs the tests.

## Good to know

- **Time zone:** purchases made by ticking a wishlist item are dated in UTC−4. To change it, edit `'-4 hours'` in `src/buffer-sql.ts` (and `migrations/0008_purchases.sql` and the date test) before your first deploy.
- **Backups:** `npm run db:backup` saves a copy of your live database in `backups/`, which git ignores. It holds your real figures, so never put one in a public repo. `node scripts/check-backup.mjs <file>` checks that a copy restores.
- **Database changes:** add a new numbered file in `migrations/`. Never edit one you've already deployed.
- **Phone:** open your address in Chrome → menu → **Install app**. It shows the last data it loaded when you're offline, but can't save until you're back online.

```bash
npm test           # money math, and a check of the front-end for typos
npm run typecheck
```

## How it's secured

1. Cloudflare Access blocks everyone except your email.
2. The Worker checks the Access login itself (`src/auth.ts`) and refuses everything if it isn't set up.
3. The API refuses changes sent from other sites, and `public/_headers` sets a Content-Security-Policy.
4. All SQL is parameterized, and the UI never uses `innerHTML` for your text.
