# Contributing

Thank you for helping. Bug reports, translations, documentation and code are all welcome.

## Before you start

- For anything bigger than a small fix, open an issue first and say what you want to change. It saves you work if the idea does not fit.
- Read [DECISIONS.md](DECISIONS.md): most "why is it like this" answers are there.
- Features outside [ROADMAP.md](ROADMAP.md) go to [FUTURE.md](FUTURE.md) through an issue, not straight into code.

## Set up

Follow the [quick start](README.md#quick-start). Then, before you open a pull request, run the checks that GitHub also runs on every pull request:

```bash
npm test
```
```bash
npx tsc --noEmit
```
```bash
npm run build
```

## Rules the code follows

- **Every user-facing text is translated** in `messages/fr.json`, `messages/ar.json` and `messages/en.json`. Never write text straight into a component. Check Arabic pages, which read right to left.
- **Clinic data goes through `clinicDb`** in `server/db/scoped.ts`, which filters every query by clinic. Add a test in `tests/isolation.test.ts` for any new query that reads or writes clinic data.
- **Every server action and API route checks the role on the server** and validates its input with Zod.
- **No patient names, phone numbers or message texts in logs.**
- **Secrets and settings come from the environment.** A new setting gets an explained entry in `.env.example`.
- **WhatsApp:** messages go only to patients who agreed, only about their appointment. Pull requests that add bulk, promotional or marketing messages will not be accepted.
- Dates are written on the server, in the clinic's timezone.
- Keep changes small, with one subject per pull request and commit messages like `feat: …`, `fix: …`, `docs: …`.

## Translations

To improve a translation, edit the language's file in `messages/` and open a pull request. To add a language, open an issue first.

## License

By contributing you agree that your work is published under the [AGPL-3.0](LICENSE), like the rest of easyrdv.
