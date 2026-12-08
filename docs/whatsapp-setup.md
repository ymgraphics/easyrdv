# WhatsApp setup

easyrdv sends appointment messages from each clinic's own WhatsApp number, for free, in one of two ways.

| Way | What happens | Risk |
| --- | --- | --- |
| Tap to send (default) | Each message waits on the **To send** screen. A staff member opens it in WhatsApp and presses Send. | None. |
| Automatic sending | The owner links the clinic's number once. Messages then leave on their own. | WhatsApp can ban the number. |

## Read this before you turn on automatic sending

Automatic sending uses [Baileys](https://github.com/WhiskeySockets/Baileys), an unofficial library. It is not affiliated with WhatsApp, and sending automatic messages goes against WhatsApp's rules. **WhatsApp can ban the number at any time.** The protections built into easyrdv lower that risk. They do not remove it.

- Use a SIM card kept for the clinic. Never link a personal number.
- Messages go only to patients who booked and ticked the WhatsApp box, and only about their appointment. There is no bulk or promotional sending anywhere in easyrdv.
- A clinic sends one message at a time, a few seconds apart, 150 a day at most.
- Reminders that fall between 21:00 and 08:00 (clinic time) wait until 08:00.

If a banned number is not acceptable for your clinic, stay on tap to send.

## What you need

- The easyrdv app, running.
- A machine that stays on (a small server, or an office computer that is never turned off) with Node.js 22.18 or newer. The WhatsApp gateway runs there. It only makes outgoing calls to the app, so it needs no open port and no public address.
- The clinic's phone, with WhatsApp installed on the clinic's number.

## Start the gateway

1. Create a shared password: `openssl rand -base64 32`
2. Give it to the app as `GATEWAY_SECRET`. Locally, add it to `.dev.vars`. For a deploy, follow [docs/deploy.md](deploy.md#automatic-whatsapp-sending-optional)
3. On the machine that stays on, in the `whatsapp-gateway` folder: `npm ci`
4. Copy `.env.example` to `.env` and fill in `APP_URL`, `GATEWAY_SECRET` (the same value) and `ENCRYPTION_KEY` (a second value from `openssl rand -base64 32`).
5. Start it: `npm start`. It prints `[gateway] started`.

Keep `ENCRYPTION_KEY` and the `data` folder. They hold each clinic's WhatsApp link, encrypted. If either is lost, every clinic must link its number again.

## Link a clinic's number

1. Sign in as the clinic's owner and open **WhatsApp** in the dashboard.
2. Read the warning, tick the box and press **Link a number**. A code appears within a few seconds.
3. On the clinic's phone: WhatsApp, then Settings, then Linked devices, then Link a device. Point the phone at the code.
4. The screen changes to "Automatic sending is on" and shows the number.

The code is dropped after 10 minutes if nobody scans it. Press **Link a number** again to get a new one.

## Replies from patients

With a linked number, easyrdv reads the texts patients send back:

| The patient writes | What happens |
| --- | --- |
| `stop` (or `arrêt`, `arrêter`, `unsubscribe`, `توقف`, `إيقاف`, `قف`), alone in the message | The patient gets no more WhatsApp messages from this clinic. Messages already waiting are dropped. |
| `1` | Their next appointment is marked "confirmed by the patient". |
| `2` | Their next appointment is cancelled and the time is free again, if the clinic's cancellation deadline has not passed. |
| Anything else, or a `2` after the deadline | It appears on the **Inbox** screen for a person to answer. |

Texts from numbers that are not patients of the clinic are dropped and never stored. This is one more reason to use a number kept for the clinic: on a personal number, private conversations would pass through the gateway before being dropped.

On tap to send there is no linked number, so replies arrive only on the clinic's phone.

## When something goes wrong

| What you see | What it means | What to do |
| --- | --- | --- |
| "The sending program is not answering" | The gateway is stopped, or cannot reach the app. | Start it again and check `APP_URL` and `GATEWAY_SECRET`. Meanwhile, send from the **To send** screen. |
| "The link to your WhatsApp number ended" (and an email) | The number was logged out, for example from the phone's Linked devices list. | Link the number again. |
| "WhatsApp blocked this number" | WhatsApp banned or restricted the number. | Send from the **To send** screen. Do not link the number again until it works normally on the phone. Consider staying on tap to send. |
| A card on **To send** says automatic sending did not work | That message failed three times, or the number has no WhatsApp. | Send it by hand or call the patient. |

In every case nothing is lost: messages that were not sent wait on the **To send** screen.

## Stop automatic sending

Open **WhatsApp** in the dashboard and press **Stop automatic sending**. The gateway logs the number out and deletes its stored link.

## Updating after WhatsApp changes

WhatsApp changes its protocol without notice, and sending can break until Baileys catches up. To update:

1. In `whatsapp-gateway`, check the latest version: `npm view baileys version`. Install only the package named exactly `baileys`, from the WhiskeySockets repository. A lookalike package would get full access to the clinics' WhatsApp accounts.
2. `npm install --save-exact baileys@<version>`
3. `npm test`, then start the gateway and link a test number.
4. If something no longer compiles or works, the only file that uses the library is `src/wa.ts`.

## What each message can contain

On the **Message texts** screen each type of message has its own switch, and its text can use these words:

| Word | Replaced by |
| --- | --- |
| `{name}` | The patient's first name |
| `{clinic}`, `{practitioner}` | The clinic and the practitioner |
| `{date}`, `{time}` | The appointment, in the clinic's time |
| `{link}` | The patient's own page to change or cancel this appointment |
| `{address}` | The clinic's address (empty when none is set) |

The reminder two hours before is off until you turn it on. Reminders are never sent between 21:00 and 08:00, and a reminder that is still waiting when the appointment starts is dropped.

`{link}` is rebuilt from the `BETTER_AUTH_SECRET` setting. If you change that setting, links in messages already sent stop working. Appointments booked before this feature get the clinic's booking page as their link.

## Delivered and read

With a linked number, the appointment page lists every message about the visit with its state: planned, waiting, sent, delivered or read. "Read" appears only when the patient has read receipts turned on in WhatsApp. With tap to send, the list stops at "sent", which is when a staff member pressed **Mark as sent**.

## The WhatsApp button on the patient's page

When a number is linked and the patient agreed to WhatsApp messages, their appointment page shows **Get my confirmation on WhatsApp**. It opens WhatsApp with a short message to the clinic, ready to send. A number the patient wrote to first is less likely to be reported or banned. easyrdv recognises this opening message and does not put it in the Inbox.

## Not built yet

- Email as a fallback when WhatsApp fails: the booking form does not ask for an email address.
