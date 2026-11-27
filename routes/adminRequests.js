const { ADMIN_REQUEST_STATUS_FILTERS } = require('../services/inputValidation');

function registerAdminRequestsRoutes(context) {
  const { app, queryString, queryInt, requestCollection, verifyToken, verifyAdmin } = context;
    app.get("/admin/requests", verifyToken, verifyAdmin, async (req, res) => {
        try {
            const page = queryInt(req.query.page, 1, 1, 100000);
            const limit = queryInt(req.query.limit, 10, 1, 100);
            const status = queryString(req.query.status);
            if (page === null || limit === null || status === null || (status && !ADMIN_REQUEST_STATUS_FILTERS.includes(status))) {
                return res.status(400).send({ message: 'Invalid request status filter' });
            }

            const skip = (page - 1) * limit;

            let query = {};
            if (status && status !== "all") {
                query.status = status;
            }

            const requests = await requestCollection
                .find(query)
                .sort({ requestDate: -1 })
                .skip(skip)
                .limit(limit)
                .toArray();

            const total = await requestCollection.countDocuments(query);

            res.send({
                requests,
                total,
                page,
                totalPages: Math.ceil(total / limit)
            });
        } catch (error) {
            console.error(error);
            res.status(500).send({ message: "Server error" });
        }
    });
}

module.exports = { registerAdminRequestsRoutes };
