# kwik·dash

A personal to-do list, wishlist, monthly budget and payslip calculator that you host yourself. It's an installable phone app and runs on Cloudflare's free plan.

It comes with made-up sample data so you can see how it works. Your copy has its own database, on your own Cloudflare account, and nobody else can see it.

| Piece | Cloudflare product |
|---|---|
| Front-end (`public/`) | Workers static assets |
| API (`src/`) | Worker using Hono |
| Database (`migrations/`) | D1 (SQLite) |
| Login | Cloudflare Access: only the emails you list can sign in |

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

Also set `CURRENCY`, and in `USERS` replace `you@example.com` with the email you'll sign in with.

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

## Several people, one address

Each person can have a private dashboard of their own at the same address. `USERS` in `wrangler.jsonc` maps each email to its own database, and an email that isn't listed is refused. To add someone:

1. In `wrangler.jsonc`, add a database after the first one. Leave the id as it is: the next deploy creates the database and fills it in.
   ```jsonc
   {
     "binding": "DB_2",
     "database_name": "kwik-dash-2",
     "database_id": "SET_ON_DEPLOY",
     "migrations_dir": ".migrations-2"
   }
   ```
2. Add their email to `USERS`: `"friend@example.com": "DB_2"`.
3. In `package.json`, add `&& wrangler d1 migrations apply DB_2 --local` to `db:migrate:local`, and the same with `--remote` to `db:migrate:remote`.
4. Add their email to the Cloudflare Access policy, then run `npm run deploy`.

They start with an empty dashboard, not the sample data (`migrations-starter/` holds the blank versions). For a third person use `DB_3`, and keep `.migrations-2`. To open someone else's dashboard on your computer, add `DEV_EMAIL=<their email>` to `.dev.vars`.

## Good to know

- **Updating from an older copy:** `ALLOWED_EMAIL` is now `USERS`. Replace it with `"USERS": { "<your email>": "DB" }`, or nobody can sign in.
- **Calculator:** it works out a payslip under Guyana's 2026 PAYE and NIS rules. The rates can be edited in the app; the rules are in `public/payslip.js`.
- **Guide:** tap **?** in the header for the welcome cards, which link to the full guide at `/guide`.
- **Time zone:** purchases made by ticking a wishlist item are dated in UTC−4. To change it, edit `'-4 hours'` in `src/buffer-sql.ts` and the `4` in `src/month-sql.ts` (and `migrations/0008_purchases.sql` and the date tests) before your first deploy.
- **Backups:** `npm run db:backup` saves a copy of your live database (`DB` only) in `backups/`, which git ignores. It holds your real figures, so never put one in a public repo. `node scripts/check-backup.mjs <file>` checks that a copy restores.
- **Database changes:** add a new numbered file in `migrations/`. Never edit one you've already deployed.
- **Phone:** open your address in Chrome → menu → **Install app**. It shows the last data it loaded when you're offline, but can't save until you're back online.

```bash
npm test           # money math, and a check of the front-end for typos
npm run typecheck
```

## How it's secured

1. Cloudflare Access blocks everyone except the emails you allow.
2. The Worker checks the Access login itself (`src/auth.ts`), refuses everything if it isn't set up, and opens only that person's database.
3. The API refuses changes sent from other sites, and `public/_headers` sets a Content-Security-Policy.
4. All SQL is parameterized, and the UI never uses `innerHTML` for your text.
