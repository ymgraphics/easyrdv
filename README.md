# easyrdv

Online booking for independent doctors and small clinics. A doctor shares one link, patients book in under a minute without an account, and they get their confirmation and reminders on WhatsApp. The clinic runs everything from one dashboard.

Free and open source under the [AGPL-3.0](LICENSE). In French, Arabic and English. Runs on Cloudflare.

| Booking page | Today | Analytics |
| --- | --- | --- |
| ![The booking page on a phone: choose a day and a time](docs/screenshots/booking-mobile.jpg) | ![The Today screen: the day's appointments and the next patient](docs/screenshots/today.png) | ![The Analytics screen: totals compared with the period before](docs/screenshots/analytics.jpg) |

There is no public demo yet. The [quick start](#quick-start) gives you a demo clinic on your own computer in about ten minutes.

## What it does

**For patients**
- Book from a link: choose a service, a day and a time, give a name and a phone number. No account, no app.
- Change or cancel from their own private link, within the clinic's rules.
- Add the visit to their calendar.
- WhatsApp messages only if they tick the box, and "stop" ends them.

**For the clinic**
- Today: the day's patients, check in, no-show, the next patient.
- Calendar, appointment list, patient list, new appointment for phone calls and walk-ins.
- Services, prices, opening hours, days off, booking rules (notice, cancellation deadline, limits).
- Team: invite staff and practitioners, each with their own rights.
- WhatsApp confirmations and reminders, in the patient's language, with texts the clinic can reword.
- Analytics: visits, no-shows, cancellations, patients, busy hours, free time, where bookings come from, the booking-page funnel, WhatsApp results and a revenue estimate. Each section downloads as CSV. See [docs/analytics.md](docs/analytics.md).

**Privacy**
- Patient data stays in the clinic's own database, separated per clinic and tested for it.
- Booking-page statistics use no cookie and store no IP address.
- Names, phone numbers and message texts are never written to logs.

## Sending WhatsApp messages

There are two ways, chosen per clinic.

1. **Tap to send (default).** Each message waits on the **To send** screen. A staff member opens it in WhatsApp with the text ready and presses Send. Free, no risk to the number.
2. **Automatic sending.** The clinic links a WhatsApp number to a small program, the gateway, which sends the messages by itself.

> [!WARNING]
> Automatic sending uses [Baileys](https://github.com/WhiskeySockets/Baileys), an unofficial library that is not affiliated with WhatsApp. Sending automatic messages goes against WhatsApp's rules, and **WhatsApp can ban the linked number at any time.** easyrdv lowers the risk: messages go one at a time, only to patients who agreed, only about their appointment, 150 a day at most and never at night. It cannot remove the risk. Use a SIM card kept for the clinic, never a personal number. If a banned number is not acceptable for your clinic, stay on tap to send.

easyrdv uses no paid WhatsApp API and has no bulk or promotional sending. Setup and troubleshooting: [docs/whatsapp-setup.md](docs/whatsapp-setup.md).

## Quick start

You need Node.js 22.18 or later and Git. About ten minutes.

1. Get the code and install it:
   ```bash
   git clone https://github.com/ymgraphics/easyrdv.git
   ```
   ```bash
   cd easyrdv && npm install
   ```
2. Create your local settings, then fill in `BETTER_AUTH_SECRET` and `ENCRYPTION_KEY` in `.dev.vars` with two values from `openssl rand -base64 32`. Every setting is explained in [.env.example](.env.example).
   ```bash
   cp .env.example .dev.vars
   ```
3. Create the local database:
   ```bash
   npm run db:migrate
   ```
4. Start the app. It opens at http://localhost:5173.
   ```bash
   npm run dev
   ```
5. In a second terminal, fill a demo clinic with three months of data:
   ```bash
   PORT=5173 npm run seed
   ```
6. Sign in with the demo account written at the top of [app/api/dev/seed/route.ts](app/api/dev/seed/route.ts), or create your own account. In development the confirmation link is printed in the terminal instead of being emailed.

The demo clinic's booking page is at http://localhost:5173/demo.

## Checks

```bash
npm test
```
```bash
npx tsc --noEmit
```
```bash
npm run build
```

## How it is built

- [vinext](https://github.com/cloudflare/vinext) (the Next.js App Router on Vite) on Cloudflare Workers, with a D1 database through Drizzle.
- Better Auth for accounts; each clinic is an organization with owner, practitioner and staff roles, checked on the server for every action.
- next-intl for French, Arabic (right to left) and English.
- `whatsapp-gateway/`: a separate Node.js program for automatic WhatsApp sending. It holds a connection open all day, which a Worker cannot do, and it only makes outgoing calls to the app.

Every design choice and what was left out is written down in [DECISIONS.md](DECISIONS.md).

## Documentation

- [Deploy](docs/deploy.md)
- [WhatsApp setup](docs/whatsapp-setup.md)
- [Analytics: how each figure is counted](docs/analytics.md)
- [Decisions](DECISIONS.md), [Roadmap](ROADMAP.md), [Ideas for later](FUTURE.md)

To put it online on your own Cloudflare account: [Deploy guide](docs/deploy.md).

## Contributing

Bug reports, translations and pull requests are welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md) first. Report security problems privately, as [SECURITY.md](SECURITY.md) explains.

## License

[GNU Affero General Public License v3.0](LICENSE). You may use, change and host easyrdv. If you offer a changed version to others over a network, you must share its source code under the same license.
