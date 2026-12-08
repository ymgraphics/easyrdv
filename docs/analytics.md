# Analytics

The **Analytics** screen is for the clinic's owner only. Every figure is computed in `lib/analytics.ts`, tested in `tests/analytics.test.ts`, and can be downloaded as CSV from its section.

## Try it with demo data

1. Start the app: `npm run dev`
2. In another terminal: `PORT=5173 npm run seed` (use the port the app runs on)
3. Sign in with the demo account written at the top of `app/api/dev/seed/route.ts`

The seed creates the "demo" clinic with three months of visits, two weeks ahead, WhatsApp messages, replies and booking-page visitors. It is the same data on every run, and running it again rebuilds the demo clinic. It works only in development.

## How each figure is counted

Days are calendar days in the clinic's timezone. A visit belongs to the day it takes place, not the day it was booked.

| Figure | Counted as |
| --- | --- |
| Booked | Visits in the period, whatever happened to them. A visit moved to another time counts once, at its new time. |
| No-show rate | Missed visits over visits that took place or were missed. |
| Cancellation rates | Cancelled by the patient, or by the clinic, over booked visits. |
| Late cancellation | Cancelled less than 24 hours before the visit. |
| New patient | Their first visit ever is in the period. |
| Came more than once | Patients with two or more visits in the period (cancelled ones left out), over patients with a visit. |
| Lead time | Days between booking and visit. Walk-ins are left out. |
| Capacity | Time taken by visits over opening hours, minus days off. Cancelled visits free their time; visits outside opening hours are left out. Afternoons start at 13:00. |
| Booking page | Visitors per step. A visitor is counted once a day per step, from a hash of the day, IP address and browser that changes daily. No cookie is set and no IP address is stored. Reaching a step counts the steps before it. Filters by practitioner and service do not apply. |
| WhatsApp | Messages due in the period. "Failed" includes messages that went back to the To send screen after a failed automatic send. Reply rates are over reminders sent. |
| Revenue estimate | Completed visits times the price of the service when it was booked. Hidden when no service has a price. |

## Shared links

Add `?src=` and a short word to the booking link (`?src=instagram`, `?src=poster`): bookings made from it appear under **By shared link**.
