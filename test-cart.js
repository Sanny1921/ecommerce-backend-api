// Real endpoint test: cart add / view with server-side total / update qty /
// remove, per-user isolation, over actual HTTP on the isolated Atlas test database.
const { connectTestDatabase } = require('./test-db');
const mongoose = require('mongoose');

async function run() {
  const testDb = await connectTestDatabase();

  const { app, bootstrapAdmin } = require('./index');
  const server = app.listen(0);
  const base = `http://127.0.0.1:${server.address().port}`;

  let passed = 0, failed = 0;
  const check = (name, cond, extra = '') => {
    if (cond) { passed++; console.log(`PASS  ${name}`); }
    else { failed++; console.log(`FAIL  ${name} ${extra}`); }
  };
  const call = (method, path, body, token) => fetch(base + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body)
  });

  process.env.ADMIN_EMAIL = 'a@t.com';
  process.env.ADMIN_PASSWORD = 'admin123';
  await bootstrapAdmin();
  const admin = await (await call('POST', '/api/auth/login', { email: 'a@t.com', password: 'admin123' })).json();
  const cust1 = await (await call('POST', '/api/auth/register', { name: 'C1', email: 'c1@t.com', password: 'secret123' })).json();
  const cust2 = await (await call('POST', '/api/auth/register', { name: 'C2', email: 'c2@t.com', password: 'secret123' })).json();

  const p1 = await (await call('POST', '/api/products', { name: 'Mouse', price: 800, category: 'Electronics', stock: 10 }, admin.token)).json();
  const p2 = await (await call('POST', '/api/products', { name: 'Keyboard', price: 2000, category: 'Electronics', stock: 5 }, admin.token)).json();

  // empty cart
  let r = await call('GET', '/api/cart', undefined, cust1.token);
  let body = await r.json();
  check('empty cart returns items [] and total 0', r.status === 200 && body.total === 0 && body.items.length === 0);

  // add items
  r = await call('POST', '/api/cart', { productId: p1._id, quantity: 2 }, cust1.token);
  check('add to cart returns 201', r.status === 201);
  r = await call('POST', '/api/cart', { productId: p2._id }, cust1.token);
  check('add second product (default qty 1)', r.status === 201);
  r = await call('POST', '/api/cart', { productId: p1._id, quantity: 3 }, cust1.token);
  check('adding same product bumps quantity', r.status === 201);

  // invalid adds
  r = await call('POST', '/api/cart', { productId: 'xyz' }, cust1.token);
  check('invalid productId returns 400', r.status === 400);
  r = await call('POST', '/api/cart', { productId: new mongoose.Types.ObjectId().toString() }, cust1.token);
  check('unknown product returns 404', r.status === 404);
  r = await call('POST', '/api/cart', { productId: p1._id, quantity: 0 }, cust1.token);
  check('quantity 0 returns 400', r.status === 400);

  // view with server-side total: 5*800 + 1*2000 = 6000
  body = await (await call('GET', '/api/cart', undefined, cust1.token)).json();
  check('cart total computed server-side (6000)', body.total === 6000, `got ${body.total}`);
  const mouseLine = body.items.find((i) => i.name === 'Mouse');
  check('merged quantity is 5', mouseLine && mouseLine.quantity === 5);
  check('line totals present', body.items.every((i) => i.lineTotal === i.price * i.quantity));

  // update quantity
  r = await call('PATCH', `/api/cart/${mouseLine.itemId}`, { quantity: 1 }, cust1.token);
  check('update quantity works', r.status === 200);
  body = await (await call('GET', '/api/cart', undefined, cust1.token)).json();
  check('total reflects updated qty (2800)', body.total === 2800, `got ${body.total}`);
  r = await call('PATCH', `/api/cart/${mouseLine.itemId}`, { quantity: -2 }, cust1.token);
  check('negative quantity returns 400', r.status === 400);

  // per-user isolation
  body = await (await call('GET', '/api/cart', undefined, cust2.token)).json();
  check('second customer has own empty cart', body.total === 0 && body.items.length === 0);
  r = await call('DELETE', `/api/cart/${mouseLine.itemId}`, undefined, cust2.token);
  check('cannot delete another user\'s cart item (404)', r.status === 404);

  // remove item
  r = await call('DELETE', `/api/cart/${mouseLine.itemId}`, undefined, cust1.token);
  check('remove item works', r.status === 200);
  body = await (await call('GET', '/api/cart', undefined, cust1.token)).json();
  check('total after removal (2000)', body.total === 2000, `got ${body.total}`);

  console.log(`\n${passed} passed, ${failed} failed`);
  await server.close();
  await testDb.stop();
  process.exit(failed ? 1 : 0);
}

run().catch(() => { console.error('Integration suite stopped. Check isolated test DB access and configuration.'); process.exit(1); });
