function issueAccessToken({ jwt, email, accessTokenSecret }) {
  return jwt.sign({ email }, accessTokenSecret, { expiresIn: '1h' });
}

async function resolveActiveAccount({ email, adminCollection, usersCollection }) {
  const [adminUser, user] = await Promise.all([
    adminCollection.findOne({ email, role: 'admin', status: 'active' }),
    usersCollection.findOne({ email, status: 'active' }),
  ]);
  if (adminUser) return { account: adminUser, role: 'admin' };
  if (user) return { account: user, role: user.role };
  return null;
}

module.exports = { issueAccessToken, resolveActiveAccount };
