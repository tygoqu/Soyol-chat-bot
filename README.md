# Soyol Salon Messenger chatbot

Mongolian Messenger assistant for Soyol Spa Salon. All booking uses **https://soyol-spa-salon.boringwork.space**, the active BoringWork page associated with the Tumendelger account.

BoringWork owns appointments, availability, confirmation emails, reminders and cancellations. This bot has no Google Sheets, SMTP, subscriber database or old broadcast system. It never reads or writes the old spreadsheet or sends email. `googleapis` and `nodemailer` are removed from the dependencies and lockfile.

## Run

Use Node.js 22 or newer. Run `npm ci`, set the values from `.env.example` in hosting, then `npm start`. For local development, copy `.env.example` to `.env` and run `node --env-file=.env index.js`. Never commit credentials.

Required for Messenger: `TOKEN` (Page access token), `PAGE_ID`, `VERIFY_TOKEN`, and `APP_SECRET` (Meta App Secret). Facebook POST requests must carry a valid `X-Hub-Signature-256`. Set a new random `ADMIN_SECRET` to enable menu administration; there is no default password. `GEMINI_API_KEY` is optional: booking, contact and menu navigation work without AI.

Keep `BOOKING_URL` at the BoringWork URL above and remove any legacy hosting override pointing at `/booking`. `BASE_URL` identifies the chatbot's own HTTPS origin for redirect-loop validation. Remove unused Sheets, Google service-account and SMTP variables from hosting; the bot does not use them.

## Get Started and hamburger menu

On startup the bot checks that the Page token matches `PAGE_ID`, registers **Get Started first**, then the persistent menu. It reads both settings back from Meta and only reports success if the expected payload and all three menu buttons are present. It never deletes the menu before updating it.

Open `/admin` to check settings or re-register both menus using the admin password. The browser sends the password in an Authorization header. Authenticated GET `/messenger-status` returns the saved menu state; POST `/setup` registers and verifies it. API errors and wrong-Page tokens surface as failures rather than a false success.

Meta prerequisites still apply: the Page token needs `pages_messaging`, and apps in Development Mode only show profile settings to people with an app role. The Page must be subscribed to `messages` and `messaging_postbacks` for button actions to reach this webhook. Get Started is displayed for new conversations; test from a new conversation and refresh/reopen Messenger after changing the persistent menu. Existing conversations can type `menu`, `цэс`, `эхлэх`, `start` or `get started` to open the main menu even when the client does not display an entry button.

References: [Meta Messenger Profile API](https://developers.facebook.com/docs/graph-api/reference/page/messenger_profile/), [Meta Page webhooks](https://developers.facebook.com/docs/graph-api/webhooks/getting-started/webhooks-for-pages/), [Get Started testing guidance](https://docs.cloud.google.com/dialogflow/cx/docs/concept/integration/meta-messenger#get_started_button).

## Routes

- GET `/booking`, `/booking.html` and `/cancel` redirect to BoringWork. Cancellation guidance in chat points customers to the private management link in their BoringWork confirmation email.
- Old booking writes, availability, cancellation, subscriber stats, broadcasts and Sheets-admin APIs return HTTP 410 and the BoringWork URL. Old records are untouched.
- `/info` serves the salon's supplied details directly, with BoringWork booking links. Edit `DEFAULT_INFO` in `infoRoutes.js` to update those details; `info.js` re-exports the same implementation.
- `/` is a health endpoint.

## Checks and limits

Run `npm run check` and `npm test`. Tests exercise real Express middleware through Node HTTP streams without opening network sockets. Facebook and Gemini are mocked; tests never send customer messages or create appointments. CI performs a clean locked install, syntax checks, tests and a production dependency audit.

Conversation history, per-sender ordering, rate limiting and 24-hour message deduplication are bounded in memory and reset on restart. Use one bot instance. Shared storage and a durable queue are needed for multiple instances or durable delivery across restarts.

Live Messenger UI visibility and account permissions require checking the deployed bot with the real Page token. Passing source tests cannot verify Meta app mode or Messenger client behavior.
