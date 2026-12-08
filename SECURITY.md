# Security

easyrdv holds patient appointments and phone numbers, so security reports are taken seriously.

## Reporting a problem

Please do not open a public issue for a security problem. Report it privately on GitHub: open the repository's **Security** tab and choose **Report a vulnerability**.

Say what you found, how to reproduce it and what it lets someone do. You will get an answer within 7 days. Please give us 90 days to release a fix before you publish anything.

## Supported versions

Only the latest version on the `main` branch gets security fixes until version 1.0.0 is released.

## Worth knowing

- One clinic must never see another clinic's data. A way around this is the most serious kind of report.
- Automatic WhatsApp sending can get a number banned by WhatsApp. That is a known risk explained in the [README](README.md#sending-whatsapp-messages), not a security problem.
