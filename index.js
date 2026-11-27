const config = require('./config');
const express = require('express');
const cors = require('cors');
const app = express();
const port = config.port;
const firebaseAdmin = require('firebase-admin');
const jwt = require('jsonwebtoken');
const stripe = require('stripe')(config.stripeSecretKey);
const { applyPaidCheckout } = require('./services/subscriptionService');
const { issueAccessToken } = require('./services/authService');
const { registerAuthRoutes } = require('./routes/auth');
const { registerPackageRoutes } = require('./routes/packages');
const { registerCheckoutRoutes } = require('./routes/checkout');
const { registerUserRoutes } = require('./routes/users');
const { registerAssetRoutes } = require('./routes/assets');
const { registerRequestRoutes } = require('./routes/requests');
const { registerAdminRoutes } = require('./routes/admin');
const { registerReviewRoutes } = require('./routes/reviews');
const { MongoClient, ServerApiVersion, ObjectId } = require('mongodb');

firebaseAdmin.initializeApp({ credential: firebaseAdmin.credential.cert(config.firebaseServiceAccount) });

// Stripe requires the untouched request bytes to verify webhook signatures.
app.post('/webhook', express.raw({ type: 'application/json' }), async (req, res) => {
  const signature = req.headers['stripe-signature'];
  if (!signature) return res.status(400).send({ message: 'Webhook signature is missing' });
  let event;
  try { event = stripe.webhooks.constructEvent(req.body, signature, config.stripeWebhookSecret); }
  catch { return res.status(400).send({ message: 'Invalid webhook signature' }); }
  const events = app.locals.db.collection('stripeWebhookEvents');
  if (await events.findOne({ eventId: event.id })) return res.send({ received: true, duplicate: true });
  if (event.type === 'checkout.session.completed') {
    const result = await applyPaidCheckout({ db: app.locals.db, session: event.data.object });
    if (!result.applied) console.warn('Stripe checkout was verified but not applied:', result.reason);
  }
  try {
    await events.insertOne({ eventId: event.id, eventType: event.type, processedAt: new Date() });
  } catch (error) {
    if (error.code !== 11000) throw error;
  }
  res.send({ received: true });
});

app.use(cors({ origin: config.allowedOrigins }));
app.use(express.json());

const isObjectId = (value) => typeof value === 'string' && /^[a-f0-9]{24}$/i.test(value);
const queryString = (value, fallback = '') => value === undefined ? fallback : (typeof value === 'string' ? value : null);
const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const queryInt = (value, fallback, min, max) => {
    if (value === undefined) return fallback;
    if (typeof value !== 'string' || !/^\d+$/.test(value)) return null;
    const parsed = Number(value);
    return Number.isSafeInteger(parsed) && parsed >= min && parsed <= max ? parsed : null;
};

const client = new MongoClient(config.mongodbUri, {
  serverApi: { version: ServerApiVersion.v1, strict: true, deprecationErrors: true }
});

async function run() {
  try {
    await client.connect();
    const db = client.db('assetVerseDB');
    app.locals.db = db;
    const admin = db.collection('admin');
    const packagesCollection = db.collection('packages');
    const usersCollection = db.collection('users');
    const assetsCollection = db.collection('assets');
    const requestCollection = db.collection('requests');
    const reviewsCollection = db.collection('reviews');
    const { createAuthMiddleware } = require('./middleware/auth');
    const auth = createAuthMiddleware({
      jwt,
      firebaseAdmin,
      accessTokenSecret: config.accessTokenSecret,
      adminCollection: admin,
      usersCollection,
    });
    const routeContext = {
      app, config, stripe, applyPaidCheckout, issueAccessToken, jwt, firebaseAdmin,
      ObjectId, isObjectId, queryString, escapeRegex, queryInt, db, admin,
      packagesCollection, usersCollection, assetsCollection, requestCollection, reviewsCollection,
      ...auth,
    };
    registerAuthRoutes(routeContext);
    registerPackageRoutes(routeContext);
    registerCheckoutRoutes(routeContext);
    registerUserRoutes(routeContext);
    registerAssetRoutes(routeContext);
    registerRequestRoutes(routeContext);
    registerAdminRoutes(routeContext);
    registerReviewRoutes(routeContext);

    app.listen(port, () => console.log(`AssetVerse API listening on port ${port}`));
  } catch (error) {
    console.error('Database connection error:', error);
  }
}

run().catch(console.dir);