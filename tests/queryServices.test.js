const assert = require('node:assert/strict');
const test = require('node:test');
const { getAdminAssetAnalytics, getAdminOrganizations } = require('../services/adminQueries');
const {
  getDashboardStats,
  getAssetStatusDistribution,
  getAssetTypeDistribution,
  getMonthlyTrends,
  getTopRequestedAssets,
} = require('../services/assetService');

function aggregateMock(results) {
  const pipelines = [];
  return {
    pipelines,
    collection: {
      aggregate(pipeline) {
        pipelines.push(pipeline);
        const result = results[pipelines.length - 1];
        return { toArray: async () => result };
      },
    },
  };
}

test('admin asset analytics preserves chart shapes and bounds top organizations', async () => {
  const aggregate = aggregateMock([
    [{ _id: 'returnable', count: 2 }],
    [{ _id: 'Available', count: 3 }],
    [{ _id: 'hr@example.com', count: 4, organizationName: 'Example Co' }],
    [{ _id: { year: 2026, month: 11 }, count: 5 }],
  ]);
  const result = await getAdminAssetAnalytics({
    assetsCollection: aggregate.collection,
    now: new Date('2026-11-19T12:00:00.000Z'),
  });

  test('admin organization counts are aggregated in MongoDB rather than queried per organization', async () => {
    const assetCounts = aggregateMock([[{ _id: 'hr@example.com', assetCount: 3 }]]);
    const employeeCounts = aggregateMock([[{ _id: 'hr@example.com', employeeCount: 2 }]]);
    const organizations = [{
      email: 'hr@example.com',
      role: 'hr',
      currentEmployees: 99,
      companyName: 'Example Co',
    }];
    let bulkUpdates;
    const result = await getAdminOrganizations({
      usersCollection: {
        find: (query) => {
          assert.deepEqual(query, { role: 'hr' });
          return {
            project: () => ({
              sort: () => ({ toArray: async () => organizations }),
            }),
          };
        },
        aggregate: employeeCounts.collection.aggregate,
        bulkWrite: async (operations, options) => {
          bulkUpdates = { operations, options };
        },
      },
      assetsCollection: { aggregate: assetCounts.collection.aggregate },
    });

    assert.deepEqual(result, [{
      ...organizations[0],
      assetCount: 3,
      actualEmployees: 2,
      currentEmployees: 2,
    }]);
    assert.ok(employeeCounts.pipelines[0].some((stage) => stage.$group));
    assert.ok(assetCounts.pipelines[0].some((stage) => stage.$group));
    assert.equal(bulkUpdates.operations.length, 1);
    assert.deepEqual(bulkUpdates.operations[0].updateOne.filter, {
      email: 'hr@example.com',
      role: 'hr',
    });
    assert.deepEqual(bulkUpdates.operations[0].updateOne.update.$set, {
      currentEmployees: 2,
    });
  });

  assert.deepEqual(result.assetTypes, [{ name: 'Returnable', value: 2 }]);
  assert.deepEqual(result.assetStatus, [{ name: 'Available', value: 3 }]);
  assert.deepEqual(result.topOrganizations, [{ name: 'Example Co', assets: 4, hrEmail: 'hr@example.com' }]);
  assert.deepEqual(result.monthlyTrends, [{ month: '2026-11', assets: 5 }]);
  assert.ok(aggregate.pipelines[2].some((stage) => stage.$limit === 10));
});

test('HR asset analytics normalizes product types and returns six monthly buckets', async () => {
  const types = aggregateMock([
    [{ _id: 'returnable', value: 2 }, { _id: 'non-returnable', value: 1 }],
  ]);
  const typeResult = await getAssetTypeDistribution(types.collection, 'hr@example.com');
  assert.deepEqual(typeResult, [
    { name: 'Returnable', value: 2 },
    { name: 'Non-returnable', value: 1 },
  ]);

  const emptyRequests = aggregateMock([[]]);
  const emptyAssets = aggregateMock([[]]);
  const now = new Date('2026-11-19T12:00:00.000Z');
  const trends = await getMonthlyTrends({
    requestCollection: emptyRequests.collection,
    assetsCollection: emptyAssets.collection,
    hrEmail: 'hr@example.com',
    now,
  });
  assert.equal(trends.length, 6);
  assert.deepEqual(trends.map(({ month }) => month), ['Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov']);
  assert.equal(emptyRequests.pipelines[0][0].$match.hrEmail, 'hr@example.com');
  assert.equal(emptyAssets.pipelines[0][0].$match.hrEmail, 'hr@example.com');
});

test('asset status analytics returns scoped counts with percentages', async () => {
  const assets = {
    countDocuments: async (query) => {
      if (query.productQuantity?.$gt === 5) return 2;
      if (query.productQuantity?.$lte === 5) return 1;
      if (query.productQuantity?.$lte === 0) return 1;
      return 4;
    },
  };
  const requests = { countDocuments: async () => 2 };
  const result = await getAssetStatusDistribution({
    assetsCollection: assets,
    requestCollection: requests,
    hrEmail: 'hr@example.com',
  });

  assert.equal(result.find(({ status }) => status === 'Available').percentage, 50);
  assert.equal(result.find(({ status }) => status === 'Assigned').count, 2);
  assert.equal(result.every(({ percentage }) => percentage === 50 || percentage === 25), true);
});

test('top requested assets are grouped, sorted, and limited in MongoDB', async () => {
  const aggregate = aggregateMock([[{ name: 'Laptop', requests: 4 }]]);
  const result = await getTopRequestedAssets(aggregate.collection, 'hr@example.com');
  const pipeline = aggregate.pipelines[0];
  assert.deepEqual(result, [{ name: 'Laptop', requests: 4 }]);
  assert.deepEqual(pipeline[0].$match, {
    hrEmail: 'hr@example.com',
    productName: { $type: 'string' },
  });
  assert.ok(pipeline.some((stage) => stage.$group));
  assert.deepEqual(pipeline[2].$sort, { requests: -1, _id: 1 });
  assert.equal(pipeline[3].$limit, 5);
});

test('HR dashboard analytics scopes all counts to the authenticated organization', async () => {
  const userQueries = [];
  const assetQueries = [];
  const requestQueries = [];
  const result = await getDashboardStats({
    accountRole: 'hr',
    email: 'hr@example.com',
    usersCollection: {
      findOne: async (query) => ({ email: query.email, role: 'hr', status: 'active' }),
      countDocuments: async (query) => {
        userQueries.push(query);
        return 2;
      },
    },
    assetsCollection: {
      countDocuments: async (query) => {
        assetQueries.push(query);
        return 4;
      },
    },
    requestCollection: {
      countDocuments: async (query) => {
        requestQueries.push(query);
        return query.status === 'pending' ? 1 : 2;
      },
    },
  });

  assert.equal(result.totalAssets, 4);
  assert.equal(result.totalEmployees, 2);
  assert.equal(result.monthlyRequests, 3);
  assert.ok(assetQueries.every((query) => query.hrEmail === 'hr@example.com'));
  assert.ok(requestQueries.every((query) => query.hrEmail === 'hr@example.com'));
  assert.deepEqual(userQueries[0], {
    role: 'employee',
    'affiliations.hrEmail': 'hr@example.com',
  });
});
