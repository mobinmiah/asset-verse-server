const path = require('node:path');
require('dotenv').config({ path: path.join(__dirname, '.env') });

const env = process.env;
const required = ['MONGODB_URI', 'ACCESS_TOKEN_SECRET', 'STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET', 'FB_SERVICE_KEY'];
const missing = required.filter((key) => !env[key]);
if (missing.length) throw new Error(`Missing required server environment variables: ${missing.join(', ')}`);
if (env.ACCESS_TOKEN_SECRET === 'replace_with_a_long_random_secret' || env.ACCESS_TOKEN_SECRET.length < 32) {
  throw new Error('ACCESS_TOKEN_SECRET must be a unique random value of at least 32 characters. Generate one with: node -e "console.log(require(\'crypto\').randomBytes(48).toString(\'hex\'))"');
}
if (env.STRIPE_SECRET_KEY === 'sk_test_replace_me' || env.STRIPE_WEBHOOK_SECRET === 'whsec_replace_me') {
  throw new Error('Replace the Stripe API and webhook placeholders with real test or live credentials.');
}
if (env.FB_SERVICE_KEY === 'base64_encoded_service_account_json') {
  throw new Error('Replace FB_SERVICE_KEY with the base64 encoded Firebase Admin service account JSON.');
}

let firebaseServiceAccount;
try {
  firebaseServiceAccount = JSON.parse(Buffer.from(env.FB_SERVICE_KEY, 'base64').toString('utf8'));
} catch {
  throw new Error('FB_SERVICE_KEY must be base64 encoded Firebase Admin service-account JSON.');
}

module.exports = Object.freeze({
  port: Number(env.PORT) || 3000,
  mongodbUri: env.MONGODB_URI,
  accessTokenSecret: env.ACCESS_TOKEN_SECRET,
  stripeSecretKey: env.STRIPE_SECRET_KEY,
  stripeWebhookSecret: env.STRIPE_WEBHOOK_SECRET,
  siteDomain: env.SITE_DOMAIN || 'http://localhost:5173',
  allowedOrigins: (env.CORS_ORIGIN || env.SITE_DOMAIN || 'http://localhost:5173').split(',').map((origin) => origin.trim()),
  firebaseServiceAccount,
});
