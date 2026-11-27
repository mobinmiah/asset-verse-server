async function applyPaidCheckout({ db, session }) {
  const email = session?.metadata?.email;
  const packageName = session?.metadata?.packageName;
  if (session?.payment_status !== 'paid' || !email || email !== session.customer_email || !packageName) {
    return { applied: false, reason: 'Checkout session is unpaid or its customer metadata is invalid' };
  }

  const plan = await db.collection('packages').findOne({ name: packageName });
  const employeeLimit = Number(plan?.employeeLimit);
  if (!plan || !Number.isInteger(employeeLimit) || employeeLimit < 1) {
    return { applied: false, reason: 'Checkout package is unavailable or invalid' };
  }

  const update = await db.collection('users').updateOne(
    { email, role: 'hr', status: 'active' },
    { $set: { subscription: plan.name, packageLimit: employeeLimit, paid: true, upgradedAt: new Date() } },
  );
  return { applied: update.matchedCount === 1, packageName: plan.name, employeeLimit };
}

module.exports = { applyPaidCheckout };
