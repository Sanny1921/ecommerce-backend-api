require('dotenv').config();
const express = require('express');
const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');

const app = express();
app.use(express.json());
// Static storefront (login/register, shop, cart, orders, admin) served by
// the same server as the JSON API.
app.use(express.static(require('path').join(__dirname, 'public')));

const PORT = process.env.PORT || 5000;
const JWT_SECRET = process.env.JWT_SECRET;
if (typeof JWT_SECRET !== 'string' || JWT_SECRET.length < 32 ||
    ['dev-secret-change-me', 'change-this-to-a-long-random-string'].includes(JWT_SECRET)) {
  throw new Error('Set JWT_SECRET to a private random value of at least 32 characters');
}

const validPrice = value => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= Number.MAX_SAFE_INTEGER;
const validStock = value => Number.isSafeInteger(value) && value >= 0;
const validQuantity = value => Number.isSafeInteger(value) && value >= 1;
const escapeRegex = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// ---------- Models ----------

const userSchema = new mongoose.Schema({
  name: { type: String, required: true, trim: true },
  email: { type: String, required: true, unique: true, lowercase: true, trim: true },
  password: { type: String, required: true },
  role: { type: String, enum: ['customer', 'admin'], default: 'customer' }
}, { timestamps: true });

const productSchema = new mongoose.Schema({
  name: { type: String, required: true, trim: true },
  description: { type: String, default: '' },
  price: { type: Number, required: true, min: 0 },
  category: { type: String, required: true, trim: true },
  stock: { type: Number, required: true, min: 0, default: 0 },
  imageUrl: { type: String, default: '' }
}, { timestamps: true });

const cartSchema = new mongoose.Schema({
  user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, unique: true },
  items: [{
    product: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', required: true },
    quantity: { type: Number, required: true, min: 1, default: 1 }
  }]
}, { timestamps: true });

const orderSchema = new mongoose.Schema({
  customer: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  items: [{
    product: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', required: true },
    name: String,
    price: Number,
    quantity: { type: Number, required: true, min: 1 }
  }],
  totalAmount: { type: Number, required: true, min: 0 },
  status: {
    type: String,
    enum: ['Pending', 'Processing', 'Shipped', 'Delivered', 'Cancelled'],
    default: 'Pending'
  }
}, { timestamps: true });

const User = mongoose.model('User', userSchema);
const Product = mongoose.model('Product', productSchema);
const Cart = mongoose.model('Cart', cartSchema);
const Order = mongoose.model('Order', orderSchema);

// ---------- Auth middleware ----------

function authRequired(req, res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  if (!token) return res.status(401).json({ error: 'Authentication token required' });
  try {
    const decoded = jwt.verify(token, JWT_SECRET);
    req.user = decoded; // { id, role }
    next();
  } catch (err) {
    return res.status(401).json({ error: 'Invalid or expired token' });
  }
}

function adminOnly(req, res, next) {
  if (req.user.role !== 'admin') return res.status(403).json({ error: 'Admin access required' });
  next();
}

// ---------- Auth routes ----------

// Public registration ALWAYS creates a customer. The role field is ignored
// on purpose: nobody can self-select admin. The single admin account is
// bootstrapped from ADMIN_EMAIL / ADMIN_PASSWORD env vars at startup.
app.post('/api/auth/register', async (req, res) => {
  try {
    const { name, email, password } = req.body;
    if (typeof name !== 'string' || !name.trim() || typeof email !== 'string' || !email.trim() || typeof password !== 'string') {
      return res.status(400).json({ error: 'Name, email and password are required' });
    }
    if (password.length < 6 || Buffer.byteLength(password, 'utf8') > 72) {
      return res.status(400).json({ error: 'Password must be at least 6 characters and at most 72 bytes' });
    }
    const existing = await User.findOne({ email: email.trim().toLowerCase() });
    if (existing) return res.status(409).json({ error: 'Email already registered' });

    const hashed = await bcrypt.hash(password, 10);
    const user = await User.create({
      name,
      email,
      password: hashed,
      role: 'customer'
    });
    const token = jwt.sign({ id: user._id, role: user.role }, JWT_SECRET, { expiresIn: '7d' });
    res.status(201).json({
      token,
      user: { id: user._id, name: user.name, email: user.email, role: user.role }
    });
  } catch (err) {
    if (err.code === 11000) return res.status(409).json({ error: 'Email already registered' });
    res.status(500).json({ error: 'Registration failed' });
  }
});

app.post('/api/auth/login', async (req, res) => {
  try {
    const { email, password } = req.body;
    if (typeof email !== 'string' || !email.trim() || typeof password !== 'string' || !password || Buffer.byteLength(password, 'utf8') > 72) {
      return res.status(400).json({ error: 'Email and password are required' });
    }
    const user = await User.findOne({ email: email.trim().toLowerCase() });
    if (!user) return res.status(401).json({ error: 'Invalid email or password' });

    const match = await bcrypt.compare(password, user.password);
    if (!match) return res.status(401).json({ error: 'Invalid email or password' });

    const token = jwt.sign({ id: user._id, role: user.role }, JWT_SECRET, { expiresIn: '7d' });
    res.json({
      token,
      user: { id: user._id, name: user.name, email: user.email, role: user.role }
    });
  } catch (err) {
    res.status(500).json({ error: 'Login failed' });
  }
});

// ---------- Product routes ----------

// Create product (admin only)
app.post('/api/products', authRequired, adminOnly, async (req, res) => {
  try {
    const { name, description, price, category, stock, imageUrl } = req.body;
    if (!name || price === undefined || !category) {
      return res.status(400).json({ error: 'Name, price and category are required' });
    }
    if (!validPrice(price)) {
      return res.status(400).json({ error: 'Price must be a non-negative number' });
    }
    if (stock !== undefined && !validStock(stock)) {
      return res.status(400).json({ error: 'Stock must be a non-negative safe integer' });
    }
    const product = await Product.create({
      name, description, price, category,
      stock: stock === undefined ? 0 : stock,
      imageUrl
    });
    res.status(201).json(product);
  } catch (err) {
    if (err.name === 'ValidationError') return res.status(400).json({ error: err.message });
    res.status(500).json({ error: 'Failed to create product' });
  }
});

// List products with search + category filter + price range (public to logged-in users)
app.get('/api/products', authRequired, async (req, res) => {
  try {
    const { search, category, minPrice, maxPrice, sort } = req.query;
    for (const value of [search, category, minPrice, maxPrice, sort]) {
      if (value !== undefined && typeof value !== 'string') return res.status(400).json({ error: 'Filters must be single text values' });
    }
    if ((search && search.length > 200) || (category && category.length > 100)) {
      return res.status(400).json({ error: 'Search or category is too long' });
    }
    const filter = {};
    if (search) filter.name = { $regex: escapeRegex(search), $options: 'i' };
    if (category) filter.category = { $regex: `^${escapeRegex(category)}$`, $options: 'i' };
    if (minPrice !== undefined || maxPrice !== undefined) {
      filter.price = {};
      const decimal = /^(?:\d+(?:\.\d*)?|\.\d+)$/;
      for (const value of [minPrice, maxPrice]) {
        if (value !== undefined && (!decimal.test(value) || !validPrice(Number(value)))) {
          return res.status(400).json({ error: 'Price bounds must be finite non-negative decimal numbers' });
        }
      }
      if (minPrice !== undefined) filter.price.$gte = Number(minPrice);
      if (maxPrice !== undefined) filter.price.$lte = Number(maxPrice);
      if (minPrice !== undefined && maxPrice !== undefined && Number(minPrice) > Number(maxPrice)) {
        return res.status(400).json({ error: 'minPrice cannot exceed maxPrice' });
      }
    }
    const sortOrders = {
      'price-asc': { price: 1, createdAt: -1 },
      'price-desc': { price: -1, createdAt: -1 },
      'name-asc': { name: 1, createdAt: -1 },
    };
    let orderBy = { createdAt: -1 };
    if (sort !== undefined && sort !== '') {
      if (!Object.hasOwn(sortOrders, sort)) return res.status(400).json({ error: 'Sort must be one of price-asc, price-desc, name-asc' });
      orderBy = sortOrders[sort];
    }
    const products = await Product.find(filter).sort(orderBy);
    res.json({ count: products.length, products });
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch products' });
  }
});

// Product details
app.get('/api/products/:id', authRequired, async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(400).json({ error: 'Invalid product ID' });
    }
    const product = await Product.findById(req.params.id);
    if (!product) return res.status(404).json({ error: 'Product not found' });
    res.json(product);
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch product' });
  }
});

// Update product (admin only)
app.put('/api/products/:id', authRequired, adminOnly, async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(400).json({ error: 'Invalid product ID' });
    }
    const allowed = ['name', 'description', 'price', 'category', 'stock', 'imageUrl'];
    const updates = {};
    for (const key of allowed) {
      if (req.body[key] !== undefined) updates[key] = req.body[key];
    }
    if (updates.price !== undefined && !validPrice(updates.price)) {
      return res.status(400).json({ error: 'Price must be a non-negative number' });
    }
    if (updates.stock !== undefined && !validStock(updates.stock)) {
      return res.status(400).json({ error: 'Stock must be a non-negative number' });
    }
    const product = await Product.findByIdAndUpdate(req.params.id, updates, {
      new: true, runValidators: true
    });
    if (!product) return res.status(404).json({ error: 'Product not found' });
    res.json(product);
  } catch (err) {
    if (err.name === 'ValidationError') return res.status(400).json({ error: err.message });
    res.status(500).json({ error: 'Failed to update product' });
  }
});

// Delete product (admin only)
app.delete('/api/products/:id', authRequired, adminOnly, async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(400).json({ error: 'Invalid product ID' });
    }
    const product = await Product.findByIdAndDelete(req.params.id);
    if (!product) return res.status(404).json({ error: 'Product not found' });
    res.json({ message: 'Product deleted', id: product._id });
  } catch (err) {
    res.status(500).json({ error: 'Failed to delete product' });
  }
});

// ---------- Cart routes ----------

// Add product to cart (or bump quantity if already there)
app.post('/api/cart', authRequired, async (req, res) => {
  try {
    const { productId, quantity } = req.body;
    if (!productId || !mongoose.isValidObjectId(productId)) {
      return res.status(400).json({ error: 'A valid productId is required' });
    }
    const qty = quantity === undefined ? 1 : quantity;
    if (!validQuantity(qty)) {
      return res.status(400).json({ error: 'Quantity must be a positive integer' });
    }
    const product = await Product.findById(productId);
    if (!product) return res.status(404).json({ error: 'Product not found' });

    let cart = await Cart.findOne({ user: req.user.id });
    if (!cart) cart = new Cart({ user: req.user.id, items: [] });
    const item = cart.items.find((i) => i.product.toString() === productId);
    if (item) {
      if (!validQuantity(item.quantity + qty)) return res.status(400).json({ error: 'Quantity is too large' });
      item.quantity += qty;
    }
    else cart.items.push({ product: productId, quantity: qty });
    await cart.save();
    res.status(201).json({ message: 'Added to cart', itemCount: cart.items.length });
  } catch (err) {
    res.status(500).json({ error: 'Failed to add to cart' });
  }
});

// View cart with server-side total
app.get('/api/cart', authRequired, async (req, res) => {
  try {
    const cart = await Cart.findOne({ user: req.user.id }).populate('items.product');
    if (!cart) return res.json({ items: [], total: 0 });
    const items = cart.items
      .filter((i) => i.product) // drop rows whose product was deleted
      .map((i) => ({
        itemId: i._id,
        product: i.product._id,
        name: i.product.name,
        price: i.product.price,
        quantity: i.quantity,
        lineTotal: i.product.price * i.quantity
      }));
    const total = items.reduce((sum, i) => sum + i.lineTotal, 0);
    res.json({ items, total });
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch cart' });
  }
});

// Change quantity of a cart item
app.patch('/api/cart/:itemId', authRequired, async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.itemId)) return res.status(400).json({ error: 'Invalid cart item ID' });
    const qty = req.body.quantity;
    if (!validQuantity(qty)) {
      return res.status(400).json({ error: 'Quantity must be a positive integer' });
    }
    const cart = await Cart.findOne({ user: req.user.id });
    if (!cart) return res.status(404).json({ error: 'Cart not found' });
    const item = cart.items.id(req.params.itemId);
    if (!item) return res.status(404).json({ error: 'Cart item not found' });
    item.quantity = qty;
    await cart.save();
    res.json({ message: 'Quantity updated', itemId: item._id, quantity: item.quantity });
  } catch (err) {
    res.status(500).json({ error: 'Failed to update cart item' });
  }
});

// Remove an item from the cart
app.delete('/api/cart/:itemId', authRequired, async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.itemId)) return res.status(400).json({ error: 'Invalid cart item ID' });
    const cart = await Cart.findOne({ user: req.user.id });
    if (!cart) return res.status(404).json({ error: 'Cart not found' });
    const item = cart.items.id(req.params.itemId);
    if (!item) return res.status(404).json({ error: 'Cart item not found' });
    item.deleteOne();
    await cart.save();
    res.json({ message: 'Item removed from cart' });
  } catch (err) {
    res.status(500).json({ error: 'Failed to remove cart item' });
  }
});

// ---------- Order routes ----------

const ORDER_STATUSES = ['Pending', 'Processing', 'Shipped', 'Delivered', 'Cancelled'];

// Place an order from the caller's own cart. Prices and totals always come
// from the database, never from the request body. Stock is decremented with
// conditional updates so two checkouts cannot oversell the same product; if
// any line fails, earlier decrements for this checkout are restored.
app.post('/api/orders', authRequired, async (req, res) => {
  try {
    const cart = await Cart.findOne({ user: req.user.id }).populate('items.product');
    if (!cart || cart.items.length === 0) {
      return res.status(400).json({ error: 'Cart is empty' });
    }
    if (cart.items.some((i) => !i.product)) {
      return res.status(400).json({ error: 'A product in your cart is no longer available' });
    }
    for (const item of cart.items) {
      if (item.product.stock < item.quantity) {
        return res.status(409).json({ error: `Insufficient stock for ${item.product.name}` });
      }
    }
    const decremented = [];
    for (const item of cart.items) {
      const result = await Product.updateOne(
        { _id: item.product._id, stock: { $gte: item.quantity } },
        { $inc: { stock: -item.quantity } }
      );
      if (result.modifiedCount !== 1) {
        for (const done of decremented) {
          await Product.updateOne({ _id: done.id }, { $inc: { stock: done.quantity } });
        }
        return res.status(409).json({ error: `Insufficient stock for ${item.product.name}` });
      }
      decremented.push({ id: item.product._id, quantity: item.quantity });
    }
    const items = cart.items.map((i) => ({
      product: i.product._id,
      name: i.product.name,
      price: i.product.price,
      quantity: i.quantity
    }));
    const totalAmount = Math.round(items.reduce((sum, i) => sum + i.price * i.quantity, 0) * 100) / 100;
    const order = await Order.create({ customer: req.user.id, items, totalAmount });
    cart.items = [];
    await cart.save();
    res.status(201).json(order);
  } catch (err) {
    res.status(500).json({ error: 'Failed to place order' });
  }
});

// List orders: customers see only their own, admins see all.
app.get('/api/orders', authRequired, async (req, res) => {
  try {
    const filter = req.user.role === 'admin' ? {} : { customer: req.user.id };
    const orders = await Order.find(filter).sort({ createdAt: -1 });
    res.json({ count: orders.length, orders });
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch orders' });
  }
});

// The caller's own orders (spec route; registered before /:id).
app.get('/api/orders/my-orders', authRequired, async (req, res) => {
  try {
    const orders = await Order.find({ customer: req.user.id }).sort({ createdAt: -1 });
    res.json({ count: orders.length, orders });
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch orders' });
  }
});

// Order detail: owner or admin only.
app.get('/api/orders/:id', authRequired, async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(400).json({ error: 'Invalid order ID' });
    }
    const order = await Order.findById(req.params.id);
    if (!order) return res.status(404).json({ error: 'Order not found' });
    if (req.user.role !== 'admin' && order.customer.toString() !== req.user.id) {
      return res.status(403).json({ error: 'You can only view your own orders' });
    }
    res.json(order);
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch order' });
  }
});

// Change order status (admin only), one of the fixed workflow values.
app.patch('/api/orders/:id/status', authRequired, adminOnly, async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(400).json({ error: 'Invalid order ID' });
    }
    const { status } = req.body;
    if (typeof status !== 'string' || !ORDER_STATUSES.includes(status)) {
      return res.status(400).json({ error: `Status must be one of: ${ORDER_STATUSES.join(', ')}` });
    }
    const order = await Order.findById(req.params.id);
    if (!order) return res.status(404).json({ error: 'Order not found' });
    order.status = status;
    await order.save();
    res.json(order);
  } catch (err) {
    res.status(500).json({ error: 'Failed to update order status' });
  }
});

// ---------- Health ----------

app.get('/health', (req, res) => {
  res.json({ status: 'ok', service: 'ecommerce-backend-api' });
});

// ---------- Admin bootstrap ----------

// Controlled admin creation: exactly one admin, from env, never via the API.
async function bootstrapAdmin() {
  const email = (process.env.ADMIN_EMAIL || '').trim().toLowerCase();
  const password = process.env.ADMIN_PASSWORD;
  if (!email && !password) return;
  if (!email || typeof password !== 'string' || password.length < 6 || Buffer.byteLength(password, 'utf8') > 72) {
    throw new Error('Admin bootstrap needs both email and a password of 6 characters to 72 bytes');
  }
  const existing = await User.findOne({ email });
  if (existing) {
    if (existing.role !== 'admin') {
      throw new Error('Admin email is already registered to a customer; use a separate unregistered admin email');
    }
    if (!await bcrypt.compare(password, existing.password)) {
      throw new Error('Configured admin password does not match the existing admin account');
    }
    return;
  }
  const hashed = await bcrypt.hash(password, 10);
  await User.create({ name: 'Store Admin', email, password: hashed, role: 'admin' });
  console.log('Admin account bootstrapped');
}

// ---------- Start ----------

async function start() {
  const mongoUri = process.env.MONGO_URI;
  if (!mongoUri) {
    console.error('MONGO_URI is not set. Copy .env.example to .env and fill it in.');
    process.exit(1);
  }
  await mongoose.connect(mongoUri);
  await bootstrapAdmin();
  app.listen(PORT, () => console.log(`E-Commerce Backend API running on port ${PORT}`));
}

if (require.main === module) {
  start().catch((err) => {
    console.error('Failed to start server:', err.message);
    process.exit(1);
  });
}

module.exports = { app, User, Product, Cart, Order, bootstrapAdmin };
