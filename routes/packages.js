function registerPackageRoutes(context) {
    const { app, packagesCollection, verifyToken, verifyHR } = context;
    const packageProjection = { name: 1, price: 1, employeeLimit: 1, features: 1 };

    app.get('/packages', async (req, res) => {
        const result = await packagesCollection
            .find({})
            .project(packageProjection)
            .sort({ price: 1 })
            .toArray();
        res.send(result);
    });

    app.get('/packages/hr', verifyToken, verifyHR, async (req, res) => {
        const result = await packagesCollection
            .find({})
            .project(packageProjection)
            .sort({ price: 1 })
            .toArray();
        res.send(result);
    });
}

module.exports = { registerPackageRoutes };
