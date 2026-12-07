# Soyol Salon Messenger chatbot

Soyol Spa Salon's Mongolian Messenger assistant. All new appointments go to the salon's active BoringWork page, **https://soyol-spa-salon.boringwork.space**, associated with the Tumendelger account.

## Run

Use Node.js 22 or newer. Install with `npm ci`, set the variables described in `.env.example`, then run `npm start`. For local development, copy `.env.example` to `.env` and use `node --env-file=.env index.js`. Never commit real credentials or environment files.

Set `TOKEN`, `VERIFY_TOKEN`, `APP_SECRET` (the Meta App Secret, not the Page token), and `PAGE_ID` in the hosting environment. Facebook must send `X-Hub-Signature-256` on POST `/webhook`. Unsigned requests are rejected; a missing App Secret disables incoming webhook processing. A missing or empty verification token cannot verify a webhook. `ADMIN_SECRET` must be a new random secret; there is no default password.

Keep `BOOKING_URL` set to the BoringWork URL above. Remove any old host environment override pointing at `/booking`. `BASE_URL` is the chatbot's own HTTPS origin and remains independent of the booking provider.

## Booking and historical appointments

- Every Messenger menu, service card, direct booking reply and salon info button uses `BOOKING_URL`.
- GET `/booking` and `/booking.html` redirect to BoringWork. Old booking submission and availability endpoints return HTTP 410 with the new URL and never write appointments to Sheets.
- BoringWork handles availability, confirmations, cancellation and private management links for new appointments. The chatbot never claims to book or cancel an appointment itself.
- `/cancel` and `/cancel-booking` remain available only for historical Google Sheets bookings. Google service-account credentials, the spreadsheet and optional SMTP credentials are still required for those cancellations. Existing historical rows are preserved; startup no longer migrates or clears booking data.

## Salon info and administration

`/info` is connected to the app and reads `INFO_SHEET` using the configured spreadsheet and credentials. It caches content for one minute and serves the last known details (or the built-in salon details) if Sheets is unavailable. `info.js` re-exports `infoRoutes.js` so the implementations cannot drift.

`/admin` opens the broadcast form. The stats and broadcast APIs accept `Authorization: Bearer ADMIN_SECRET`; legacy query/body authentication remains supported. `/info-admin?secret=ADMIN_SECRET` edits salon details. Sensitive pages disable caching and referrers. Admin attempts and legacy cancellations are rate limited.

The Messenger persistent menu updates automatically on process startup when `TOKEN` is configured. To refresh it manually, send an authenticated **POST** to `/setup` with `Authorization: Bearer ADMIN_SECRET`. The old GET setup action is removed. Registration updates the menu without deleting it first and surfaces API failures.

## Validation

Run `npm run check` and `npm test`. Tests run real Express middleware through Node HTTP streams without opening a network socket. Facebook, Gemini and Google Sheets are mocked, so tests do not send messages, emails or create appointments.

The tests cover booking redirects and retired writes, authentication and signatures, duplicate delivery and retry behavior, ignored echoes/receipts, quick replies, cancellation guidance, AI failure/history, persistent menu registration, broadcast failure counts, escaped HTML and public info fallback.

## Operational limits

Conversation history, per-sender ordering, rate limits and duplicate-event tracking are bounded in memory and reset on restart. Duplicate tracking covers 24 hours in a single process. Deploy one bot instance; multiple instances or durable delivery across restarts require shared storage and a durable job queue. Webhook processing is awaited before acknowledging delivery; completed message IDs prevent repeated replies when Meta retries within the same process.

Live Meta, Gemini, SMTP and Sheets credentials must be checked on the hosting service before rollout. A dependency audit and clean `npm ci` run are part of CI; source tests do not establish external account permissions or live delivery.
