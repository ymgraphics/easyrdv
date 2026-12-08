# Deploy easyrdv

This guide puts easyrdv online on your own Cloudflare account. It takes about 30 minutes the first time. The app, its database and its emails all run on Cloudflare. Only automatic WhatsApp sending needs a second machine, and it is optional.

## What you need

- A Cloudflare account. The free plan is enough to start.
- A domain added to that Cloudflare account, for example `example.com`. The app will live on a subdomain such as `rdv.example.com`, and account emails are sent from it.
- Node.js 22.18 or later and Git, on your own computer.

Every command below runs in the `easyrdv` folder.

## 1. Get the code

```bash
git clone https://github.com/ymgraphics/easyrdv.git
```
```bash
cd easyrdv && npm ci
```

## 2. Sign in to Cloudflare

```bash
npx cf auth login
```

A browser window opens. Allow access, then come back to the terminal.

## 3. Turn on email sending

People confirm their email address when they create an account, so the app must be able to send emails before anyone can sign up.

1. In the Cloudflare dashboard, open **Email Service** and add your domain. Follow the steps Cloudflare shows for the DNS records.
2. Choose a sender address on that domain, for example `no-reply@rdv.example.com`. You will use it as `EMAIL_FROM` below.

## 4. Create the database

```bash
npx cf d1 create --name easyrdv
```

It prints the new database's `id`. Keep it in your shell for the next commands, along with the app's address and sender:

```bash
export D1_DATABASE_ID=paste-the-id-here APP_URL=https://rdv.example.com EMAIL_FROM=no-reply@rdv.example.com
```

`cloudflare.config.ts` reads these three values when you build and deploy. They are not secrets.

Then create the tables:

```bash
npx cf d1 migrations apply $D1_DATABASE_ID
```

## 5. Deploy

```bash
npm run deploy
```

This builds the app and uploads it as a Worker named `easyrdv`. The first time, it prints a `workers.dev` address.

## 6. Add the secrets

Each command generates a random value and stores it in Cloudflare. You never need to see it.

```bash
npx cf workers secrets update BETTER_AUTH_SECRET --worker easyrdv --text "$(openssl rand -base64 32)"
```
```bash
npx cf workers secrets update ENCRYPTION_KEY --worker easyrdv --text "$(openssl rand -base64 32)"
```

> [!IMPORTANT]
> `ENCRYPTION_KEY` encrypts private patient notes. Never change it once the app is in use: notes written before the change could no longer be read. Changing `BETTER_AUTH_SECRET` only signs everyone out.

Every setting is explained in [.env.example](../.env.example).

## 7. Use your own address

1. In the Cloudflare dashboard, open **Workers & Pages**, then **easyrdv**, then **Settings**, then **Domains & Routes**.
2. Choose **Add**, then **Custom domain**, and enter the address you put in `APP_URL`, for example `rdv.example.com`.

Clinic links then look like `https://rdv.example.com/your-clinic`.

## 8. Create the first clinic

Open your address followed by `/sign-up` (for example `https://rdv.example.com/sign-up`), create your account, confirm your email from the message you receive, and follow the steps to create your clinic. The demo data from the quick start does not exist in a deployed app.

## Updating to a new version

With the three values from step 4 exported in your shell:

```bash
git pull && npm ci
```
```bash
npx cf d1 migrations apply $D1_DATABASE_ID
```
```bash
npm run deploy
```

Always apply the migrations before deploying: the new version expects the new tables.

## Backups

D1 keeps a history of the database, called Time Travel, and can restore it to an earlier minute. Before a risky change, note a restore point:

```bash
npx cf d1 time-travel get-bookmark $D1_DATABASE_ID
```

To go back, see `npx cf d1 time-travel restore --help`. A restore replaces the whole database, for every clinic.

## Automatic WhatsApp sending (optional)

Without this, clinics use tap to send, which needs nothing more. Read the risk in the [README](../README.md#sending-whatsapp-messages) first.

The gateway is a small program that must run all day on a machine that stays on: a small VPS, a home server or a Raspberry Pi. It only makes outgoing calls to the app, so open no port for it and put nothing in front of it.

1. Create the shared password and give it to the app:
   ```bash
   export GATEWAY_SECRET="$(openssl rand -base64 32)"
   ```
   ```bash
   npx cf workers secrets update GATEWAY_SECRET --worker easyrdv --text "$GATEWAY_SECRET"
   ```
2. On the gateway machine, get the code and go to the `whatsapp-gateway` folder. Copy `.env.example` to `.env` and fill in:
   - `APP_URL`: your app's address
   - `GATEWAY_SECRET`: the same value as in step 1
   - `ENCRYPTION_KEY`: a new value from `openssl rand -base64 32`
3. Start it with Docker:
   ```bash
   docker compose up -d --build
   ```
   Or without Docker, with Node.js 22.18 or later: `npm ci`, then `npm start`, kept running by your system's service manager.
4. Check that it prints `[gateway] started`:
   ```bash
   docker compose logs -f
   ```

The encrypted WhatsApp links live in the `gateway-data` Docker volume, or in the `data` folder without Docker. Keep that volume and `ENCRYPTION_KEY`: if either is lost, every clinic must link its number again. To update the gateway, run `git pull`, then `docker compose up -d --build`.

Then link a clinic's number from the dashboard, as [docs/whatsapp-setup.md](whatsapp-setup.md) explains.

## When something goes wrong

- **Nobody receives the confirmation email.** Check that `EMAIL_FROM` was exported when you ran `npm run deploy`, and that its domain is fully set up under Email Service. The Worker's logs say `EMAIL_FROM is not set` when it is missing.
- **Links in emails point to `localhost`.** `APP_URL` was not exported during the deploy. Export it and run `npm run deploy` again.
- **Errors about a missing table or column.** Run the migrations command from step 4, then deploy again.
- **See what the app is doing:** in the Cloudflare dashboard, open **Workers & Pages**, then **easyrdv**, then **Logs**. Logs never contain patient names, phone numbers or message texts.
