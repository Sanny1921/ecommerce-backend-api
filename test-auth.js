// Real endpoint test: boots an in-memory MongoDB, starts the app, and
// exercises the auth + health routes over actual HTTP.
const { MongoMemoryServer } = require('mongodb-memory-server');
const mongoose = require('mongoose');

async function run() {
  const mongod = await MongoMemoryServer.create();
  const uri = mongod.getUri();
  await mongoose.connect(uri);

  const { app } = require('./index');
  const server = app.listen(0);
  const port = server.address().port;
  const base = `http://127.0.0.1:${port}`;

  let passed = 0, failed = 0;
  const check = (name, cond, extra = '') => {
    if (cond) { passed++; console.log(`PASS  ${name}`); }
    else { failed++; console.log(`FAIL  ${name} ${extra}`); }
  };
  const post = (path, body, token) => fetch(base + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body)
  });

  // health
  const health = await fetch(base + '/health').then(r => r.json());
  check('GET /health returns ok', health.status === 'ok');

  // register customer
  const reg = await post('/api/auth/register', { name: 'Test Customer', email: 'customer@test.com', password: 'secret123' });
  const regBody = await reg.json();
  check('POST /api/auth/register returns 201 + token', reg.status === 201 && !!regBody.token);
  check('register assigns customer role by default', regBody.user && regBody.user.role === 'customer');

  // duplicate email rejected
  const dup = await post('/api/auth/register', { name: 'Dup', email: 'customer@test.com', password: 'secret123' });
  check('duplicate email returns 409', dup.status === 409);

  // missing fields
  const bad = await post('/api/auth/register', { name: 'NoEmail' });
  check('missing fields returns 400', bad.status === 400);

  // short password
  const short = await post('/api/auth/register', { name: 'S', email: 's@test.com', password: '123' });
  check('short password returns 400', short.status === 400);

  // privilege escalation attempt: role field must be ignored
  const regAdmin = await post('/api/auth/register', { name: 'Wannabe Admin', email: 'hacker@test.com', password: 'admin123', role: 'admin' });
  const adminBody = await regAdmin.json();
  check('register with role=admin still creates CUSTOMER', regAdmin.status === 201 && adminBody.user.role === 'customer');
  const storedHacker = await (require('./index').User).findOne({ email: 'hacker@test.com' });
  check('DB confirms escalated account is customer', storedHacker.role === 'customer');

  // controlled admin bootstrap from env
  process.env.ADMIN_EMAIL = 'admin@test.com';
  process.env.ADMIN_PASSWORD = 'admin123';
  await (require('./index').bootstrapAdmin)();
  const bootLogin = await post('/api/auth/login', { email: 'admin@test.com', password: 'admin123' });
  const bootBody = await bootLogin.json();
  check('bootstrapped admin can log in as admin', bootLogin.status === 200 && bootBody.user.role === 'admin');

  // password stored hashed (not plaintext)
  const { User } = require('./index');
  const stored = await User.findOne({ email: 'customer@test.com' });
  check('password is bcrypt-hashed in DB', stored.password.startsWith('$2') && stored.password !== 'secret123');

  // login success
  const login = await post('/api/auth/login', { email: 'customer@test.com', password: 'secret123' });
  const loginBody = await login.json();
  check('POST /api/auth/login returns 200 + token', login.status === 200 && !!loginBody.token);

  // login wrong password
  const wrong = await post('/api/auth/login', { email: 'customer@test.com', password: 'nope1234' });
  check('wrong password returns 401', wrong.status === 401);

  // login unknown email
  const ghost = await post('/api/auth/login', { email: 'ghost@test.com', password: 'secret123' });
  check('unknown email returns 401', ghost.status === 401);

  console.log(`\n${passed} passed, ${failed} failed`);
  await server.close();
  await mongoose.disconnect();
  await mongod.stop();
  process.exit(failed ? 1 : 0);
}

run().catch(err => { console.error(err); process.exit(1); });
