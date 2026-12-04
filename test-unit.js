// Database-free regressions. Model methods are stubs; these do not prove DB integration.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
process.env.JWT_SECRET = 'unit-test-only-not-a-real-secret-123456789';
const { app, User, Product, bootstrapAdmin } = require('./index');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
let server, base;
before(async () => {
  await new Promise(resolve => { server = app.listen(0, '127.0.0.1', resolve); });
  base = `http://127.0.0.1:${server.address().port}`;
});
const token = role => jwt.sign({id:'000000000000000000000001',role}, process.env.JWT_SECRET);
const request = (method, path, body, role = 'admin') => fetch(base + path, {
  method, headers:{'Content-Type':'application/json',Authorization:`Bearer ${token(role)}`},
  body:body === undefined ? undefined : JSON.stringify(body)
});
after(() => new Promise(resolve => server.close(resolve)));

test('JWT configuration refuses missing, short and placeholder values', () => {
  for (const value of ['', 'short', 'change-this-to-a-long-random-string']) {
    const child = spawnSync(process.execPath, ['-e', "require('./index')"], {
      cwd:__dirname, env:{...process.env,JWT_SECRET:value,DOTENV_CONFIG_PATH:'/nonexistent'}, stdio:'ignore'
    });
    assert.notEqual(child.status, 0);
  }
});

test('bootstrap never promotes an existing customer or changes its password', async () => {
  process.env.ADMIN_EMAIL = 'reserved@example.test'; process.env.ADMIN_PASSWORD = 'fixture-admin';
  const original = User.findOne;
  const customer = { role:'customer',password:'unchanged',save:()=>{throw Error('must not save');} };
  User.findOne = async () => customer;
  try { await assert.rejects(bootstrapAdmin(), /already registered to a customer/); assert.equal(customer.role,'customer'); assert.equal(customer.password,'unchanged'); }
  finally { User.findOne = original; }
});

test('bootstrap validates existing admin credentials without overwriting them', async () => {
  const original = User.findOne;
  const admin = { role:'admin',password:await bcrypt.hash('fixture-admin',4),save:()=>{throw Error('must not save');} };
  User.findOne = async () => admin;
  try {
    await bootstrapAdmin();
    process.env.ADMIN_PASSWORD = 'wrong-fixture';
    await assert.rejects(bootstrapAdmin(), /does not match/);
  } finally {User.findOne = original; delete process.env.ADMIN_EMAIL; delete process.env.ADMIN_PASSWORD;}
});

test('frontend static assets are served without a database', async () => {
  const home = await fetch(base + '/');
  assert.equal(home.status, 200);
  assert.match(home.headers.get('content-type'), /text\/html/);
  assert.match(await home.text(), /E-Commerce Store/);
  for (const asset of ['/app.js', '/styles.css']) {
    const res = await fetch(base + asset);
    assert.equal(res.status, 200, asset);
  }
});

test('product and cart numeric bodies reject coercion, fractions and overflow before DB access', async () => {
  for (const stock of ['2', 1.5, -1, 1e30, true]) {
    assert.equal((await request('POST','/api/products',{name:'Sample',category:'Test',price:10,stock})).status,400);
  }
  for (const price of ['2', -1, 1e30, true, null]) {
    assert.equal((await request('POST','/api/products',{name:'Sample',category:'Test',price})).status,400);
  }
  for (const quantity of ['2', 1.5, -1, 0, 1e30, true, null]) {
    assert.equal((await request('POST','/api/cart',{productId:'000000000000000000000002',quantity},'customer')).status,400);
  }
});

test('price range rejects empty, infinite, repeated, negative and reversed bounds before DB access', async () => {
  for (const query of ['minPrice=','minPrice=Infinity','minPrice=-1','minPrice=0x10','minPrice=2&minPrice=3','minPrice=5&maxPrice=2']) {
    assert.equal((await request('GET','/api/products?'+query)).status,400);
  }
});

test('search and category are escaped literal regular expressions', async () => {
  const original = Product.find; let filter;
  Product.find = value => {filter=value;return {sort:async()=>[]};};
  try {
    const text = '(a+)+$[.*';
    assert.equal((await request('GET','/api/products?search='+encodeURIComponent(text)+'&category='+encodeURIComponent(text))).status,200);
    assert.equal(new RegExp(filter.name.$regex).test(text),true);
    assert.equal(new RegExp(filter.category.$regex).test(text+'other'),false);
    assert.equal(new RegExp(filter.category.$regex).test(text),true);
  } finally {Product.find=original;}
});

test('invalid cart item IDs fail before DB access', async () => {
  assert.equal((await request('DELETE','/api/cart/not-an-id',undefined,'customer')).status,400);
  assert.equal((await request('PATCH','/api/cart/not-an-id',{quantity:1},'customer')).status,400);
});

test('product sort accepts only known orders and passes the matching sort to the query', async () => {
  const original = Product.find; let order;
  Product.find = () => ({sort:async value => {order=value;return [];}});
  try {
    assert.equal((await request('GET','/api/products?sort=price-asc')).status,200);
    assert.deepEqual(order,{price:1,createdAt:-1});
    assert.equal((await request('GET','/api/products?sort=price-desc')).status,200);
    assert.deepEqual(order,{price:-1,createdAt:-1});
    assert.equal((await request('GET','/api/products?sort=name-asc')).status,200);
    assert.deepEqual(order,{name:1,createdAt:-1});
    assert.equal((await request('GET','/api/products')).status,200);
    assert.deepEqual(order,{createdAt:-1});
    for (const bad of ['sort=bogus','sort=constructor','sort=price-asc&sort=name-asc']) {
      assert.equal((await request('GET','/api/products?'+bad)).status,400);
    }
  } finally {Product.find=original;}
});

test('order status updates are admin-only and reject bad IDs and statuses before DB access', async () => {
  const id = '000000000000000000000003';
  assert.equal((await request('PATCH','/api/orders/'+id+'/status',{status:'Shipped'},'customer')).status,403);
  assert.equal((await request('PATCH','/api/orders/not-an-id/status',{status:'Shipped'})).status,400);
  for (const status of ['Shipping', '', 'pending', 5, null, ['Shipped'], {}]) {
    assert.equal((await request('PATCH','/api/orders/'+id+'/status',{status})).status,400);
  }
  assert.equal((await request('PATCH','/api/orders/'+id+'/status',{})).status,400);
});
