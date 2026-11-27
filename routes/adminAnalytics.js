const { getAdminAssetAnalytics, getAdminOverview } = require('../services/adminQueries');

function registerAdminAnalyticsRoutes(context) {
  const { app, verifyToken, verifyAdmin, usersCollection, assetsCollection, requestCollection } = context;
    app.get("/admin/analytics/overview", verifyToken, verifyAdmin, async (req, res) => {
        try {
            const overview = await getAdminOverview({
                usersCollection,
                assetsCollection,
                requestCollection,
            });
            res.send(overview);
        } catch (error) {
            console.error(error);
            res.status(500).send({ message: "Server error" });
        }
    });

    app.get("/admin/analytics/assets", verifyToken, verifyAdmin, async (req, res) => {
        try {
            const analytics = await getAdminAssetAnalytics({ assetsCollection });
            res.send(analytics);
        } catch (error) {
            console.error('Admin asset analytics error:', error);
            res.status(500).send({ message: "Server error" });
        }
    });
}

module.exports = { registerAdminAnalyticsRoutes };
