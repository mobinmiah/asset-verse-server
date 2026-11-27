// Add repeatable sample users and records for a demo environment.
// Set the DEMO_* credentials in asset-verse-server/.env before running.
const path = require('node:path');
require('dotenv').config({ path: path.resolve(__dirname, '../.env') });
const { MongoClient, ObjectId } = require('mongodb');
const firebaseAdmin = require('firebase-admin');

const demoAccounts = [
  { key: 'ADMIN', role: 'admin', name: 'Demo Administrator', email: process.env.DEMO_ADMIN_EMAIL, password: process.env.DEMO_ADMIN_PASSWORD },
  { key: 'HR', role: 'hr', name: 'Demo HR Manager', email: process.env.DEMO_HR_EMAIL, password: process.env.DEMO_HR_PASSWORD },
  { key: 'EMPLOYEE', role: 'employee', name: 'Demo Employee', email: process.env.DEMO_EMPLOYEE_EMAIL, password: process.env.DEMO_EMPLOYEE_PASSWORD },
];

async function ensureFirebaseUsers() {
  if (!process.env.FB_SERVICE_KEY) throw new Error('Set FB_SERVICE_KEY in asset-verse-server/.env');
  const serviceAccount = JSON.parse(Buffer.from(process.env.FB_SERVICE_KEY, 'base64').toString('utf8'));
  if (!firebaseAdmin.apps.length) firebaseAdmin.initializeApp({ credential: firebaseAdmin.credential.cert(serviceAccount) });
  for (const account of demoAccounts) {
    if (!account.email || !account.password || account.password.length < 12 || account.password === 'replace_with_strong_demo_password') {
      throw new Error(`Set ${account.key} demo email and a unique password of at least 12 characters in asset-verse-server/.env`);
    }
    try {
      await firebaseAdmin.auth().getUserByEmail(account.email);
    } catch (error) {
      if (error.code !== 'auth/user-not-found') throw error;
      await firebaseAdmin.auth().createUser({
        email: account.email,
        password: account.password,
        displayName: account.name,
        emailVerified: true,
      });
    }
  }
}

async function main() {
  if (!process.env.MONGODB_URI) throw new Error('Set MONGODB_URI in asset-verse-server/.env');
  await ensureFirebaseUsers();
  const client = new MongoClient(process.env.MONGODB_URI);
  try {
    await client.connect();
    const db = client.db('assetVerseDB');
    const [admin, hr, employee] = demoAccounts;
    const now = new Date();

    const demoPackages = [
      { name: 'Starter', price: 19, employeeLimit: 5, features: ['Asset inventory', 'Employee requests', 'Basic dashboard'] },
      { name: 'Growth', price: 49, employeeLimit: 10, features: ['Asset inventory', 'Request approvals', 'Usage analytics'] },
      { name: 'Business', price: 99, employeeLimit: 25, features: ['Asset inventory', 'Request approvals', 'Advanced analytics'] },
    ];
    for (const plan of demoPackages) {
      await db.collection('packages').updateOne(
        { name: plan.name },
        { $setOnInsert: { ...plan, createdAt: now } },
        { upsert: true },
      );
    }

    await db.collection('admin').updateOne(
      { email: admin.email },
      { $setOnInsert: { email: admin.email, name: admin.name, role: 'admin', status: 'active', createdAt: now } },
      { upsert: true },
    );
    for (const account of [hr, employee]) {
      await db.collection('users').updateOne(
        { email: account.email },
        { $setOnInsert: {
          email: account.email,
          name: account.name,
          role: account.role,
          status: 'active',
          createdAt: now,
          ...(account.role === 'hr' ? { companyName: 'Demo Company', companyLogo: '', packageLimit: 5, currentEmployees: 1, subscription: 'Starter' } : { affiliations: [{ hrEmail: hr.email, companyName: 'Demo Company' }], assets: [] }),
        } },
        { upsert: true },
      );
    }

    const assets = db.collection('assets');
    await assets.updateOne(
      { assetCode: 'DEMO-LAPTOP-001' },
      { $setOnInsert: {
        assetCode: 'DEMO-LAPTOP-001', serialNumber: 'DEMO-SN-001',
        productName: 'Demo Laptop', productType: 'Returnable', productImage: '',
        productQuantity: 5, availableQuantity: 5, companyName: 'Demo Company',
        hrEmail: hr.email, status: 'Available', requestCount: 1,
        createdAt: now, updatedAt: now,
      } },
      { upsert: true },
    );
    const asset = await assets.findOne({ assetCode: 'DEMO-LAPTOP-001' });
    await db.collection('requests').updateOne(
      { demoSeedKey: 'DEMO-REQUEST-001' },
      { $setOnInsert: {
        demoSeedKey: 'DEMO-REQUEST-001', assetId: asset._id,
        productName: asset.productName, productImage: asset.productImage,
        productType: asset.productType, employeeEmail: employee.email,
        employeeName: employee.name, hrEmail: hr.email, companyName: 'Demo Company',
        status: 'pending', requestDate: now,
      } },
      { upsert: true },
    );
    if (!(asset._id instanceof ObjectId)) throw new Error('Seed asset was not saved correctly');
    console.log('Demo identities and sample records are ready. Use the configured DEMO_* accounts to sign in.');
  } finally {
    await client.close();
  }
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
