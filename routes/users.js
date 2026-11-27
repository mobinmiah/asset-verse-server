// Register the users API endpoints using shared application dependencies.
const { rateLimit } = require('express-rate-limit');
const { pickTrimmedStrings } = require('../services/inputValidation');
const { getAdminOrganizations } = require('../services/adminQueries');

function registerUserRoutes(context) {
    const { app, ObjectId, isObjectId, admin, packagesCollection, usersCollection, assetsCollection, requestCollection, verifyToken, verifyFirebaseIdentity, verifyHR, verifyEmployee, verifyAdmin } = context;
    const registrationLimiter = rateLimit({
        windowMs: 15 * 60 * 1000,
        limit: 5,
        standardHeaders: true,
        legacyHeaders: false,
        message: { message: 'Too many registration attempts. Try again later.' },
    });

    const registerAccount = (role) => async (req, res) => {
            const body = req.body;
            const verifiedEmail = req.firebaseUser.email;
            if (!body || typeof body !== 'object' || Array.isArray(body)) return res.status(400).send({ message: 'A profile object is required' });
            if (!verifiedEmail || verifiedEmail.toLowerCase() !== String(body.email || '').toLowerCase()) {
                return res.status(403).send({ message: "User email does not match Firebase identity" });
            }
            const fields = role === 'hr'
                ? ['name', 'companyName', 'companyLogo', 'dateOfBirth']
                : ['name', 'photo', 'dateOfBirth'];
            const newUser = pickTrimmedStrings(body, fields);
            if (!newUser.name || (role === 'hr' && !newUser.companyName)) {
                return res.status(400).send({ message: 'Name and required account profile details are required' });
            }
            newUser.email = verifiedEmail;
            newUser.role = role;
            const provider = req.firebaseUser.firebase?.sign_in_provider;
            const emailVerified = req.firebaseUser.email_verified || provider === 'google.com';
            newUser.status = emailVerified ? 'active' : 'pending';
            newUser.createdAt = new Date();
            if (newUser.role === 'hr') {
                const defaultPlan = await packagesCollection.findOne({ name: 'Starter' });
                newUser.packageLimit = Number(defaultPlan?.employeeLimit) || 5;
                newUser.currentEmployees = 0;
                newUser.subscription = defaultPlan?.name || 'Starter';
            }
            const existingUser = await usersCollection.findOne({ email: newUser.email });
            if (existingUser) {
                if (existingUser.role !== role) return res.status(409).send({ message: 'An account already exists with a different role' });
                return res.send({ message: "User already exists. No need to add again." });
            }
            if (await admin.findOne({ email: newUser.email })) return res.status(409).send({ message: 'An account already exists for this email' });
            const result = await usersCollection.insertOne(newUser);
            res.status(201).send({ ...result, needsEmailVerification: !emailVerified });
        };

        app.post("/users/register/hr", registrationLimiter, verifyFirebaseIdentity, registerAccount('hr'));
        app.post("/users/register/employee", registrationLimiter, verifyFirebaseIdentity, registerAccount('employee'));


        // Get admin profile
        app.get("/admin/:email", verifyToken, async (req, res) => {
            const email = req.params.email;
            if (email !== req.decoded.email) {
                return res.status(403).send({ message: 'Forbidden access' });
            }
            const query = { email };
            const result = await admin.findOne(query);
            res.send(result);
        });

        app.get("/users-for-admin", verifyToken, verifyAdmin, async (req, res) => {
            try {
                const [users, assetCounts] = await Promise.all([
                    usersCollection.find().toArray(),
                    assetsCollection.aggregate([
                        { $group: { _id: '$hrEmail', total: { $sum: 1 } } },
                    ]).toArray(),
                ]);
                const countByHrEmail = new Map(assetCounts.map(({ _id, total }) => [_id, total]));
                const enrichedUsers = users.map((user) => user.role === 'hr'
                    ? { ...user, totalAssets: countByHrEmail.get(user.email) || 0 }
                    : user);

                res.send(enrichedUsers);
            } catch (error) {
                console.error('Error fetching users for admin:', error);
                res.status(500).send({ message: 'Server error' });
            }
        });

        // Organizations for admin - Get all organizations (HR users) with asset counts
        app.get("/organizations-for-admin", verifyToken, verifyAdmin, async (req, res) => {
            try {
                const organizations = await getAdminOrganizations({ usersCollection, assetsCollection });
                res.send(organizations);
            } catch (error) {
                res.status(500).send({ message: 'Server error' });
            }
        });

        app.get("/users", verifyToken, async (req, res) => {
            const requester = await usersCollection.findOne({ email: req.decoded.email });
            if (!requester || requester.role !== 'hr') return res.status(403).send({ message: 'Forbidden access' });
            const result = await usersCollection.find({ role: 'employee', 'affiliations.hrEmail': req.decoded.email }).toArray();
            res.send(result);
        });

        app.get('/users/employee', verifyToken, verifyHR, async (req, res) => {
            try {
                const hrEmail = req.decoded.email;

                const employees = await usersCollection.find({
                    role: "employee",
                    "affiliations.hrEmail": hrEmail
                }).toArray();

                const result = employees.map(emp => ({
                    _id: emp._id,
                    name: emp.name,
                    email: emp.email,
                    photoURL: emp.photoURL || emp.photo,
                    createdAt: emp.createdAt,
                    assetCount: emp.assets?.length || 0
                }));

                res.send(result);
            } catch (err) {
                console.error(err);
                res.status(500).send({ message: "Server Error" });
            }
        });

        app.delete('/users/employees/:id', verifyToken, verifyHR, async (req, res) => {
            try {
                const hrEmail = req.decoded.email;
                if (!isObjectId(req.params.id)) return res.status(400).send({ message: 'Invalid employee ID' });
                const employeeId = new ObjectId(req.params.id);
                const employee = await usersCollection.findOne({ _id: employeeId, role: "employee", "affiliations.hrEmail": hrEmail });
                if (!employee) return res.status(404).send({ message: "Employee not found in your team" });
                const assets = employee.assets || [];

                for (const item of assets) {
                    await assetsCollection.updateOne(
                        { _id: item.assetId, hrEmail },
                        { $inc: { productQuantity: 1 } }
                    );
                }

                await usersCollection.updateOne(
                    { _id: employeeId },
                    { $pull: { assets: { hrEmail } } }
                );

                await usersCollection.updateOne(
                    { _id: employeeId },
                    { $pull: { affiliations: { hrEmail } } }
                );

                await usersCollection.updateOne(
                    { email: hrEmail },
                    { $inc: { currentEmployees: -1 } }
                );

                res.send({ success: true });

            } catch (error) {
                console.error("Remove employee error:", error);
                res.status(500).send({ message: "Server error" });
            }
        });

        // The caller can check only their own account's admin status.
        app.get('/admin/check/:email', verifyToken, async (req, res) => {
            try {
                const email = req.params.email;
                if (email !== req.decoded.email) return res.status(403).send({ message: 'Forbidden access' });
                const query = { email };
                const adminUser = await admin.findOne(query);

                if (adminUser) {
                    res.send({
                        isAdmin: true,
                        role: 'admin'
                    });
                } else {
                    res.send({
                        isAdmin: false,
                        role: null
                    });
                }
            } catch (error) {
                console.error('Error checking admin:', error);
                res.status(500).send({ message: 'Server error' });
            }
        });

        app.get('/users/:email/role', verifyToken, async (req, res) => {
            const email = req.params.email
            if (email !== req.decoded.email) return res.status(403).send({ message: 'Forbidden access' });
            const query = { email }

            // First check if user is admin
            const adminUser = await admin.findOne(query);
            if (adminUser) {
                return res.send({ role: 'admin' });
            }

            // Then check regular users
            const user = await usersCollection.findOne(query)
            res.send({ role: user?.role || 'employee' })
        })
        app.get('/users/:email', verifyToken, async (req, res) => {
            const email = req.params.email
            if (email !== req.decoded.email) {
                return res.status(403).send({ message: 'Forbidden access' })
            }
            const result = await usersCollection.findOne({ email })

            // If this is an HR user, sync their currentEmployees count
            if (result && result.role === 'hr') {
                const actualEmployeeCount = await usersCollection.countDocuments({
                    role: "employee",
                    "affiliations.hrEmail": email
                });

                // Update the currentEmployees field if it's different
                if (actualEmployeeCount !== result.currentEmployees) {
                    await usersCollection.updateOne(
                        { email: email },
                        { $set: { currentEmployees: actualEmployeeCount } }
                    );
                    result.currentEmployees = actualEmployeeCount;
                }
            }

            res.send(result)
        })

        app.patch("/users/:email", verifyToken, async (req, res) => {
            try {
                const email = req.params.email;
                const decodedEmail = req.decoded.email;

                if (email !== decodedEmail) {
                    return res.status(403).send({ message: "Forbidden access" });
                }

                const allowedProfileFields = ['name', 'photo', 'image', 'companyName', 'companyLogo', 'dateOfBirth', 'phone', 'address', 'department'];
                if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) return res.status(400).send({ message: 'Profile fields must be an object' });
                const updatedData = pickTrimmedStrings(req.body, allowedProfileFields);

                // Add updated timestamp
                updatedData.updatedAt = new Date();

                // Check if user is admin first
                const adminUser = await admin.findOne({ email });
                if (adminUser) {
                    // Update admin collection
                    const result = await admin.updateOne(
                        { email },
                        { $set: updatedData }
                    );

                    if (result.matchedCount === 0) {
                        return res.status(404).send({ message: "Admin not found" });
                    }

                    return res.send({ success: true, message: "Admin profile updated successfully" });
                }

                // Get current user data to check if it's HR and if company name changed
                const currentUser = await usersCollection.findOne({ email });
                if (!currentUser) {
                    return res.status(404).send({ message: "User not found" });
                }

                // Update regular user
                const result = await usersCollection.updateOne(
                    { email },
                    { $set: updatedData }
                );

                // If this is an HR user, update all related records with any changed HR information
                if (currentUser.role === 'hr') {

                    // Prepare update object for assets and requests
                    const assetUpdates = {};
                    const affiliationUpdates = {};

                    // Check for changes in asset-related fields
                    if (updatedData.companyName && updatedData.companyName !== currentUser.companyName) {
                        assetUpdates.companyName = updatedData.companyName;
                        affiliationUpdates["affiliations.$.companyName"] = updatedData.companyName;
                    }

                    if (updatedData.companyLogo && updatedData.companyLogo !== currentUser.companyLogo) {
                        assetUpdates.companyLogo = updatedData.companyLogo;
                        affiliationUpdates["affiliations.$.companyLogo"] = updatedData.companyLogo;
                    }

                    if (updatedData.name && updatedData.name !== currentUser.name) {
                        assetUpdates.hrName = updatedData.name;
                        affiliationUpdates["affiliations.$.hrName"] = updatedData.name;
                    }

                    if (updatedData.phone && updatedData.phone !== currentUser.phone) {
                        assetUpdates.hrPhone = updatedData.phone;
                        affiliationUpdates["affiliations.$.hrPhone"] = updatedData.phone;
                    }

                    if (updatedData.address && updatedData.address !== currentUser.address) {
                        assetUpdates.companyAddress = updatedData.address;
                        affiliationUpdates["affiliations.$.companyAddress"] = updatedData.address;
                    }

                    if (updatedData.department && updatedData.department !== currentUser.department) {
                        assetUpdates.hrDepartment = updatedData.department;
                        affiliationUpdates["affiliations.$.hrDepartment"] = updatedData.department;
                    }

                    // Only update if there are changes
                    if (Object.keys(assetUpdates).length > 0) {
                        assetUpdates.updatedAt = new Date();

                        // Update all assets belonging to this HR
                        const assetUpdateResult = await assetsCollection.updateMany(
                            { hrEmail: email },
                            { $set: assetUpdates }
                        );

                        // Update all asset requests for this HR
                        const requestUpdateResult = await requestCollection.updateMany(
                            { hrEmail: email },
                            { $set: assetUpdates }
                        );

                        // Update employee affiliations
                        if (Object.keys(affiliationUpdates).length > 0) {
                            affiliationUpdates.updatedAt = new Date();
                            const affiliationUpdateResult = await usersCollection.updateMany(
                                { "affiliations.hrEmail": email },
                                { $set: affiliationUpdates }
                            );
                        }

                    } else {
                    }
                }

                res.send({ success: true, message: "Profile updated successfully" });
            } catch (error) {
                console.error("Profile update error:", error);
                res.status(500).send({ message: "Server error" });
            }
        });

        // my teams apis
        app.get("/companies/my", verifyToken, verifyEmployee, async (req, res) => {
            try {
                const email = req.decoded.email;

                const user = await usersCollection.findOne({ email });

                const companies = (user.affiliations || []).map(company => ({
                    hrEmail: company.hrEmail,
                    companyName: company.companyName
                }));

                res.send(companies);
            } catch (err) {
                console.error(err);
                res.status(500).send({ message: "Server error" });
            }
        });

        app.get("/employees/company/:hrEmail", verifyToken, verifyEmployee, async (req, res) => {
            try {
                const employeeEmail = req.decoded.email;
                const { hrEmail } = req.params;
                const employee = await usersCollection.findOne({
                    email: employeeEmail,
                    "affiliations.hrEmail": hrEmail
                });

                if (!employee) {
                    return res.status(403).send({ message: "Forbidden access" });
                }

                const team = await usersCollection.find({
                    role: "employee",
                    "affiliations.hrEmail": hrEmail
                }).project({
                    name: 1,
                    email: 1,
                    photo: 1,
                    position: 1,
                    dateOfBirth: 1
                }).toArray();

                res.send(team);
            } catch (err) {
                console.error(err);
                res.status(500).send({ message: "Server error" });
            }
        });

}

module.exports = { registerUserRoutes };