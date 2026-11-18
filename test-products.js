// Real endpoint test: products CRUD, role enforcement, search and filters
// over actual HTTP against the app on in-memory MongoDB.
const { MongoMemoryServer } = require('mongodb-memory-server');
const mongoose = require('mongoose');

async function run() {
  const mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());

  const { app } = require('./index');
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

  // users: admin comes ONLY from env bootstrap (never from the register API)
  process.env.ADMIN_EMAIL = 'a@t.com';
  process.env.ADMIN_PASSWORD = 'admin123';
  await (require('./index').bootstrapAdmin)();
  const admin = await (await call('POST', '/api/auth/login', { email: 'a@t.com', password: 'admin123' })).json();
  const cust = await (await call('POST', '/api/auth/register', { name: 'C', email: 'c@t.com', password: 'secret123' })).json();

  // create product without token / as customer
  let r = await call('POST', '/api/products', { name: 'X', price: 1, category: 'c' });
  check('create product without token returns 401', r.status === 401);
  r = await call('POST', '/api/products', { name: 'X', price: 1, category: 'c' }, cust.token);
  check('create product as customer returns 403', r.status === 403);

  // admin creates products
  const p1 = await (await call('POST', '/api/products', { name: 'Wireless Mouse', description: 'Ergonomic', price: 799, category: 'Electronics', stock: 25, imageUrl: 'https://img/mouse.png' }, admin.token)).json();
  check('admin creates product (201, has id)', !!p1._id);
  await call('POST', '/api/products', { name: 'Mechanical Keyboard', price: 2499, category: 'Electronics', stock: 10 }, admin.token);
  await call('POST', '/api/products', { name: 'Cotton T-Shirt', price: 499, category: 'Clothing', stock: 50 }, admin.token);
  r = await call('POST', '/api/products', { name: 'Bad' }, admin.token);
  check('create product missing price/category returns 400', r.status === 400);

  // list
  let list = await (await call('GET', '/api/products', undefined, cust.token)).json();
  check('customer lists products (3)', list.count === 3);

  // search
  list = await (await call('GET', '/api/products?search=mouse', undefined, cust.token)).json();
  check('search "mouse" finds 1', list.count === 1 && list.products[0].name === 'Wireless Mouse');

  // category filter (case-insensitive)
  list = await (await call('GET', '/api/products?category=electronics', undefined, cust.token)).json();
  check('category filter finds 2', list.count === 2);

  // price range
  list = await (await call('GET', '/api/products?minPrice=500&maxPrice=1000', undefined, cust.token)).json();
  check('price range 500-1000 finds 1', list.count === 1 && list.products[0].price === 799);

  // detail
  r = await call('GET', `/api/products/${p1._id}`, undefined, cust.token);
  check('product detail returns the product', r.status === 200);
  r = await call('GET', '/api/products/123', undefined, cust.token);
  check('invalid product id returns 400', r.status === 400);
  r = await call('GET', `/api/products/${new mongoose.Types.ObjectId()}`, undefined, cust.token);
  check('missing product returns 404', r.status === 404);

  // update as customer (blocked) and as admin
  r = await call('PUT', `/api/products/${p1._id}`, { price: 699 }, cust.token);
  check('update as customer returns 403', r.status === 403);
  const upd = await (await call('PUT', `/api/products/${p1._id}`, { price: 699, stock: 20 }, admin.token)).json();
  check('admin updates price and stock', upd.price === 699 && upd.stock === 20);

  // delete as admin
  r = await call('DELETE', `/api/products/${p1._id}`, undefined, admin.token);
  check('admin deletes product', r.status === 200);
  list = await (await call('GET', '/api/products', undefined, cust.token)).json();
  check('list now has 2 products', list.count === 2);

  console.log(`\n${passed} passed, ${failed} failed`);
  await server.close();
  await mongoose.disconnect();
  await mongod.stop();
  process.exit(failed ? 1 : 0);
}

run().catch(err => { console.error(err); process.exit(1); });
