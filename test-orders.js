// Real endpoint test: place order from cart, server-side totals and stock
// decrement, failure rollback, per-customer visibility, admin status changes.
// Runs over actual HTTP on the isolated Atlas test database.
const { connectTestDatabase } = require('./test-db');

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
  const p3 = await (await call('POST', '/api/products', { name: 'Cable', price: 199.5, category: 'Accessories', stock: 3 }, admin.token)).json();

  // empty cart cannot be ordered
  let r = await call('POST', '/api/orders', undefined, cust1.token);
  check('empty cart order returns 400', r.status === 400);

  // build cust1 cart: 2x Mouse + 1x Keyboard
  await call('POST', '/api/cart', { productId: p1._id, quantity: 2 }, cust1.token);
  await call('POST', '/api/cart', { productId: p2._id, quantity: 1 }, cust1.token);

  // client-supplied totals are ignored; server computes 2*800 + 2000 = 3600
  r = await call('POST', '/api/orders', { totalAmount: 1, items: [] }, cust1.token);
  let order = await r.json();
  check('place order returns 201', r.status === 201, `got ${r.status}`);
  check('server-side total is 3600, body total ignored', order.totalAmount === 3600, `got ${order.totalAmount}`);
  check('order snapshots name, price and quantity',
    order.items.length === 2 &&
    order.items.some((i) => i.name === 'Mouse' && i.price === 800 && i.quantity === 2) &&
    order.items.some((i) => i.name === 'Keyboard' && i.price === 2000 && i.quantity === 1));
  check('new order starts Pending', order.status === 'Pending');

  // inventory reduced
  let body = await (await call('GET', `/api/products/${p1._id}`, undefined, admin.token)).json();
  check('Mouse stock reduced 10 -> 8', body.stock === 8, `got ${body.stock}`);
  body = await (await call('GET', `/api/products/${p2._id}`, undefined, admin.token)).json();
  check('Keyboard stock reduced 5 -> 4', body.stock === 4, `got ${body.stock}`);

  // cart cleared after checkout
  body = await (await call('GET', '/api/cart', undefined, cust1.token)).json();
  check('cart is empty after ordering', body.items.length === 0 && body.total === 0);

  // ordering more than stock fails and changes nothing
  await call('POST', '/api/cart', { productId: p2._id, quantity: 6 }, cust2.token);
  r = await call('POST', '/api/orders', undefined, cust2.token);
  check('over-stock order returns 409', r.status === 409, `got ${r.status}`);
  body = await (await call('GET', `/api/products/${p2._id}`, undefined, admin.token)).json();
  check('stock unchanged after failed order', body.stock === 4, `got ${body.stock}`);
  body = await (await call('GET', '/api/cart', undefined, cust2.token)).json();
  check('cart kept after failed order', body.items.length === 1 && body.items[0].quantity === 6);

  // multi-item failure rolls back earlier decrements in the same checkout
  await call('POST', '/api/cart', { productId: p1._id, quantity: 1 }, cust2.token);
  r = await call('POST', '/api/orders', undefined, cust2.token);
  check('mixed cart with one over-stock line returns 409', r.status === 409, `got ${r.status}`);
  body = await (await call('GET', `/api/products/${p1._id}`, undefined, admin.token)).json();
  check('earlier line rolled back, Mouse still 8', body.stock === 8, `got ${body.stock}`);
  body = await (await call('GET', '/api/orders', undefined, cust2.token)).json();
  check('no order created on failure', body.count === 0);

  // exact remaining stock can be ordered, then the product is sold out
  await call('POST', '/api/cart', { productId: p3._id, quantity: 3 }, cust1.token);
  r = await call('POST', '/api/orders', undefined, cust1.token);
  let cableOrder = await r.json();
  check('exact-stock order returns 201', r.status === 201, `got ${r.status}`);
  check('decimal total rounds cleanly (598.5)', cableOrder.totalAmount === 598.5, `got ${cableOrder.totalAmount}`);
  body = await (await call('GET', `/api/products/${p3._id}`, undefined, admin.token)).json();
  check('Cable sold out (stock 0)', body.stock === 0, `got ${body.stock}`);
  await call('POST', '/api/cart', { productId: p3._id, quantity: 1 }, cust1.token);
  r = await call('POST', '/api/orders', undefined, cust1.token);
  check('reordering sold-out product returns 409', r.status === 409, `got ${r.status}`);

  // deleted product in cart blocks checkout
  const p4 = await (await call('POST', '/api/products', { name: 'Webcam', price: 1500, category: 'Electronics', stock: 2 }, admin.token)).json();
  await call('POST', '/api/cart', { productId: p4._id, quantity: 1 }, cust2.token);
  await call('DELETE', `/api/products/${p4._id}`, undefined, admin.token);
  r = await call('POST', '/api/orders', undefined, cust2.token);
  check('order with deleted product returns 400', r.status === 400, `got ${r.status}`);

  // per-customer visibility
  body = await (await call('GET', '/api/orders', undefined, cust1.token)).json();
  check('customer sees own two orders', body.count === 2, `got ${body.count}`);
  body = await (await call('GET', '/api/orders', undefined, cust2.token)).json();
  check('other customer sees none of them', body.count === 0, `got ${body.count}`);
  body = await (await call('GET', '/api/orders', undefined, admin.token)).json();
  check('admin sees all orders', body.count === 2, `got ${body.count}`);
  body = await (await call('GET', '/api/orders/my-orders', undefined, cust1.token)).json();
  check('my-orders returns caller own orders', body.count === 2, `got ${body.count}`);
  body = await (await call('GET', '/api/orders/my-orders', undefined, cust2.token)).json();
  check('my-orders hides other customers orders', body.count === 0, `got ${body.count}`);
  r = await call('GET', '/api/orders/my-orders', undefined);
  check('my-orders requires a token (401)', r.status === 401);

  // order detail access rules
  r = await call('GET', `/api/orders/${order._id}`, undefined, cust1.token);
  check('owner can view order detail', r.status === 200);
  r = await call('GET', `/api/orders/${order._id}`, undefined, cust2.token);
  check('non-owner detail returns 403', r.status === 403);
  r = await call('GET', `/api/orders/${order._id}`, undefined, admin.token);
  check('admin can view any order', r.status === 200);
  r = await call('GET', '/api/orders/not-an-id', undefined, admin.token);
  check('invalid order id returns 400', r.status === 400);
  r = await call('GET', '/api/orders/0000000000000000000000ff', undefined, admin.token);
  check('unknown order id returns 404', r.status === 404);

  // status workflow
  r = await call('PATCH', `/api/orders/${order._id}/status`, { status: 'Shipped' }, admin.token);
  body = await r.json();
  check('admin sets status Shipped', r.status === 200 && body.status === 'Shipped', `got ${r.status}`);
  r = await call('PATCH', `/api/orders/${order._id}/status`, { status: 'shipped' }, admin.token);
  check('lowercase status returns 400', r.status === 400);
  r = await call('PATCH', `/api/orders/${order._id}/status`, { status: 'Banana' }, admin.token);
  check('unknown status returns 400', r.status === 400);
  r = await call('PATCH', `/api/orders/${order._id}/status`, {}, admin.token);
  check('missing status returns 400', r.status === 400);
  r = await call('PATCH', `/api/orders/${order._id}/status`, { status: 'Cancelled' }, cust1.token);
  check('customer cannot change status (403)', r.status === 403);
  r = await call('PATCH', `/api/orders/${order._id}/status`, { status: 'Cancelled' });
  check('anonymous cannot change status (401)', r.status === 401);
  r = await call('PATCH', '/api/orders/0000000000000000000000ff/status', { status: 'Shipped' }, admin.token);
  check('status on unknown order returns 404', r.status === 404);
  body = await (await call('GET', `/api/orders/${order._id}`, undefined, cust1.token)).json();
  check('status stayed Shipped after failed changes', body.status === 'Shipped', `got ${body.status}`);

  console.log(`\n${passed} passed, ${failed} failed`);
  await server.close();
  await testDb.stop();
  process.exit(failed ? 1 : 0);
}

run().catch(() => { console.error('Integration suite stopped. Check isolated test DB access and configuration.'); process.exit(1); });
