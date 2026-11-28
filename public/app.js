// Store frontend. Talks to this same server's JSON API with the JWT it
// receives at login/register; the token stays in localStorage.
const $ = (id) => document.getElementById(id);

const state = {
  token: localStorage.getItem('token') || null,
  user: JSON.parse(localStorage.getItem('user') || 'null'),
  editingProductId: null
};

const ORDER_STATUSES = ['Pending', 'Processing', 'Shipped', 'Delivered', 'Cancelled'];

function toast(message, isError = true) {
  const box = $('toast');
  box.textContent = message;
  box.className = isError ? 'error' : 'ok';
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => box.classList.add('hidden'), 4000);
}

async function api(method, path, body) {
  const res = await fetch(path, {
    method,
    headers: {
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(state.token ? { Authorization: `Bearer ${state.token}` } : {})
    },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  let data = null;
  try { data = await res.json(); } catch { data = null; }
  if (!res.ok) {
    if (res.status === 401 && state.token) logout();
    throw new Error((data && data.error) || `Request failed (${res.status})`);
  }
  return data;
}

function el(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

const money = (value) => `₹${Number(value).toFixed(2)}`;

// ---------- Auth ----------

function setSession(token, user) {
  state.token = token;
  state.user = user;
  localStorage.setItem('token', token);
  localStorage.setItem('user', JSON.stringify(user));
  renderShell();
}

function logout() {
  state.token = null;
  state.user = null;
  localStorage.removeItem('token');
  localStorage.removeItem('user');
  renderShell();
}

function renderShell() {
  const loggedIn = Boolean(state.token && state.user);
  $('auth-view').classList.toggle('hidden', loggedIn);
  $('app-view').classList.toggle('hidden', !loggedIn);
  $('userbar').classList.toggle('hidden', !loggedIn);
  if (loggedIn) {
    $('whoami').textContent = `${state.user.name} (${state.user.role})`;
    $('admin-tab-btn').classList.toggle('hidden', state.user.role !== 'admin');
    showTab('shop');
  }
}

$('login-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  try {
    const data = await api('POST', '/api/auth/login', {
      email: $('login-email').value,
      password: $('login-password').value
    });
    setSession(data.token, data.user);
  } catch (err) { toast(err.message); }
});

$('register-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  try {
    const data = await api('POST', '/api/auth/register', {
      name: $('reg-name').value,
      email: $('reg-email').value,
      password: $('reg-password').value
    });
    setSession(data.token, data.user);
    toast('Account created', false);
  } catch (err) { toast(err.message); }
});

$('logout-btn').addEventListener('click', logout);

// ---------- Tabs ----------

function showTab(name) {
  for (const button of document.querySelectorAll('.tab')) {
    button.classList.toggle('active', button.dataset.tab === name);
  }
  for (const panel of document.querySelectorAll('.tabpanel')) {
    panel.classList.toggle('hidden', panel.id !== `tab-${name}`);
  }
  if (name === 'shop') loadProducts();
  if (name === 'cart') loadCart();
  if (name === 'orders') loadMyOrders();
  if (name === 'admin') { loadAdminProducts(); loadAdminOrders(); }
}

for (const button of document.querySelectorAll('.tab')) {
  button.addEventListener('click', () => showTab(button.dataset.tab));
}

// ---------- Shop ----------

const knownCategories = new Set();

function refreshCategoryOptions() {
  const select = $('f-category');
  const selected = select.value;
  select.textContent = '';
  const all = el('option', 'All categories');
  all.value = '';
  select.append(all);
  for (const category of [...knownCategories].sort((a, b) => a.localeCompare(b))) {
    const option = el('option', category);
    option.value = category;
    select.append(option);
  }
  select.value = knownCategories.has(selected) ? selected : '';
}

async function loadProducts() {
  const params = new URLSearchParams();
  const search = $('f-search').value.trim();
  const category = $('f-category').value.trim();
  const min = $('f-min').value.trim();
  const max = $('f-max').value.trim();
  const sort = $('f-sort').value;
  if (search) params.set('search', search);
  if (category) params.set('category', category);
  if (min) params.set('minPrice', min);
  if (max) params.set('maxPrice', max);
  if (sort) params.set('sort', sort);
  try {
    const data = await api('GET', `/api/products${params.size ? `?${params}` : ''}`);
    for (const product of data.products) {
      if (product.category) knownCategories.add(product.category);
    }
    refreshCategoryOptions();
    const list = $('product-list');
    list.textContent = '';
    if (data.products.length === 0) {
      list.append(el('p', 'No products found.', 'hint'));
      return;
    }
    for (const product of data.products) {
      const card = el('div', undefined, 'card product');
      if (product.imageUrl) {
        const img = el('img');
        img.src = product.imageUrl;
        img.alt = product.name;
        card.append(img);
      }
      card.append(el('h3', product.name));
      card.append(el('p', product.description || '', 'desc'));
      card.append(el('p', `${money(product.price)} · ${product.category} · ${product.stock} in stock`));
      if (product.stock > 0) {
        const row = el('div', undefined, 'row');
        const qty = el('input');
        qty.type = 'number';
        qty.min = '1';
        qty.max = String(product.stock);
        qty.value = '1';
        const add = el('button', 'Add to cart');
        add.type = 'button';
        add.addEventListener('click', async () => {
          const quantity = Number(qty.value);
          if (!Number.isSafeInteger(quantity) || quantity < 1) return toast('Quantity must be a positive whole number');
          try {
            await api('POST', '/api/cart', { productId: product._id, quantity });
            toast(`Added ${product.name} to cart`, false);
          } catch (err) { toast(err.message); }
        });
        row.append(qty, add);
        card.append(row);
      } else {
        card.append(el('p', 'Out of stock', 'error-text'));
      }
      list.append(card);
    }
  } catch (err) { toast(err.message); }
}

$('filter-form').addEventListener('submit', (event) => { event.preventDefault(); loadProducts(); });
$('filter-toggle').addEventListener('click', () => {
  const panel = $('filter-panel');
  const opening = panel.classList.contains('hidden');
  panel.classList.toggle('hidden');
  $('filter-toggle').setAttribute('aria-expanded', String(opening));
});
$('f-sort').addEventListener('change', () => loadProducts());
$('filter-clear').addEventListener('click', () => {
  for (const id of ['f-search', 'f-min', 'f-max']) $(id).value = '';
  $('f-category').value = '';
  $('f-sort').value = '';
  loadProducts();
});

// ---------- Cart ----------

async function loadCart() {
  try {
    const data = await api('GET', '/api/cart');
    const list = $('cart-list');
    const summary = $('cart-summary');
    list.textContent = '';
    summary.textContent = '';
    if (data.items.length === 0) {
      list.append(el('p', 'Your cart is empty.', 'hint'));
      return;
    }
    for (const item of data.items) {
      const card = el('div', undefined, 'card row');
      card.append(el('span', `${item.name} — ${money(item.price)} × `));
      const qty = el('input');
      qty.type = 'number';
      qty.min = '1';
      qty.value = String(item.quantity);
      qty.addEventListener('change', async () => {
        const quantity = Number(qty.value);
        if (!Number.isSafeInteger(quantity) || quantity < 1) return toast('Quantity must be a positive whole number');
        try {
          await api('PATCH', `/api/cart/${item.itemId}`, { quantity });
          loadCart();
        } catch (err) { toast(err.message); }
      });
      const remove = el('button', 'Remove');
      remove.type = 'button';
      remove.addEventListener('click', async () => {
        try {
          await api('DELETE', `/api/cart/${item.itemId}`);
          loadCart();
        } catch (err) { toast(err.message); }
      });
      card.append(qty, el('span', ` = ${money(item.lineTotal)}`), remove);
      list.append(card);
    }
    summary.append(el('h3', `Total: ${money(data.total)}`));
    const order = el('button', 'Place order');
    order.type = 'button';
    order.addEventListener('click', async () => {
      try {
        await api('POST', '/api/orders');
        toast('Order placed', false);
        showTab('orders');
      } catch (err) {
        toast(err.message);
        loadCart();
      }
    });
    summary.append(order);
  } catch (err) { toast(err.message); }
}

// ---------- Orders ----------

function orderCard(order, adminView) {
  const card = el('div', undefined, 'card');
  card.append(el('h3', `Order ${order._id.slice(-6)} — ${money(order.totalAmount)}`));
  card.append(el('p', `Placed ${new Date(order.createdAt).toLocaleString()}`, 'hint'));
  const lines = el('ul');
  for (const item of order.items) {
    lines.append(el('li', `${item.name} × ${item.quantity} @ ${money(item.price)}`));
  }
  card.append(lines);
  if (adminView) {
    const row = el('div', undefined, 'row');
    const select = el('select');
    for (const status of ORDER_STATUSES) {
      const option = el('option', status);
      option.value = status;
      if (status === order.status) option.selected = true;
      select.append(option);
    }
    const save = el('button', 'Update status');
    save.type = 'button';
    save.addEventListener('click', async () => {
      try {
        await api('PATCH', `/api/orders/${order._id}/status`, { status: select.value });
        toast('Status updated', false);
      } catch (err) { toast(err.message); }
    });
    row.append(el('span', `Customer: ${order.customer}`), select, save);
    card.append(row);
  } else {
    card.append(el('p', `Status: ${order.status}`));
  }
  return card;
}

async function loadMyOrders() {
  try {
    const data = await api('GET', '/api/orders/my-orders');
    const list = $('order-list');
    list.textContent = '';
    if (data.orders.length === 0) {
      list.append(el('p', 'No orders yet.', 'hint'));
      return;
    }
    for (const order of data.orders) list.append(orderCard(order, false));
  } catch (err) { toast(err.message); }
}

// ---------- Admin ----------

async function loadAdminProducts() {
  try {
    const data = await api('GET', '/api/products');
    const list = $('admin-products');
    list.textContent = '';
    for (const product of data.products) {
      const card = el('div', undefined, 'card row');
      card.append(el('span', `${product.name} — ${money(product.price)} · stock ${product.stock}`));
      const edit = el('button', 'Edit');
      edit.type = 'button';
      edit.addEventListener('click', () => {
        state.editingProductId = product._id;
        $('product-form-title').textContent = `Edit ${product.name}`;
        $('p-name').value = product.name;
        $('p-category').value = product.category;
        $('p-price').value = product.price;
        $('p-stock').value = product.stock;
        $('p-image').value = product.imageUrl || '';
        $('p-desc').value = product.description || '';
        $('p-cancel').classList.remove('hidden');
      });
      const del = el('button', 'Delete');
      del.type = 'button';
      del.addEventListener('click', async () => {
        try {
          await api('DELETE', `/api/products/${product._id}`);
          toast('Product deleted', false);
          loadAdminProducts();
        } catch (err) { toast(err.message); }
      });
      card.append(edit, del);
      list.append(card);
    }
  } catch (err) { toast(err.message); }
}

function resetProductForm() {
  state.editingProductId = null;
  $('product-form-title').textContent = 'Add product';
  $('product-form').reset();
  $('p-cancel').classList.add('hidden');
}

$('p-cancel').addEventListener('click', resetProductForm);

$('product-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const price = Number($('p-price').value);
  const stockRaw = $('p-stock').value.trim();
  const stock = stockRaw === '' ? undefined : Number(stockRaw);
  if (!Number.isFinite(price) || price < 0) return toast('Price must be a non-negative number');
  if (stock !== undefined && (!Number.isSafeInteger(stock) || stock < 0)) return toast('Stock must be a non-negative whole number');
  const body = {
    name: $('p-name').value.trim(),
    category: $('p-category').value.trim(),
    price,
    stock,
    imageUrl: $('p-image').value.trim(),
    description: $('p-desc').value.trim()
  };
  try {
    if (state.editingProductId) {
      await api('PUT', `/api/products/${state.editingProductId}`, body);
      toast('Product updated', false);
    } else {
      await api('POST', '/api/products', body);
      toast('Product added', false);
    }
    resetProductForm();
    loadAdminProducts();
  } catch (err) { toast(err.message); }
});

async function loadAdminOrders() {
  try {
    const data = await api('GET', '/api/orders');
    const list = $('admin-orders');
    list.textContent = '';
    if (data.orders.length === 0) {
      list.append(el('p', 'No orders yet.', 'hint'));
      return;
    }
    for (const order of data.orders) list.append(orderCard(order, true));
  } catch (err) { toast(err.message); }
}

renderShell();
