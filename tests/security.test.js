const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const test = require('node:test');
const { registerAdminRoutes } = require('../routes/admin');
const { registerAssetRoutes } = require('../routes/assets');
const { registerAuthRoutes } = require('../routes/auth');
const { registerCheckoutRoutes } = require('../routes/checkout');
const { registerRequestRoutes } = require('../routes/requests');
const { registerReviewRoutes } = require('../routes/reviews');
const { registerUserRoutes } = require('../routes/users');
const { createAuthMiddleware } = require('../middleware/auth');
const { resolveActiveAccount } = require('../services/authService');
const { normalizeProductType, PRODUCT_TYPES, validateAssetInput } = require('../services/inputValidation');

function createRouteHarness(overrides = {}) {
    const routes = new Map();
    const app = {};
    for (const method of ['get', 'post', 'patch', 'delete']) {
        app[method] = (path, ...handlers) => routes.set(`${method.toUpperCase()} ${path}`, handlers);
    }
    const noOp = (req, res, next) => next();
    const context = {
        app,
        ObjectId: class ObjectId { constructor(value) { this.value = value; } },
        isObjectId: (value) => typeof value === 'string' && /^[a-f0-9]{24}$/i.test(value),
        queryString: (value, fallback = '') => value === undefined ? fallback : typeof value === 'string' ? value : null,
        escapeRegex: (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'),
        queryInt: () => 1,
        admin: { findOne: async () => null },
        packagesCollection: { findOne: async () => null },
        usersCollection: { findOne: async () => null, insertOne: async () => ({ insertedId: 'new-user' }) },
        assetsCollection: { findOne: async () => null },
        requestCollection: {},
        verifyToken: noOp,
        verifyFirebaseIdentity: noOp,
        verifyHR: noOp,
        verifyEmployee: noOp,
        verifyAdmin: noOp,
        verifyReviewSubmitter: noOp,
        verifyDashboardViewer: noOp,
        ...overrides,
    };
    return { routes, context };
}

function responseHarness() {
    return {
        statusCode: 200,
        body: undefined,
        status(code) {
            this.statusCode = code;
            return this;
        },
        send(body) {
            this.body = body;
            return this;
        },
    };
}

test('employee asset detail reads are constrained to affiliated organizations', async () => {
    const id = 'a'.repeat(24);
    let assetQuery;
    let findOptions;
    const { routes, context } = createRouteHarness({
        usersCollection: {
            findOne: async () => ({ affiliations: [{ hrEmail: 'team@example.com' }] }),
        },
        assetsCollection: {
            findOne: async (query, options) => {
                assetQuery = query;
                findOptions = options;
                return { _id: id, productName: 'Laptop' };
            },
        },
    });
    registerAssetRoutes(context);

    const res = responseHarness();
    await routes.get('GET /assets/:id').at(-1)(
        { accountRole: 'employee', decoded: { email: 'employee@example.com' }, params: { id } },
        res
    );

    assert.equal(assetQuery._id.value, id);
    assert.deepEqual(assetQuery.hrEmail, { $in: ['team@example.com'] });
    assert.equal(findOptions.projection.assignedTo, undefined);
    assert.equal(findOptions.projection.serialNumber, undefined);
    assert.equal(res.statusCode, 200);
});

test('employee asset detail returns 404 when the asset is outside affiliated organizations', async () => {
    const id = 'b'.repeat(24);
    let assetQuery;
    const { routes, context } = createRouteHarness({
        usersCollection: {
            findOne: async () => ({ affiliations: [{ hrEmail: 'team@example.com' }] }),
        },
        assetsCollection: {
            findOne: async (query) => {
                assetQuery = query;
                return null;
            },
        },
    });
    registerAssetRoutes(context);

    const res = responseHarness();
    await routes.get('GET /assets/:id').at(-1)(
        { accountRole: 'employee', decoded: { email: 'employee@example.com' }, params: { id } },
        res
    );

    assert.deepEqual(assetQuery.hrEmail, { $in: ['team@example.com'] });
    assert.equal(res.statusCode, 404);
});

test('HR asset detail queries are scoped to the authenticated HR', async () => {
    const id = 'd'.repeat(24);
    let assetQuery;
    const { routes, context } = createRouteHarness({
        assetsCollection: {
            findOne: async (query) => {
                assetQuery = query;
                return null;
            },
        },
    });
    registerAssetRoutes(context);

    const res = responseHarness();
    await routes.get('GET /assets/:id').at(-1)(
        { accountRole: 'hr', decoded: { email: 'hr@example.com' }, params: { id } },
        res
    );

    assert.equal(assetQuery._id.value, id);
    assert.equal(assetQuery.hrEmail, 'hr@example.com');
    assert.equal(res.statusCode, 404);
});

test('asset creation uses the HR profile organization and ignores client organization fields', async () => {
    let insertedAsset;
    const { routes, context } = createRouteHarness({
        usersCollection: {
            findOne: async () => ({
                email: 'hr@example.com',
                role: 'hr',
                status: 'active',
                companyName: 'Trusted Company',
                companyLogo: 'https://example.com/trusted.png',
            }),
        },
        assetsCollection: {
            insertOne: async (asset) => {
                insertedAsset = asset;
                return { insertedId: 'asset-id' };
            },
        },
    });
    registerAssetRoutes(context);

    const res = responseHarness();
    await routes.get('POST /assets').at(-1)(
        {
            decoded: { email: 'hr@example.com' },
            body: {
                productName: 'Laptop',
                productType: 'Returnable',
                productQuantity: 2,
                companyName: 'Untrusted Company',
                companyLogo: 'https://example.com/untrusted.png',
            },
        },
        res
    );

    assert.equal(insertedAsset.companyName, 'Trusted Company');
    assert.equal(insertedAsset.companyLogo, 'https://example.com/trusted.png');
    assert.equal(insertedAsset.hrEmail, 'hr@example.com');
});

test('every admin route requires both token and admin middleware', () => {
    const verifyToken = () => {};
    const verifyAdmin = (req, res, next) => req.accountRole === 'admin'
        ? next()
        : res.status(403).send({ message: 'Forbidden access' });
    const { routes, context } = createRouteHarness({ verifyToken, verifyAdmin });
    registerAdminRoutes(context);

    for (const [route, handlers] of routes) {
        assert.ok(route.startsWith('GET /admin/') || route.startsWith('PATCH /admin/') || route.startsWith('DELETE /admin/'));
        assert.equal(handlers[0], verifyToken, `${route} must verify the access token`);
        assert.equal(handlers[1], verifyAdmin, `${route} must verify the admin role`);
        const res = responseHarness();
        verifyAdmin({ accountRole: 'hr' }, res, () => assert.fail(`${route} must reject non-admin callers`));
        assert.equal(res.statusCode, 403, `${route} must reject non-admin callers`);
    }
});

test('all mutating routes declare their authentication and role boundaries', () => {
    const verifyToken = () => {};
    const verifyFirebaseIdentity = () => {};
    const verifyHR = () => {};
    const verifyEmployee = () => {};
    const verifyAdmin = () => {};
    const verifyReviewSubmitter = () => {};
    const verifyDashboardViewer = () => {};
    const { routes, context } = createRouteHarness({
        verifyToken,
        verifyFirebaseIdentity,
        verifyHR,
        verifyEmployee,
        verifyAdmin,
        verifyReviewSubmitter,
        verifyDashboardViewer,
        config: {},
        stripe: {},
        applyPaidCheckout: async () => {},
        db: {},
        issueAccessToken: () => 'token',
        jwt: {},
    });
    registerAuthRoutes(context);
    registerCheckoutRoutes(context);
    registerUserRoutes(context);
    registerAssetRoutes(context);
    registerRequestRoutes(context);
    registerAdminRoutes(context);
    registerReviewRoutes(context);

    const requiredGuards = {
        'POST /jwt': [verifyFirebaseIdentity],
        'POST /users/register/hr': [verifyFirebaseIdentity],
        'POST /users/register/employee': [verifyFirebaseIdentity],
        'POST /checkout-session': [verifyToken, verifyHR],
        'PATCH /payment-success': [verifyToken, verifyHR],
        'POST /assets': [verifyToken, verifyHR],
        'PATCH /assets/:id': [verifyToken, verifyHR],
        'PATCH /assets/:id/employee': [verifyToken, verifyHR],
        'DELETE /assets/:id': [verifyToken, verifyHR],
        'PATCH /assets/return': [verifyToken, verifyEmployee],
        'POST /asset-requests': [verifyToken, verifyEmployee],
        'PATCH /requests/:id/status': [verifyToken, verifyHR],
        'DELETE /requests/:id': [verifyToken, verifyHR],
        'DELETE /users/employees/:id': [verifyToken, verifyHR],
        'PATCH /test-return': [verifyToken, verifyEmployee],
        'POST /reviews': [verifyToken, verifyReviewSubmitter],
    };

    for (const [route, guards] of Object.entries(requiredGuards)) {
        const handlers = routes.get(route);
        assert.ok(handlers, `${route} must be registered`);
        for (const guard of guards) {
            assert.ok(handlers.includes(guard), `${route} must include its required guard`);
        }
    }

    assert.ok(routes.get('POST /jwt').indexOf(verifyFirebaseIdentity) > 0, 'JWT token issuance must be rate limited before Firebase verification');
    assert.ok(routes.get('POST /users/register/hr').indexOf(verifyFirebaseIdentity) > 0, 'HR registration must be rate limited before Firebase verification');
    assert.ok(routes.get('POST /users/register/employee').indexOf(verifyFirebaseIdentity) > 0, 'Employee registration must be rate limited before Firebase verification');

    for (const [route, handlers] of routes) {
        if (route.startsWith('PATCH /users/')) {
            assert.equal(handlers[0], verifyToken, `${route} must require authentication`);
        }
        if (route.startsWith('PATCH /admin/') || route.startsWith('DELETE /admin/')) {
            assert.equal(handlers[0], verifyToken, `${route} must require authentication`);
            assert.equal(handlers[1], verifyAdmin, `${route} must require admin authorization`);
        }
    }
});

test('admin user status and deletion routes reject self-targets and admin accounts', async () => {
    for (const user of [
        { _id: 'admin-id', email: 'other-admin@example.com', role: 'admin' },
        { _id: 'self-id', email: 'admin@example.com', role: 'hr' },
    ]) {
        const id = 'c'.repeat(24);
        const deletedId = { value: null };
        const { routes, context } = createRouteHarness({
            usersCollection: {
                findOne: async () => user,
                updateOne: async () => ({ matchedCount: 1 }),
                deleteOne: async (query) => {
                    deletedId.value = query._id.value;
                    return { deletedCount: 1 };
                },
            },
        });
        registerAdminRoutes(context);

        const statusResponse = responseHarness();
        await routes.get('PATCH /admin/users/:id/status').at(-1)(
            { params: { id }, decoded: { email: 'admin@example.com' }, body: { status: 'inactive' } },
            statusResponse
        );
        assert.equal(statusResponse.statusCode, 403);

        const deleteResponse = responseHarness();
        await routes.get('DELETE /admin/users/:id').at(-1)(
            { params: { id }, decoded: { email: 'admin@example.com' } },
            deleteResponse
        );
        assert.equal(deleteResponse.statusCode, 403);
        assert.equal(deletedId.value, null);
    }
});

test('registration role comes from the route and unverified signups remain pending', async () => {
    let insertedUser;
    const { routes, context } = createRouteHarness({
        usersCollection: {
            findOne: async () => null,
            insertOne: async (user) => {
                insertedUser = user;
                return { insertedId: 'new-user' };
            },
        },
    });
    registerUserRoutes(context);

    const res = responseHarness();
    await routes.get('POST /users/register/hr').at(-1)(
        {
            body: { email: 'hr@example.com', name: 'HR', companyName: 'Example Co', role: 'admin' },
            firebaseUser: {
                email: 'hr@example.com',
                email_verified: false,
                firebase: { sign_in_provider: 'password' },
            },
        },
        res
    );

    assert.equal(res.statusCode, 201);
    assert.equal(insertedUser.role, 'hr');
    assert.equal(insertedUser.status, 'pending');
    assert.equal(insertedUser.email, 'hr@example.com');
});

test('verified Firebase sign-in activates a pending account before issuing a JWT', async () => {
    let activation;
    const { routes, context } = createRouteHarness({
        config: { accessTokenSecret: crypto.randomBytes(32).toString('hex') },
        issueAccessToken: () => 'assetverse-token',
        usersCollection: {
            updateOne: async (filter, update) => { activation = { filter, update }; },
            findOne: async () => ({ email: 'employee@example.com', status: 'active' }),
        },
        admin: { findOne: async () => null },
    });
    registerAuthRoutes(context);

    const res = responseHarness();
    await routes.get('POST /jwt').at(-1)(
        { firebaseUser: { email: 'employee@example.com', email_verified: true } },
        res
    );

    assert.deepEqual(activation.filter, { email: 'employee@example.com', status: 'pending' });
    assert.equal(activation.update.$set.status, 'active');
    assert.equal(res.body.token, 'assetverse-token');
});

test('active account resolution prefers the active administrator record', async () => {
    const result = await resolveActiveAccount({
        email: 'admin@example.com',
        adminCollection: { findOne: async () => ({ email: 'admin@example.com', role: 'admin' }) },
        usersCollection: { findOne: async () => ({ email: 'admin@example.com', role: 'employee' }) },
    });
    assert.deepEqual(result, {
        account: { email: 'admin@example.com', role: 'admin' },
        role: 'admin',
    });
});

test('Firebase bearer tokens use case-insensitive strict header parsing', async () => {
    let verifiedToken;
    const auth = createAuthMiddleware({
        jwt: {},
        firebaseAdmin: {
            auth: () => ({
                verifyIdToken: async (token) => {
                    verifiedToken = token;
                    return { uid: 'firebase-user' };
                },
            }),
        },
        accessTokenSecret: 'unused',
        adminCollection: {},
        usersCollection: {},
    });
    const res = responseHarness();
    let nextCalled = false;
    await auth.verifyFirebaseIdentity(
        { headers: { authorization: 'bEaReR firebase-token' } },
        res,
        () => { nextCalled = true; }
    );
    assert.equal(verifiedToken, 'firebase-token');
    assert.equal(nextCalled, true);

    const malformedResponse = responseHarness();
    await auth.verifyFirebaseIdentity(
        { headers: { authorization: 'Bearer token extra' } },
        malformedResponse,
        () => assert.fail('Malformed bearer headers must be rejected')
    );
    assert.equal(malformedResponse.statusCode, 401);
});

test('asset types are canonicalized and invalid values are rejected', () => {
    assert.equal(normalizeProductType('Non-Returnable'), PRODUCT_TYPES.NON_RETURNABLE);
    assert.equal(normalizeProductType('RETURNABLE'), PRODUCT_TYPES.RETURNABLE);
    assert.equal(normalizeProductType('unrecognized'), null);
    const valid = validateAssetInput({
        productName: ' Laptop ',
        productType: 'Non-Returnable',
        productQuantity: '2',
        status: 'Assigned',
    });
    assert.equal(valid.asset.productName, 'Laptop');
    assert.equal(valid.asset.productType, PRODUCT_TYPES.NON_RETURNABLE);
    assert.equal(valid.asset.productQuantity, 2);
    assert.equal(valid.asset.status, undefined);
    assert.ok(validateAssetInput({ productName: 'Laptop', productType: 'wrong', productQuantity: 1 }).error);
    assert.ok(validateAssetInput({ productName: 'Laptop', productType: 'Returnable', productQuantity: '' }).error);
    assert.ok(validateAssetInput({ productQuantity: null }, { partial: true }).error);
});
