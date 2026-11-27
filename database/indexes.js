// Create the AssetVerse MongoDB collections and indexes on an empty database.
// Run with `npm run db:indexes` from the asset-verse-server directory.
const path = require('node:path');
require('dotenv').config({ path: path.resolve(__dirname, '../.env') });
const { MongoClient } = require('mongodb');

const indexes = {
  admin: [[{ email: 1 }, { unique: true, name: 'uniq_admin_email' }]],
  users: [
    [{ email: 1 }, { unique: true, name: 'uniq_user_email' }],
    [{ role: 1, status: 1 }, { name: 'users_role_status' }],
    [{ 'affiliations.hrEmail': 1 }, { name: 'users_affiliation_hr' }],
  ],
  packages: [[{ name: 1 }, { unique: true, name: 'uniq_package_name' }]],
  assets: [
    [{ assetCode: 1 }, { unique: true, sparse: true, name: 'uniq_asset_code' }],
    [{ serialNumber: 1 }, { unique: true, sparse: true, name: 'uniq_asset_serial' }],
    [{ hrEmail: 1, companyName: 1 }, { name: 'assets_hr_company' }],
    [{ hrEmail: 1, createdAt: -1 }, { name: 'assets_hr_created_at' }],
    [{ hrEmail: 1, productType: 1, createdAt: -1 }, { name: 'assets_hr_type_created_at' }],
    [{ createdAt: -1 }, { name: 'assets_created_at' }],
    [{ assignedTo: 1, status: 1 }, { name: 'assets_assignee_status' }],
    [{ productType: 1, productName: 1 }, { name: 'assets_type_name' }],
  ],
  requests: [
    [{ assetId: 1 }, { name: 'requests_asset' }],
    [{ employeeEmail: 1, requestDate: -1 }, { name: 'requests_employee_date' }],
    [{ hrEmail: 1, status: 1, requestDate: -1 }, { name: 'requests_hr_status_date' }],
    [{ companyName: 1, status: 1 }, { name: 'requests_company_status' }],
  ],
  reviews: [[{ createdAt: -1 }, { name: 'reviews_created_at' }]],
  stripeWebhookEvents: [[{ eventId: 1 }, { unique: true, name: 'uniq_stripe_webhook_event' }]],
};

async function main() {
  if (!process.env.MONGODB_URI) throw new Error('Set MONGODB_URI in asset-verse-server/.env');
  const client = new MongoClient(process.env.MONGODB_URI);
  try {
    await client.connect();
    const db = client.db('assetVerseDB');
    for (const [name, indexesForCollection] of Object.entries(indexes)) {
      if (!(await db.listCollections({ name }, { nameOnly: true }).hasNext())) {
        await db.createCollection(name);
      }
      for (const [key, options] of indexesForCollection) {
        await db.collection(name).createIndex(key, options);
      }
    }
    console.log('AssetVerse collections and indexes are ready.');
  } finally {
    await client.close();
  }
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
