const crypto = require('node:crypto');
const { PRODUCT_TYPES, productTypeQuery } = require('./inputValidation');

async function getAssetScope(req, usersCollection) {
  if (req.accountRole === 'admin') return {};
  if (req.accountRole === 'hr') return { hrEmail: req.decoded.email };
  if (req.accountRole !== 'employee') return null;

  const employee = await usersCollection.findOne(
    { email: req.decoded.email, role: 'employee' },
    { projection: { 'affiliations.hrEmail': 1 } },
  );
  const hrEmails = (employee?.affiliations || []).map(({ hrEmail }) => hrEmail).filter(Boolean);
  return { hrEmail: { $in: hrEmails } };
}

function createAssetIdentifiers(asset) {
  const serialNumber = typeof asset.serialNumber === 'string' && asset.serialNumber.trim()
    ? asset.serialNumber.trim()
    : `SN-${crypto.randomBytes(6).toString('hex').toUpperCase()}`;

  return {
    serialNumber,
    assetCode: `AST-${crypto.randomBytes(6).toString('hex').toUpperCase()}`,
  };
}

async function getAssetTypeDistribution(assetsCollection, hrEmail) {
  const counts = await assetsCollection.aggregate([
    { $match: { hrEmail } },
    { $group: { _id: { $toLower: { $ifNull: ['$productType', ''] } }, value: { $sum: 1 } } },
  ]).toArray();
  const countByType = new Map(counts.map(({ _id, value }) => [_id, value]));

  return [
    { name: PRODUCT_TYPES.RETURNABLE, value: countByType.get(PRODUCT_TYPES.RETURNABLE.toLowerCase()) || 0 },
    { name: PRODUCT_TYPES.NON_RETURNABLE, value: countByType.get(PRODUCT_TYPES.NON_RETURNABLE.toLowerCase()) || 0 },
  ];
}

async function getMonthlyTrends({ requestCollection, assetsCollection, hrEmail, now = new Date() }) {
  const sixMonthsAgo = new Date(now);
  sixMonthsAgo.setMonth(sixMonthsAgo.getMonth() - 6);
  const [requestTrends, assetTrends] = await Promise.all([
    requestCollection.aggregate([
      {
        $match: {
          hrEmail,
          createdAt: { $gte: sixMonthsAgo },
        },
      },
      {
        $group: {
          _id: {
            year: { $year: '$createdAt' },
            month: { $month: '$createdAt' },
          },
          totalRequests: { $sum: 1 },
          approvedRequests: {
            $sum: { $cond: [{ $eq: ['$status', 'approved'] }, 1, 0] },
          },
        },
      },
      { $sort: { '_id.year': 1, '_id.month': 1 } },
    ]).toArray(),
    assetsCollection.aggregate([
      {
        $match: {
          hrEmail,
          createdAt: { $gte: sixMonthsAgo },
        },
      },
      {
        $group: {
          _id: {
            year: { $year: '$createdAt' },
            month: { $month: '$createdAt' },
          },
          assetsAdded: { $sum: 1 },
        },
      },
      { $sort: { '_id.year': 1, '_id.month': 1 } },
    ]).toArray(),
  ]);

  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return Array.from({ length: 6 }, (_, index) => {
    const date = new Date(now);
    date.setMonth(date.getMonth() - (5 - index));
    const year = date.getFullYear();
    const month = date.getMonth() + 1;
    const requestData = requestTrends.find((entry) => entry._id.year === year && entry._id.month === month);
    const assetData = assetTrends.find((entry) => entry._id.year === year && entry._id.month === month);

    return {
      month: months[month - 1],
      requests: requestData?.totalRequests || 0,
      approvals: requestData?.approvedRequests || 0,
      assets: assetData?.assetsAdded || 0,
    };
  });
}

async function getAssetStatusDistribution({ assetsCollection, requestCollection, hrEmail }) {
  const [availableAssets, assignedAssets, lowStockAssets, totalAssets, outOfStockAssets] = await Promise.all([
    assetsCollection.countDocuments({ hrEmail, productQuantity: { $gt: 5 } }),
    requestCollection.countDocuments({ hrEmail, status: 'approved' }),
    assetsCollection.countDocuments({ hrEmail, productQuantity: { $lte: 5, $gt: 0 } }),
    assetsCollection.countDocuments({ hrEmail }),
    assetsCollection.countDocuments({ hrEmail, productQuantity: { $lte: 0 } }),
  ]);

  return [
    { status: 'Available', count: availableAssets },
    { status: 'Assigned', count: assignedAssets },
    { status: 'Low Stock', count: lowStockAssets },
    { status: 'Out of Stock', count: outOfStockAssets },
  ].map((item) => ({
    ...item,
    percentage: totalAssets > 0 ? Math.round((item.count / totalAssets) * 100) : 0,
  }));
}

async function getTopRequestedAssets(requestCollection, hrEmail) {
  return requestCollection.aggregate([
    { $match: { hrEmail, productName: { $type: 'string' } } },
    { $group: { _id: '$productName', requests: { $sum: 1 } } },
    { $sort: { requests: -1, _id: 1 } },
    { $limit: 5 },
    { $project: { _id: 0, name: '$_id', requests: 1 } },
  ]).toArray();
}

async function getDashboardStats({ accountRole, email, usersCollection, assetsCollection, requestCollection }) {
  if (accountRole === 'admin') {
    const [
      totalAssets,
      totalUsers,
      totalEmployees,
      totalHRs,
      pendingRequests,
      approvedRequests,
      returnableAssets,
      nonReturnableAssets,
      availableAssets,
      lowStockAssets,
    ] = await Promise.all([
      assetsCollection.countDocuments(),
      usersCollection.countDocuments(),
      usersCollection.countDocuments({ role: 'employee' }),
      usersCollection.countDocuments({ role: 'hr' }),
      requestCollection.countDocuments({ status: 'pending' }),
      requestCollection.countDocuments({ status: 'approved' }),
      assetsCollection.countDocuments({ productType: productTypeQuery(PRODUCT_TYPES.RETURNABLE) }),
      assetsCollection.countDocuments({ productType: productTypeQuery(PRODUCT_TYPES.NON_RETURNABLE) }),
      assetsCollection.countDocuments({ productQuantity: { $gt: 0 } }),
      assetsCollection.countDocuments({ productQuantity: { $lte: 5, $gt: 0 } }),
    ]);

    return {
      totalAssets,
      totalUsers,
      totalEmployees,
      totalHRs,
      pendingRequests,
      approvedRequests,
      returnableAssets,
      nonReturnableAssets,
      availableAssets,
      assignedAssets: totalAssets - availableAssets,
      lowStockAssets,
      monthlyRequests: pendingRequests + approvedRequests,
    };
  }

  if (accountRole === 'hr') {
    const profile = await usersCollection.findOne({ email, role: 'hr', status: 'active' });
    if (!profile) return null;
    const [
      totalAssets,
      totalEmployees,
      pendingRequests,
      approvedRequests,
      returnableAssets,
      nonReturnableAssets,
      availableAssets,
      lowStockAssets,
    ] = await Promise.all([
      assetsCollection.countDocuments({ hrEmail: email }),
      usersCollection.countDocuments({ role: 'employee', 'affiliations.hrEmail': email }),
      requestCollection.countDocuments({ hrEmail: email, status: 'pending' }),
      requestCollection.countDocuments({ hrEmail: email, status: 'approved' }),
      assetsCollection.countDocuments({ hrEmail: email, productType: productTypeQuery(PRODUCT_TYPES.RETURNABLE) }),
      assetsCollection.countDocuments({ hrEmail: email, productType: productTypeQuery(PRODUCT_TYPES.NON_RETURNABLE) }),
      assetsCollection.countDocuments({ hrEmail: email, productQuantity: { $gt: 0 } }),
      assetsCollection.countDocuments({ hrEmail: email, productQuantity: { $lte: 5, $gt: 0 } }),
    ]);

    return {
      totalAssets,
      totalEmployees,
      pendingRequests,
      approvedRequests,
      returnableAssets,
      nonReturnableAssets,
      availableAssets,
      assignedAssets: totalAssets - availableAssets,
      lowStockAssets,
      monthlyRequests: pendingRequests + approvedRequests,
    };
  }

  if (accountRole === 'employee') {
    const profile = await usersCollection.findOne({ email, role: 'employee', status: 'active' });
    if (!profile) return null;
    const affiliationEmail = profile.affiliations?.[0]?.hrEmail || '';
    const [myPendingRequests, myApprovedRequests, teamMembers] = await Promise.all([
      requestCollection.countDocuments({ employeeEmail: email, status: 'pending' }),
      requestCollection.countDocuments({ employeeEmail: email, status: 'approved' }),
      usersCollection.countDocuments({ role: 'employee', 'affiliations.hrEmail': affiliationEmail }),
    ]);
    return {
      myAssets: myApprovedRequests,
      myPendingRequests,
      myApprovedRequests,
      teamMembers: teamMembers - 1,
    };
  }

  return null;
}

module.exports = {
  createAssetIdentifiers,
  getDashboardStats,
  getAssetScope,
  getAssetStatusDistribution,
  getAssetTypeDistribution,
  getMonthlyTrends,
  getTopRequestedAssets,
};
