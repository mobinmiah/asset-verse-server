const { resolveActiveAccount } = require('../services/authService');

function createAuthMiddleware({ jwt, firebaseAdmin, accessTokenSecret, adminCollection, usersCollection }) {
  const getBearerToken = (authorization) => {
    const match = typeof authorization === 'string'
      ? authorization.match(/^Bearer\s+(\S+)$/i)
      : null;
    return match?.[1] || null;
  };

  const verifyToken = async (req, res, next) => {
    const token = getBearerToken(req.headers.authorization);
    if (!token) return res.status(401).send({ message: 'Bearer token required' });

    try {
      const decoded = jwt.verify(token, accessTokenSecret);
      if (!decoded.email) return res.status(401).send({ message: 'Invalid access token' });
      const activeAccount = await resolveActiveAccount({
        email: decoded.email,
        adminCollection,
        usersCollection,
      });
      if (!activeAccount) return res.status(403).send({ message: 'Account is missing or inactive' });
      req.decoded = decoded;
      req.accountRole = activeAccount.role;
      return next();
    } catch {
      return res.status(401).send({ message: 'Invalid or expired access token' });
    }
  };

  const verifyFirebaseIdentity = async (req, res, next) => {
    const idToken = getBearerToken(req.headers.authorization);
    if (!idToken) return res.status(401).send({ message: 'Firebase sign-in required' });
    try {
      req.firebaseUser = await firebaseAdmin.auth().verifyIdToken(idToken);
      return next();
    } catch {
      return res.status(401).send({ message: 'Invalid Firebase identity token' });
    }
  };

  const requireVerifiedFirebaseEmail = (req, res, next) => {
    const provider = req.firebaseUser?.firebase?.sign_in_provider;
    if (!req.firebaseUser?.email_verified && provider !== 'google.com') {
      return res.status(403).send({ message: 'Verified email required' });
    }
    return next();
  };

  const requireAnyRole = (...roles) => (req, res, next) => {
    if (!roles.includes(req.accountRole)) return res.status(403).send({ message: 'Forbidden access' });
    return next();
  };

  return {
    verifyToken,
    verifyFirebaseIdentity,
    requireVerifiedFirebaseEmail,
    verifyHR: requireAnyRole('hr'),
    verifyEmployee: requireAnyRole('employee'),
    verifyAdmin: requireAnyRole('admin'),
    verifyReviewSubmitter: requireAnyRole('hr', 'employee'),
    verifyDashboardViewer: requireAnyRole('admin', 'hr', 'employee'),
  };
}

module.exports = { createAuthMiddleware };
