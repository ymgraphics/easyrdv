# Roadmap

easyrdv is built in seven phases. This page says where it stands. Details of each choice are in [DECISIONS.md](DECISIONS.md).

## Done

- Accounts, clinics and roles (owner, practitioner, staff), with every action checked on the server
- Public booking page: services, days, times, a hold while the patient types, change and cancel from a private link, calendar file
- Dashboard: Today, Calendar (week), appointments, patients, new appointment, appointment page, services, opening hours, days off, team and invitations
- Account emails: confirm your email, invitations, password reset
- WhatsApp: tap to send, automatic sending through the gateway, replies (stop, 1 to confirm, 2 to cancel), staff inbox, editable texts, delivered and read marks
- Analytics with CSV export, booking-page funnel, demo seed
- French, Arabic and English

## Next

1. **Share screen:** copy link, QR code and printable poster, website widget, tagged links per channel
2. **Branding:** colours, logo and cover on the booking page, with a live preview
3. **Settings:** clinic details, booking rules, privacy policy, data export and deletion
4. **Calendar:** day and month views, move a visit by dragging, click a free time to book, a filter per practitioner
5. **Practitioners:** their own calendar, hours and patients
6. **Security:** two-step sign-in, audit log, bot protection on the booking page
7. **Release:** deploy guide, Docker image for the gateway, continuous integration, end-to-end tests, platform admin, version 1.0.0

## Known limits today

- Automatic WhatsApp sending has been tested with simulated messages only, not yet with a real phone.
- Email as a fallback when WhatsApp fails is not built: the booking form does not ask for an email address.
