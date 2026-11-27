// Register the assets API endpoints using shared application dependencies.
const { ASSET_STATUS_FILTERS, normalizeProductType, productTypeQuery, validateAssetInput } = require('../services/inputValidation');
const {
    createAssetIdentifiers,
    getAssetScope,
    getAssetStatusDistribution,
    getAssetTypeDistribution,
    getDashboardStats,
    getMonthlyTrends,
    getTopRequestedAssets,
} = require('../services/assetService');

function registerAssetRoutes(context) {
    const { app, ObjectId, isObjectId, queryString, escapeRegex, queryInt, usersCollection, assetsCollection, requestCollection, verifyToken, verifyHR, verifyEmployee, verifyDashboardViewer } = context;
    const employeeAssetFields = {
        assetCode: 1, productName: 1, productImage: 1, productType: 1, productQuantity: 1,
        category: 1, brand: 1, model: 1, department: 1, location: 1,
        description: 1, companyName: 1, companyLogo: 1, hrEmail: 1, status: 1,
        requestCount: 1, createdAt: 1, updatedAt: 1,
    };

        app.post('/assets', verifyToken, verifyHR, async (req, res) => {
            try {
                const { asset, error } = validateAssetInput(req.body);
                if (error) return res.status(400).send({ message: error });
                const hrEmail = req.decoded.email;
                const hrProfile = await usersCollection.findOne({ email: hrEmail, role: 'hr', status: 'active' });
                if (!hrProfile) return res.status(403).send({ message: 'Active HR profile required' });
                const { serialNumber, assetCode } = createAssetIdentifiers(asset);
                const now = new Date();
                const enrichedAsset = {
                    ...asset,
                    hrEmail,
                    companyName: hrProfile.companyName,
                    companyLogo: hrProfile.companyLogo || '',
                    serialNumber,
                    assetCode,
                    status: "Available",
                    assignedTo: null,
                    assignedEmployeeName: null,
                    assignedDate: null,
                    expectedReturnDate: null,
                    requestCount: 0,
                    createdAt: now,
                    updatedAt: now,
                };
                const result = await assetsCollection.insertOne(enrichedAsset);
                res.send(result);
            } catch (error) {
                console.error('Asset creation error:', error);
                res.status(500).send({ message: 'Error creating asset' });
            }
        });

        app.get("/assets", verifyToken, async (req, res) => {
            try {
                const rawSearchText = queryString(req.query.searchText);
                const status = queryString(req.query.status);
                const type = queryString(req.query.type);
                if (rawSearchText === null || status === null || type === null || (status && !ASSET_STATUS_FILTERS.includes(status))) return res.status(400).send({ message: 'Invalid search or asset filter' });
                const searchText = escapeRegex(rawSearchText);
                const page = queryInt(req.query.page, 1, 1, 100000);
                const limit = queryInt(req.query.limit, 0, 0, 1000);
                if (page === null || limit === null) return res.status(400).send({ message: 'Invalid pagination values' });
                const skip = (page - 1) * limit;
                const email = req.decoded.email;

                const isAdmin = req.accountRole === 'admin';

                let query = {};
                let baseQuery = {}; // For stats calculation

                if (isAdmin) {
                    // Admin sees all assets across all organizations
                    if (searchText) {
                        query.$or = [
                            { productName: { $regex: searchText, $options: "i" } },
                            { companyName: { $regex: searchText, $options: "i" } },
                            { hrEmail: { $regex: searchText, $options: "i" } },
                            { brand: { $regex: searchText, $options: "i" } },
                            { model: { $regex: searchText, $options: "i" } },
                            { category: { $regex: searchText, $options: "i" } }
                        ];
                    }
                    // Base query for admin is empty (all assets)
                    baseQuery = {};
                } else {
                    const scope = await getAssetScope(req, usersCollection);
                    if (!scope) return res.status(403).send({ message: 'Forbidden access' });
                    query = { ...scope };
                    baseQuery = { ...scope };
                    if (searchText) {
                        query.$or = [
                            { productName: { $regex: searchText, $options: "i" } },
                            { productType: { $regex: searchText, $options: "i" } },
                            { brand: { $regex: searchText, $options: "i" } },
                            { model: { $regex: searchText, $options: "i" } },
                            { category: { $regex: searchText, $options: "i" } }
                        ];
                        Object.assign(query, scope);
                    }
                }

                // Add status filter
                if (status === 'available') {
                    query.productQuantity = { $gt: 0 };
                } else if (status === 'unavailable') {
                    query.productQuantity = { $lte: 0 };
                }

                // Add type filter
                if (type && type !== 'all') {
                    const normalizedType = normalizeProductType(type);
                    if (!normalizedType) return res.status(400).send({ message: 'Invalid product type' });
                    query.productType = productTypeQuery(normalizedType);
                }

                const cursor = assetsCollection.find(query);
                if (!isAdmin && req.accountRole === 'employee') cursor.project(employeeAssetFields);
                cursor.sort({ createdAt: -1 });

                let assets;
                if (limit > 0) {
                    assets = await cursor.skip(skip).limit(limit).toArray();
                } else {
                    assets = await cursor.toArray();
                }

                const total = await assetsCollection.countDocuments(query);

                // Calculate stats for admin (based on base query, not filtered query)
                let stats = {};
                if (isAdmin) {
                    const [totalStats, availableStats, outOfStockStats] = await Promise.all([
                        assetsCollection.countDocuments(baseQuery),
                        assetsCollection.countDocuments({ ...baseQuery, productQuantity: { $gt: 0 } }),
                        assetsCollection.countDocuments({ ...baseQuery, productQuantity: { $lte: 0 } })
                    ]);

                    stats = {
                        total: totalStats,
                        available: availableStats,
                        outOfStock: outOfStockStats
                    };
                }

                // Return format based on role
                if (isAdmin) {
                    res.send({
                        assets,
                        total,
                        page,
                        totalPages: limit > 0 ? Math.ceil(total / limit) : 1,
                        hasMore: limit > 0 ? (page * limit) < total : false,
                        stats
                    });
                } else {
                    // HR expects simple array format for backward compatibility
                    // But we can also send pagination info if limit is specified
                    if (limit > 0) {
                        res.send({
                            assets,
                            total,
                            page,
                            totalPages: Math.ceil(total / limit),
                            hasMore: (page * limit) < total
                        });
                    } else {
                        res.send(assets);
                    }
                }
            } catch (error) {
                console.error('Assets endpoint error:', error);
                res.status(500).send({ message: "Error fetching assets", error: error.message });
            }
        })

        app.get("/assets/public", verifyToken, verifyEmployee, async (req, res) => {
            const rawSearchText = queryString(req.query.searchText);
            if (rawSearchText === null) return res.status(400).send({ message: 'Search must be a string' });
            const searchText = escapeRegex(rawSearchText);
            const limit = queryInt(req.query.limit, 100, 1, 1000);
            const skip = queryInt(req.query.skip, 0, 0, 1000000);
            if (limit === null || skip === null) return res.status(400).send({ message: 'Invalid pagination values' });

            const scope = await getAssetScope(req, usersCollection);
            if (!scope) return res.status(403).send({ message: 'Forbidden access' });
            const query = { ...scope };

            if (searchText) {
                query.$or = [
                    { productName: { $regex: searchText, $options: "i" } },
                    { companyName: { $regex: searchText, $options: "i" } },
                    { productType: { $regex: searchText, $options: "i" } },
                    { brand: { $regex: searchText, $options: "i" } },
                    { model: { $regex: searchText, $options: "i" } },
                    { category: { $regex: searchText, $options: "i" } }
                ];
            }

            const assets = await assetsCollection
                .find(query)
                .project(employeeAssetFields)
                .skip(skip)
                .sort({ createdAt: -1 })
                .limit(limit)
                .toArray();

            const total = await assetsCollection.countDocuments(query);

            res.send({
                assets,
                total,
            });
        });

        app.get("/assets/:id", verifyToken, async (req, res) => {
            if (!isObjectId(req.params.id)) return res.status(400).send({ message: 'Invalid asset ID' });
            const scope = await getAssetScope(req, usersCollection);
            if (!scope) return res.status(403).send({ message: 'Forbidden access' });
            const query = { _id: new ObjectId(req.params.id), ...scope };
            const projection = req.accountRole === 'employee' ? employeeAssetFields : undefined;
            const asset = await assetsCollection.findOne(query, projection ? { projection } : undefined);
            if (!asset) return res.status(404).send({ message: 'Asset not found' });
            res.send(asset);
        });

        app.get("/analytics/asset-types", verifyToken, verifyHR, async (req, res) => {
            const result = await getAssetTypeDistribution(assetsCollection, req.decoded.email);
            res.send(result);
        });

        app.get("/analytics/top-requested-assets", verifyToken, verifyHR, async (req, res) => {
            const result = await getTopRequestedAssets(requestCollection, req.decoded.email);
            res.send(result);
        });

        // HR Dashboard Analytics - Comprehensive stats for HR dashboard
        app.get("/analytics/dashboard-stats", verifyToken, verifyDashboardViewer, async (req, res) => {
            try {
                const result = await getDashboardStats({
                    accountRole: req.accountRole,
                    email: req.decoded.email,
                    usersCollection,
                    assetsCollection,
                    requestCollection,
                });
                if (!result) return res.status(404).send({ message: 'User not found' });
                res.send(result);
            } catch (error) {
                console.error('Dashboard stats error:', error);
                res.status(500).send({ message: "Server error" });
            }
        });

        // HR Analytics - Monthly trends data
        app.get("/analytics/monthly-trends", verifyToken, verifyHR, async (req, res) => {
            try {
                const result = await getMonthlyTrends({
                    requestCollection,
                    assetsCollection,
                    hrEmail: req.decoded.email,
                });
                res.send(result);
            } catch (error) {
                console.error('Monthly trends error:', error);
                res.status(500).send({ message: "Server error" });
            }
        });

        // HR Analytics - Asset status distribution
        app.get("/analytics/asset-status", verifyToken, verifyHR, async (req, res) => {
            try {
                const result = await getAssetStatusDistribution({
                    assetsCollection,
                    requestCollection,
                    hrEmail: req.decoded.email,
                });
                res.send(result);
            } catch (error) {
                console.error('Asset status error:', error);
                res.status(500).send({ message: "Server error" });
            }
        });

        app.patch("/assets/return", verifyToken, verifyEmployee, async (req, res) => {
            try {
                const { assetId } = req.body;
                const employeeEmail = req.decoded.email;

                if (!assetId) {
                    return res.status(400).send({ message: "Asset ID is required" });
                }

                let assetObjectId;
                try {
                    assetObjectId = new ObjectId(assetId);
                } catch (error) {
                    return res.status(400).send({ message: "Invalid asset ID format" });
                }

                // Find the asset
                const asset = await assetsCollection.findOne({ _id: assetObjectId });

                if (!asset) {

                    // Remove the non-existent asset from employee's profile
                    const cleanupResult = await usersCollection.updateOne(
                        { email: employeeEmail },
                        {
                            $pull: {
                                assets: {
                                    assetId: assetObjectId
                                }
                            },
                            $set: { updatedAt: new Date() }
                        }
                    );

                    // Also clean up any related requests
                    await requestCollection.updateMany(
                        { assetId: assetObjectId, employeeEmail: employeeEmail },
                        {
                            $set: {
                                status: "cancelled",
                                note: "Asset was deleted by HR",
                                updatedAt: new Date()
                            }
                        }
                    );

                    return res.send({
                        success: true,
                        message: "Asset was already removed from the system. Your profile has been updated.",
                        cleaned: true
                    });
                }

                // Check if asset is returnable
                if (asset.productType !== "Returnable") {
                    return res.status(400).send({ message: "This asset is not returnable" });
                }

                // Check if the asset is assigned to this employee
                const employee = await usersCollection.findOne({ email: employeeEmail });

                if (!employee || !employee.assets) {
                    return res.status(400).send({ message: "No assets assigned to you" });
                }

                // Find the asset in employee's assets (compare ObjectId properly)
                const assignedAsset = employee.assets.find(a => {
                    // Handle both string and ObjectId formats
                    const employeeAssetId = typeof a.assetId === 'string' ? a.assetId : a.assetId.toString();
                    const requestAssetId = assetId.toString();
                    return employeeAssetId === requestAssetId;
                });

                if (!assignedAsset) {
                    return res.status(400).send({ message: "Asset is not assigned to you" });
                }

                // Update asset - increment quantity and set to available
                const assetUpdateResult = await assetsCollection.updateOne(
                    { _id: assetObjectId },
                    {
                        $inc: { productQuantity: 1 },
                        $set: {
                            status: "Available",
                            assignedTo: null,
                            assignedEmployeeName: null,
                            assignedDate: null,
                            updatedAt: new Date()
                        }
                    }
                );

                // Remove asset from employee's assets (use proper ObjectId comparison)
                const employeeUpdateResult = await usersCollection.updateOne(
                    { email: employeeEmail },
                    {
                        $pull: {
                            assets: {
                                assetId: assetObjectId
                            }
                        },
                        $set: { updatedAt: new Date() }
                    }
                );

                // Update the asset request status to returned
                const requestUpdateResult = await requestCollection.updateOne(
                    { assetId: assetObjectId, employeeEmail: employeeEmail, status: "approved" },
                    {
                        $set: {
                            status: "returned",
                            returnDate: new Date(),
                            updatedAt: new Date()
                        }
                    }
                );

                res.send({
                    success: true,
                    message: "Asset returned successfully and is now available for other employees"
                });

            } catch (err) {
                console.error("âŒ Return asset error:", err);
                res.status(500).send({ message: "Server error", error: err.message });
            }
        });

        app.patch('/assets/:id', verifyToken, verifyHR, async (req, res) => {
            const id = req.params.id;
            if (!isObjectId(id)) return res.status(400).send({ message: 'Invalid asset ID' });
            const query = { _id: new ObjectId(id), hrEmail: req.decoded.email };
            const asset = await assetsCollection.findOne(query);

            if (!asset) {
                return res.status(404).send({ message: "Asset not found" });
            }

            const { asset: safeFields, error } = validateAssetInput(req.body, { partial: true });
            if (error) return res.status(400).send({ message: error });
            const updateDoc = {
                $set: {
                    ...safeFields,
                    updatedAt: new Date()
                }
            };

            const result = await assetsCollection.updateOne(query, updateDoc);
            res.send(result);
        });

        app.patch('/assets/:id/employee', verifyToken, verifyHR, async (req, res) => {
            const id = req.params.id;
            if (!isObjectId(id)) return res.status(400).send({ message: 'Invalid asset ID' });
            const query = { _id: new ObjectId(id), hrEmail: req.decoded.email };
            const { productName, productImage, productType, productQuantity } = req.body || {};
            const asset = await assetsCollection.findOne(query);

            if (!asset) {
                return res.status(404).send({ message: "Asset not found" });
            }

            const quantity = productQuantity === undefined ? asset.productQuantity : Number(productQuantity);
            if (!Number.isInteger(quantity) || quantity < 0) return res.status(400).send({ message: 'Quantity must be a non-negative whole number' });
            if ([productName, productImage].some((value) => value !== undefined && typeof value !== 'string')) return res.status(400).send({ message: 'Product fields must be text' });
            const normalizedType = productType === undefined ? asset.productType : normalizeProductType(productType);
            if (!normalizedType) return res.status(400).send({ message: 'Product type must be Returnable or Non-returnable' });

            const updateDoc = {
                $set: {
                    productName: productName || asset.productName,
                    productImage: productImage || asset.productImage,
                    productType: normalizedType,
                    productQuantity: quantity,
                }
            };
            const result = await assetsCollection.updateOne(query, updateDoc);
            res.send(result);
        });

        app.delete('/assets/:id', verifyToken, verifyHR, async (req, res) => {
            try {
                const id = req.params.id;
                const email = req.decoded.email;
                if (!isObjectId(id)) return res.status(400).send({ message: 'Invalid asset ID' });
                const assetObjectId = new ObjectId(id);

                // First, find the asset to get its details
                const asset = await assetsCollection.findOne({
                    _id: assetObjectId,
                    hrEmail: email,
                });

                if (!asset) {
                    return res.status(404).send({ message: "Asset not found or access denied" });
                }

                // 1. Remove asset from all employee profiles
                const employeeUpdateResult = await usersCollection.updateMany(
                    { "assets.assetId": assetObjectId, "assets.hrEmail": email },
                    {
                        $pull: { assets: { assetId: assetObjectId } },
                        $set: { updatedAt: new Date() }
                    }
                );

                // 2. Delete all asset requests related to this asset
                const requestDeleteResult = await requestCollection.deleteMany({
                    assetId: assetObjectId,
                    hrEmail: email,
                });

                // 3. Finally, delete the asset itself
                const assetDeleteResult = await assetsCollection.deleteOne({
                    _id: assetObjectId,
                    hrEmail: email,
                });

                if (assetDeleteResult.deletedCount === 0) {
                    return res.status(404).send({ message: "Asset not found" });
                }

                res.send({
                    success: true,
                    message: "Asset and all references deleted successfully",
                    details: {
                        assetDeleted: assetDeleteResult.deletedCount,
                        employeesUpdated: employeeUpdateResult.modifiedCount,
                        requestsDeleted: requestDeleteResult.deletedCount
                    }
                });

            } catch (error) {
                res.status(500).send({ message: "Server error", error: error.message });
            }
        })

        // request apis
}

module.exports = { registerAssetRoutes };