const { pickTrimmedStrings } = require('../services/inputValidation');
const { registerAdminAnalyticsRoutes } = require('./adminAnalytics');
const { registerAdminAssetsRoutes } = require('./adminAssets');
const { registerAdminRequestsRoutes } = require('./adminRequests');
const { registerAdminUsersRoutes } = require('./adminUsers');

function registerAdminRoutes(context) {
  const { app, admin, verifyToken, verifyAdmin } = context;
    app.patch("/admin/:email", verifyToken, verifyAdmin, async (req, res) => {
        try {
            const email = req.params.email;
            const decodedEmail = req.decoded.email;
  
            if (email !== decodedEmail) {
                return res.status(403).send({ message: "Forbidden access" });
            }
  
            const allowedAdminProfileFields = ['name', 'photo', 'image', 'phone', 'address', 'dateOfBirth'];
            if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) return res.status(400).send({ message: 'Profile fields must be an object' });
            const updatedData = pickTrimmedStrings(req.body, allowedAdminProfileFields);
  
            // Add updated timestamp
            updatedData.updatedAt = new Date();
  
            const result = await admin.updateOne(
                { email },
                { $set: updatedData }
            );
  
            if (result.matchedCount === 0) {
                return res.status(404).send({ message: "Admin not found" });
            }
  
            res.send({ success: true, message: "Admin profile updated successfully" });
        } catch (error) {
            console.error("Admin update error:", error);
            res.status(500).send({ message: "Server error" });
        }
    });

  registerAdminAnalyticsRoutes(context);
  registerAdminUsersRoutes(context);
  registerAdminAssetsRoutes(context);
  registerAdminRequestsRoutes(context);
}

module.exports = { registerAdminRoutes };
