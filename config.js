const BOOKING_URL = process.env.BOOKING_URL || 'https://soyol-spa-salon.boringwork.space';
const BASE_URL = process.env.BASE_URL || 'https://soyol-chat-bot.onrender.com';

for (const [key, value] of Object.entries({ BOOKING_URL, BASE_URL })) {
  const url = new URL(value);
  if (url.protocol !== 'https:' || url.username || url.password) {
    throw new Error(`${key} must be an HTTPS URL without credentials`);
  }
}
if (new URL(BOOKING_URL).origin === new URL(BASE_URL).origin) {
  throw new Error('BOOKING_URL must point to the external booking provider');
}

module.exports = { BOOKING_URL, BASE_URL: BASE_URL.replace(/\/$/, '') };
