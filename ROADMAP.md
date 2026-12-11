# Roadmap

easyrdv is built in seven phases. This page says where it stands. Details of each choice are in [DECISIONS.md](DECISIONS.md).

## Done

- Accounts, clinics and roles (owner, practitioner, staff), with every action checked on the server
- Public booking page: services, days, times, a hold while the patient types, change and cancel from a private link, calendar file
- Dashboard: Today, Calendar (week), appointments, patients, new appointment, appointment page, services, opening hours, days off, team and invitations
- Account emails: confirm your email, invitations, password reset
- WhatsApp: tap to send, automatic sending through the gateway, replies (stop, 1 to confirm, 2 to cancel), staff inbox, editable texts, delivered and read marks
- Analytics with CSV export, booking-page funnel, demo seed
- Share: link, WhatsApp share, QR code (PNG, SVG), printable poster, website widget, links per channel
- Deploy guide, Docker files for the WhatsApp gateway, continuous integration on GitHub
- Branding: colour, logo, cover, welcome text, link preview picture, live preview, undo
- Settings: clinic details, booking rules, privacy policy per language, full data export, clinic deletion
- French, Arabic and English

## Next

1. **More branding:** fonts, page templates, practitioner photos, contact and social links, custom domain
2. **Privacy follow-ups:** retention period with automatic anonymisation, export and deletion of one patient
3. **Calendar:** day and month views, move a visit by dragging, click a free time to book, a filter per practitioner
4. **Practitioners:** their own calendar, hours and patients
5. **Security:** two-step sign-in, audit log, bot protection on the booking page
6. **Release:** end-to-end tests, platform admin, version 1.0.0

## Known limits today

- Automatic WhatsApp sending has been tested with simulated messages only, not yet with a real phone.
- Email as a fallback when WhatsApp fails is not built: the booking form does not ask for an email address.
