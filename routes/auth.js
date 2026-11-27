const { rateLimit } = require('express-rate-limit');
const { resolveActiveAccount } = require('../services/authService');

function registerAuthRoutes(context) {
    const { app, config, issueAccessToken, jwt, admin, usersCollection, verifyFirebaseIdentity, requireVerifiedFirebaseEmail } = context;
    const tokenIssueLimiter = rateLimit({
        windowMs: 15 * 60 * 1000,
        limit: 10,
        standardHeaders: true,
        legacyHeaders: false,
        message: { message: 'Too many sign-in attempts. Try again later.' },
    });

    app.get('/', (req, res) => {
        res.send(' Verse Server is Running');
    });

    app.post("/jwt", tokenIssueLimiter, verifyFirebaseIdentity, requireVerifiedFirebaseEmail, async (req, res) => {
        const email = req.firebaseUser.email;
        if (!email) return res.status(403).send({ message: 'Firebase email is required' });

        await usersCollection.updateOne(
            { email, status: 'pending' },
            { $set: { status: 'active', emailVerifiedAt: new Date(), updatedAt: new Date() } }
        );
        const account = await resolveActiveAccount({ email, adminCollection: admin, usersCollection });
        if (!account) return res.status(403).send({ message: 'Account profile is missing or inactive' });

        const token = issueAccessToken({ jwt, email, accessTokenSecret: config.accessTokenSecret });
        res.send({ token });
    });
}

module.exports = { registerAuthRoutes };
