// Integration tests use only this assignment's isolated test database.
// No MongoDB binary downloads or in-memory-server fallback are permitted.
const mongoose = require('mongoose');
const EXPECTED_DATABASE = 'ecommerce_a2_test';
// Fixed, non-production fixture used only by these isolated test processes.
process.env.JWT_SECRET = 'integration-test-only-not-a-real-secret-123456789';

function validateTestUri(uri) {
  if (!uri) throw new Error('TEST_MONGO_URI is required; no database or binary fallback is enabled');
  let parsed;
  try { parsed = new URL(uri); } catch { throw new Error('Invalid TEST_MONGO_URI'); }
  if (!['mongodb:', 'mongodb+srv:'].includes(parsed.protocol)) {
    throw new Error('TEST_MONGO_URI must be a MongoDB connection URL');
  }
  if (parsed.pathname !== '/' + EXPECTED_DATABASE || parsed.searchParams.has('dbName')) {
    throw new Error('Refusing tests outside the dedicated ecommerce_a2_test database');
  }
  if (parsed.hostname !== 'cluster0.huy3laf.mongodb.net') {
    throw new Error('Refusing an unrecognized test database host');
  }
  return uri;
}

async function clearTestData() {
  if (mongoose.connection.name !== EXPECTED_DATABASE) throw new Error('Test database safety check failed');
  // Only the four collections created by this assignment, not arbitrary databases.
  for (const name of ['users', 'products', 'carts', 'orders']) {
    await mongoose.connection.db.collection(name).deleteMany({});
  }
}

async function connectTestDatabase() {
  const uri = validateTestUri(process.env.TEST_MONGO_URI);
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 15000 });
  await clearTestData();
  return { stop: async () => { await clearTestData(); await mongoose.disconnect(); } };
}

module.exports = { validateTestUri, connectTestDatabase };
