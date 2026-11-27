const { PRODUCT_TYPES } = require('./inputValidation');

async function getAdminOverview({ usersCollection, assetsCollection, requestCollection }) {
  const [
    totalUsers,
    totalHRs,
    totalEmployees,
    totalAssets,
    totalRequests,
    pendingRequests,
    approvedRequests,
    activeOrganizations,
  ] = await Promise.all([
    usersCollection.countDocuments(),
    usersCollection.countDocuments({ role: 'hr' }),
    usersCollection.countDocuments({ role: 'employee' }),
    assetsCollection.countDocuments(),
    requestCollection.countDocuments(),
    requestCollection.countDocuments({ status: 'pending' }),
    requestCollection.countDocuments({ status: 'approved' }),
    usersCollection.countDocuments({ role: 'hr', currentEmployees: { $gt: 0 } }),
  ]);

  return {
    totalUsers,
    totalHRs,
    totalEmployees,
    totalAssets,
    totalRequests,
    pendingRequests,
    approvedRequests,
    activeOrganizations,
  };
}

async function getAdminOrganizations({ usersCollection, assetsCollection }) {
  const [organizations, assetCounts, employeeCounts] = await Promise.all([
    usersCollection
      .find({ role: 'hr' })
      .project({
        name: 1,
        email: 1,
        companyName: 1,
        companyLogo: 1,
        subscription: 1,
        packageLimit: 1,
        currentEmployees: 1,
        paid: 1,
        createdAt: 1,
        updatedAt: 1,
        phone: 1,
        address: 1,
      })
      .sort({ createdAt: -1 })
      .toArray(),
    assetsCollection.aggregate([
      { $group: { _id: '$hrEmail', assetCount: { $sum: 1 } } },
    ]).toArray(),
    usersCollection.aggregate([
      { $match: { role: 'employee' } },
      { $unwind: '$affiliations' },
      { $group: { _id: { hrEmail: '$affiliations.hrEmail', employeeId: '$_id' } } },
      { $group: { _id: '$_id.hrEmail', employeeCount: { $sum: 1 } } },
    ]).toArray(),
  ]);
  const assetsByHrEmail = new Map(assetCounts.map(({ _id, assetCount }) => [_id, assetCount]));
  const employeesByHrEmail = new Map(employeeCounts.map(({ _id, employeeCount }) => [_id, employeeCount]));

  const employeeCountCorrections = organizations.flatMap((organization) => {
    const actualEmployees = employeesByHrEmail.get(organization.email) || 0;
    return organization.currentEmployees === actualEmployees ? [] : [{
      updateOne: {
        filter: { email: organization.email, role: 'hr' },
        update: { $set: { currentEmployees: actualEmployees } },
      },
    }];
  });
  if (employeeCountCorrections.length > 0) {
    await usersCollection.bulkWrite(employeeCountCorrections, { ordered: false });
  }
  return organizations.map((organization) => {
    const actualEmployees = employeesByHrEmail.get(organization.email) || 0;
    return {
      ...organization,
      assetCount: assetsByHrEmail.get(organization.email) || 0,
      actualEmployees,
      currentEmployees: actualEmployees,
    };
  });
}

async function getAdminAssetAnalytics({ assetsCollection, now = new Date() }) {
  const [assetTypes, assetStatus, topOrganizations, monthlyTrends] = await Promise.all([
    assetsCollection.aggregate([
      { $group: { _id: { $toLower: { $ifNull: ['$productType', ''] } }, count: { $sum: 1 } } },
    ]).toArray(),
    assetsCollection.aggregate([
      {
        $group: {
          _id: {
            $cond: [
              { $gt: ['$productQuantity', 0] },
              'Available',
              'Out of Stock',
            ],
          },
          count: { $sum: 1 },
        },
      },
    ]).toArray(),
    assetsCollection.aggregate([
      {
        $group: {
          _id: '$hrEmail',
          count: { $sum: 1 },
          companyName: { $first: '$companyName' },
        },
      },
      {
        $lookup: {
          from: 'users',
          localField: '_id',
          foreignField: 'email',
          as: 'hrInfo',
        },
      },
      {
        $addFields: {
          organizationName: {
            $cond: [
              { $and: [{ $ne: ['$companyName', null] }, { $ne: ['$companyName', ''] }] },
              '$companyName',
              {
                $cond: [
                  { $gt: [{ $size: '$hrInfo' }, 0] },
                  { $arrayElemAt: ['$hrInfo.companyName', 0] },
                  { $arrayElemAt: [{ $split: ['$_id', '@'] }, 0] },
                ],
              },
            ],
          },
        },
      },
      { $sort: { count: -1 } },
      { $limit: 10 },
    ]).toArray(),
    (() => {
      const sixMonthsAgo = new Date(now);
      sixMonthsAgo.setMonth(sixMonthsAgo.getMonth() - 6);
      return assetsCollection.aggregate([
        { $match: { createdAt: { $gte: sixMonthsAgo } } },
        {
          $group: {
            _id: {
              year: { $year: '$createdAt' },
              month: { $month: '$createdAt' },
            },
            count: { $sum: 1 },
          },
        },
        { $sort: { '_id.year': 1, '_id.month': 1 } },
      ]).toArray();
    })(),
  ]);

  return {
    assetTypes: assetTypes.map((item) => ({
      name: item._id === PRODUCT_TYPES.RETURNABLE.toLowerCase()
        ? PRODUCT_TYPES.RETURNABLE
        : item._id === PRODUCT_TYPES.NON_RETURNABLE.toLowerCase()
          ? PRODUCT_TYPES.NON_RETURNABLE
          : 'Unknown',
      value: item.count,
    })),
    assetStatus: assetStatus.map((item) => ({
      name: item._id || 'Unknown',
      value: item.count,
    })),
    topOrganizations: topOrganizations.map((item) => ({
      name: item.organizationName || item.companyName || item._id?.split('@')[0] || 'Unknown Organization',
      assets: item.count,
      hrEmail: item._id,
    })),
    monthlyTrends: monthlyTrends.map((item) => ({
      month: `${item._id.year}-${item._id.month.toString().padStart(2, '0')}`,
      assets: item.count,
    })),
  };
}

module.exports = { getAdminOverview, getAdminOrganizations, getAdminAssetAnalytics };
