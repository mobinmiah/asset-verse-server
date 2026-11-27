function registerCheckoutRoutes(context) {
    const { app, config, stripe, applyPaidCheckout, db, verifyToken, verifyHR } = context;

    app.post("/checkout-session", verifyToken, verifyHR, async (req, res) => {
        try {
            const email = req.decoded.email;
            const packageInfo = req.body;
            if (!packageInfo || typeof packageInfo.name !== 'string' || !packageInfo.name.trim()) {
                return res.status(400).send({ message: 'Package name is required' });
            }
            const configuredPackage = await db.collection('packages').findOne({ name: packageInfo.name.trim() });
            if (!configuredPackage || !Number.isFinite(Number(configuredPackage.price)) || Number(configuredPackage.price) <= 0) {
                return res.status(400).send({ message: "Unknown or invalid package" });
            }
            const amount = Math.round(Number(configuredPackage.price) * 100);
            const session = await stripe.checkout.sessions.create({
                line_items: [{
                    price_data: {
                        currency: "USD",
                        unit_amount: amount,
                        product_data: { name: configuredPackage.name },
                    },
                    quantity: 1,
                }],
                customer_email: email,
                mode: "payment",
                metadata: { email, packageName: configuredPackage.name },
                success_url: `${config.siteDomain}/dashboard/payment-success?session_id={CHECKOUT_SESSION_ID}`,
                cancel_url: `${config.siteDomain}/dashboard/payment-cancelled`,
            });
            res.send({ url: session.url });
        } catch (error) {
            console.error('Failed to create checkout session:', error);
            res.status(500).send({ message: "Failed to create checkout session" });
        }
    });

    app.patch("/payment-success", verifyToken, verifyHR, async (req, res) => {
        try {
            const sessionId = req.body.sessionId;
            if (typeof sessionId !== 'string' || !sessionId.startsWith('cs_')) {
                return res.status(400).send({ success: false, message: 'A valid checkout session ID is required' });
            }
            const session = await stripe.checkout.sessions.retrieve(sessionId);
            if (session.customer_email !== req.decoded.email || session.metadata?.email !== req.decoded.email) {
                return res.status(403).send({ success: false, message: "Payment session does not belong to this user" });
            }
            const result = await applyPaidCheckout({ db, session });
            if (!result.applied) return res.status(400).send({ success: false, message: result.reason });
            res.send({ success: true, message: `Plan upgraded to ${result.packageName}` });
        } catch (error) {
            console.error('Failed to confirm payment:', error);
            res.status(500).send({ success: false, message: "Something went wrong" });
        }
    });
}

module.exports = { registerCheckoutRoutes };
