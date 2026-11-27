const { normalizeProductType, productTypeQuery } = require('../services/inputValidation');

function registerAdminAssetsRoutes(context) {
  const { app, queryString, escapeRegex, queryInt, assetsCollection, verifyToken, verifyAdmin } = context;
    app.get("/admin/assets", verifyToken, verifyAdmin, async (req, res) => {
        try {
            const page = queryInt(req.query.page, 1, 1, 100000);
            const limit = queryInt(req.query.limit, 10, 1, 100);
            const rawSearch = queryString(req.query.search);
            const type = queryString(req.query.type);
            const status = queryString(req.query.status);
            if (page === null || limit === null || rawSearch === null || type === null || status === null) return res.status(400).send({ message: 'Invalid search, filter, or pagination values' });
            if (type && type !== 'all' && !normalizeProductType(type)) return res.status(400).send({ message: 'Invalid product type' });
            const search = escapeRegex(rawSearch);

            const skip = (page - 1) * limit;

            let query = {};
            if (search) {
                query.$or = [
                    { productName: { $regex: search, $options: "i" } },
                    { companyName: { $regex: search, $options: "i" } },
                    { hrEmail: { $regex: search, $options: "i" } }
                ];
            }
            if (type && type !== "all") {
                query.productType = productTypeQuery(normalizeProductType(type));
            }
            if (status && status !== "all") {
                query.status = status;
            }

            const assets = await assetsCollection
                .find(query)
                .sort({ createdAt: -1 })
                .skip(skip)
                .limit(limit)
                .toArray();

            const total = await assetsCollection.countDocuments(query);

            res.send({
                assets,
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

module.exports = { registerAdminAssetsRoutes };
