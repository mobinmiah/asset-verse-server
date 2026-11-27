// Register the requests API endpoints using shared application dependencies.
function registerRequestRoutes(context) {
    const { app, ObjectId, isObjectId, usersCollection, assetsCollection, requestCollection, verifyToken, verifyHR, verifyEmployee } = context;
        app.post("/asset-requests", verifyToken, verifyEmployee, async (req, res) => {
            const { assetId } = req.body;
            if (!isObjectId(assetId)) return res.status(400).send({ message: 'Invalid asset ID' });
            const employeeEmail = req.decoded.email;
            const asset = await assetsCollection.findOne({
                _id: new ObjectId(assetId),
            });
            if (!asset) {
                return res.status(404).send({ message: "Asset not found" });
            }
            if (asset.productQuantity === 0) {
                return res.status(400).send({
                    message: "Asset is currently unavailable",
                });
            }
            const employee = await usersCollection.findOne({
                email: employeeEmail,
            });
            if (!employee || employee.role !== 'employee') return res.status(403).send({ message: 'Employee account required' });
            const affiliations = employee.affiliations || [];
            if (!affiliations.some((affiliation) => affiliation.hrEmail === asset.hrEmail)) {
                return res.status(403).send({ message: 'You must join this organization before requesting its assets' });
            }
            const request = {
                assetId: asset._id,
                productName: asset.productName,
                productImage: asset.productImage,
                productType: asset.productType,
                employeeEmail,
                employeeName: employee?.name || "Unknown",
                hrEmail: asset.hrEmail,
                companyName: asset.companyName,

                status: "pending",
                requestDate: new Date(),
            };

            const existingRequest = await requestCollection.findOne({
                assetId: asset._id,
                employeeEmail,
                status: "pending",
            });

            if (existingRequest) {
                return res.status(400).send({
                    message: "You already requested this asset",
                });
            }


            await requestCollection.insertOne(request);

            res.send({ success: true });
        });


        app.get("/asset-requests/hr", verifyToken, verifyHR, async (req, res) => {
            const hrEmail = req.decoded.email;

            const requests = await requestCollection
                .find({ hrEmail })
                .sort({ requestDate: -1 })

                .toArray();

            res.send(requests);
        });

        app.patch("/requests/:id/status", verifyToken, verifyHR, async (req, res) => {
            const { status } = req.body;
            if (!['approved', 'rejected'].includes(status)) {
                return res.status(400).send({ message: "Status must be approved or rejected" });
            }
            const id = req.params.id;
            if (!isObjectId(id)) return res.status(400).send({ message: 'Invalid request ID' });
            const requestQuery = { _id: new ObjectId(id), hrEmail: req.decoded.email };
            const request = await requestCollection.findOne(requestQuery);

            if (!request) {
                return res.status(404).send({ message: "Request not found" });
            }

            if (request.status !== "pending") {
                return res.status(400).send({ message: "Already processed" });
            }

            if (status === "rejected") {
                const updatedRejection = {
                    $set: {
                        status: "rejected",
                        actionDate: new Date(),
                    },
                }
                await requestCollection.updateOne(requestQuery, updatedRejection);
                return res.send({ success: true });
            }

            const assetQuery = { _id: request.assetId, hrEmail: req.decoded.email };
            const asset = await assetsCollection.findOne(assetQuery);

            if (asset.productQuantity <= 0) {
                return res.status(400).send({ message: "Asset is Empty" });
            }


            await assetsCollection.updateOne(
                assetQuery,
                {
                    $set: {
                        status: "Assigned",
                        assignedTo: request.employeeEmail,
                        assignedEmployeeName: request.employeeName || "Unknown",
                        assignedDate: new Date(),
                        updatedAt: new Date(),
                    },
                    $inc: {
                        productQuantity: -1,
                        requestCount: 1
                    }
                }
            );

            const employeeEmail = { email: request.employeeEmail }

            const pushAsset = {
                $push: {
                    assets: {
                        assetId: asset._id,
                        assetCode: asset.assetCode,
                        productName: asset.productName,
                        productImage: asset.productImage,
                        productType: asset.productType,
                        category: asset.category,
                        brand: asset.brand,
                        model: asset.model,
                        companyName: asset.companyName,
                        hrEmail: asset.hrEmail,
                        assignedDate: new Date(),
                        status: "Assigned"
                    },
                },
            }

            await usersCollection.updateOne(employeeEmail, pushAsset);

            const hrEmailQuery = {
                email: request.employeeEmail,
                "affiliations.hrEmail": { $ne: request.hrEmail },
            }
            const pushAffiliation = {
                $push: {
                    affiliations: {
                        hrEmail: request.hrEmail,
                        companyName: request.companyName,
                        joinedAt: new Date(),
                    },
                },
            }
            await usersCollection.updateOne(hrEmailQuery, pushAffiliation);

            const hrEmail = req.decoded.email;
            await usersCollection.updateOne(
                { email: hrEmail },
                { $inc: { currentEmployees: 1 } }
            );

            const updateRequestStatus = {
                $set: {
                    status: "approved",
                    actionDate: new Date(),
                },
            };
            await requestCollection.updateOne(requestQuery, updateRequestStatus);

            res.send({ success: true });

        }
        );

        app.get("/asset-requests/employee", verifyToken, verifyEmployee, async (req, res) => {
            try {
                const employeeEmail = req.decoded.email;
                const requests = await requestCollection
                    .find({ employeeEmail, status: "approved" })
                    .sort({ requestDate: -1 })
                    .toArray();
                res.send(requests);
            } catch (err) {
                console.error(err);
                res.status(500).send({ message: "Server error" });
            }
        });

        // Test endpoint
        app.get("/test", (req, res) => {
            res.send({ message: "Server is working!" });
        });

        // Test authenticated endpoint
        app.get("/test-auth", verifyToken, (req, res) => {
            res.send({ message: "Authentication working!", user: req.decoded });
        });

        // Test employee endpoint
        app.get("/test-employee", verifyToken, verifyEmployee, (req, res) => {
            res.send({ message: "Employee authentication working!", user: req.decoded });
        });

        // Test return endpoint (simple test)
        app.patch("/test-return", verifyToken, verifyEmployee, (req, res) => {

            res.send({
                success: true,
                message: "Simple return test working!",
                user: req.decoded.email,
                body: req.body
            });
        });

        // Test direct return endpoint (no auth for testing)
        // The unauthenticated test mutation route was removed; real return requests
        // are handled by PATCH /assets/return with employee authorization.

        // Debug employee assets endpoint
        app.get("/debug-employee-assets", verifyToken, verifyEmployee, async (req, res) => {
            try {
                const employeeEmail = req.decoded.email;
                const employee = await usersCollection.findOne({ email: employeeEmail });

                // Check if these assets exist in the assets collection
                if (employee?.assets) {
                    for (const empAsset of employee.assets) {
                        let assetObjectId;
                        try {
                            assetObjectId = new ObjectId(empAsset.assetId);
                        } catch (error) {
                            continue;
                        }
                        const actualAsset = await assetsCollection.findOne({ _id: assetObjectId });
                    }
                }

                res.send({
                    employee: employee?.name,
                    assets: employee?.assets || [],
                    message: "Check console for detailed logs"
                });
            } catch (error) {
                console.error("Debug error:", error);
                res.status(500).send({ error: error.message });
            }
        });

        // ============= ADMIN APIs =============

        // Admin - Update admin profile
        app.delete("/requests/:id", verifyToken, verifyHR, async (req, res) => {
            try {
                const { id } = req.params;
                const hrEmail = req.decoded.email;
                if (!isObjectId(id)) return res.status(400).send({ message: 'Invalid request ID' });

                // Find the request
                const request = await requestCollection.findOne({ _id: new ObjectId(id), hrEmail });
                if (!request) {
                    return res.status(404).send({ message: "Request not found" });
                }

                // Optional: if already approved, return the asset quantity
                if (request.status === "approved") {
                    await assetsCollection.updateOne(
                        { _id: request.assetId, hrEmail },
                        { $inc: { productQuantity: 1 } }
                    );

                    await assetsCollection.updateOne(
                        { _id: request.assetId, hrEmail },
                        {
                            $set: {
                                status: "Available",
                                assignedTo: null,
                                assignedEmployeeName: null,
                                assignedDate: null,
                                updatedAt: new Date()
                            }
                        }
                    );


                    // Remove asset from employee
                    await usersCollection.updateOne(
                        { email: request.employeeEmail },
                        { $pull: { assets: { assetId: request.assetId } } }
                    );

                    // Decrement HR currentEmployees
                    await usersCollection.updateOne(
                        { email: hrEmail },
                        { $inc: { currentEmployees: -1 } }
                    );
                }

                // Delete the request
                await requestCollection.deleteOne({ _id: new ObjectId(id), hrEmail });

                res.send({ success: true, message: "Request deleted successfully" });
            } catch (err) {
                console.error(err);
                res.status(500).send({ message: "Server error" });
            }
        });

        // ============= ADMIN APIs =============

        // Admin - Update admin profile
}

module.exports = { registerRequestRoutes };