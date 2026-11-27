const { ADMIN_ROLE_FILTERS, MANAGEABLE_USER_ROLES, USER_STATUS_FILTERS } = require('../services/inputValidation');
const { getAdminOrganizations } = require('../services/adminQueries');

function registerAdminUsersRoutes(context) {
  const { app, ObjectId, isObjectId, queryString, escapeRegex, queryInt, usersCollection, assetsCollection, requestCollection, verifyToken, verifyAdmin } = context;
    app.get("/admin/users", verifyToken, verifyAdmin, async (req, res) => {
        try {
            const page = queryInt(req.query.page, 1, 1, 100000);
            const limit = queryInt(req.query.limit, 10, 1, 100);
            const role = queryString(req.query.role);
            const rawSearch = queryString(req.query.search);
            if (page === null || limit === null || role === null || rawSearch === null || (role && !ADMIN_ROLE_FILTERS.includes(role))) return res.status(400).send({ message: 'Invalid user filter or pagination values' });
            const search = escapeRegex(rawSearch);

            const skip = (page - 1) * limit;

            let query = {};
            if (role && role !== "all") {
                query.role = role;
            }
            if (search) {
                query.$or = [
                    { name: { $regex: search, $options: "i" } },
                    { email: { $regex: search, $options: "i" } },
                    { companyName: { $regex: search, $options: "i" } }
                ];
            }

            const users = await usersCollection
                .find(query)
                .sort({ createdAt: -1 })
                .skip(skip)
                .limit(limit)
                .toArray();

            const total = await usersCollection.countDocuments(query);

            // Calculate real-time stats (based on all users, not filtered)
            const [totalUsers, hrCount, employeeCount] = await Promise.all([
                usersCollection.countDocuments({}),
                usersCollection.countDocuments({ role: 'hr' }),
                usersCollection.countDocuments({ role: 'employee' })
            ]);

            const stats = {
                totalUsers,
                hrCount,
                employeeCount
            };

            res.send({
                users,
                total,
                page,
                totalPages: Math.ceil(total / limit),
                stats
            });
        } catch (error) {
            console.error(error);
            res.status(500).send({ message: "Server error" });
        }
    });

    app.get("/admin/organizations", verifyToken, verifyAdmin, async (req, res) => {
        try {
            const organizations = await getAdminOrganizations({ usersCollection, assetsCollection });
            res.send(organizations);
        } catch (error) {
            console.error(error);
            res.status(500).send({ message: "Server error" });
        }
    });

    app.patch("/admin/users/:id/status", verifyToken, verifyAdmin, async (req, res) => {
        try {
            const { id } = req.params;
            if (!isObjectId(id)) return res.status(400).send({ message: 'Invalid user ID' });
            const { status } = req.body || {};
            if (!USER_STATUS_FILTERS.includes(status)) {
                return res.status(400).send({ message: "Status must be active or inactive" });
            }

            const user = await usersCollection.findOne({ _id: new ObjectId(id) });
            if (!user) return res.status(404).send({ message: "User not found" });
            if (user.role === 'admin' || user.email === req.decoded.email) {
                return res.status(403).send({ message: 'You cannot change your own status or an administrator status' });
            }

            const result = await usersCollection.updateOne(
                { _id: new ObjectId(id), email: user.email, role: user.role },
                { $set: { status, updatedAt: new Date() } }
            );

            if (result.matchedCount === 0) {
                return res.status(404).send({ message: "User not found" });
            }

            res.send({ success: true, message: `User ${status === 'active' ? 'activated' : 'deactivated'} successfully` });
        } catch (error) {
            console.error(error);
            res.status(500).send({ message: "Server error" });
        }
    });

    app.delete("/admin/users/:id", verifyToken, verifyAdmin, async (req, res) => {
        try {
            const { id } = req.params;
            if (!isObjectId(id)) return res.status(400).send({ message: 'Invalid user ID' });
            const user = await usersCollection.findOne({ _id: new ObjectId(id) });

            if (!user) {
                return res.status(404).send({ message: "User not found" });
            }
            if (user.role === 'admin' || user.email === req.decoded.email) {
                return res.status(403).send({ message: 'You cannot delete your own account or an administrator account' });
            }
            if (!MANAGEABLE_USER_ROLES.includes(user.role)) {
                return res.status(400).send({ message: 'Unsupported user role' });
            }

            // If deleting HR, clean up their assets and employee affiliations
            if (user.role === "hr") {
                // Delete all assets belonging to this HR
                await assetsCollection.deleteMany({ hrEmail: user.email });

                // Remove affiliations from employees
                await usersCollection.updateMany(
                    { "affiliations.hrEmail": user.email },
                    { $pull: { affiliations: { hrEmail: user.email } } }
                );

                // Delete all requests related to this HR
                await requestCollection.deleteMany({ hrEmail: user.email });
            }

            // If deleting employee, clean up their asset assignments
            if (user.role === "employee" && user.assets && user.assets.length > 0) {
                // Return assets to available status
                for (const asset of user.assets) {
                    await assetsCollection.updateOne(
                        { _id: asset.assetId },
                        {
                            $set: {
                                status: "Available",
                                assignedTo: null,
                                assignedEmployeeName: null,
                                assignedDate: null
                            },
                            $inc: { productQuantity: 1 }
                        }
                    );
                }

                // Update HR employee count
                if (user.affiliations && user.affiliations.length > 0) {
                    for (const affiliation of user.affiliations) {
                        await usersCollection.updateOne(
                            { email: affiliation.hrEmail },
                            { $inc: { currentEmployees: -1 } }
                        );
                    }
                }
            }

            // Delete the user
            await usersCollection.deleteOne({ _id: new ObjectId(id), email: user.email, role: user.role });

            res.send({ success: true, message: "User deleted successfully" });
        } catch (error) {
            console.error(error);
            res.status(500).send({ message: "Server error" });
        }
    });
}

module.exports = { registerAdminUsersRoutes };
