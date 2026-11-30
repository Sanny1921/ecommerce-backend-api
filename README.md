# E-Commerce Backend API

CSP201 Assignment 2. Backend only: Express, Mongoose, bcrypt and JWT.

## Current state

Implements the full assignment scope, integration-tested: secure customer registration/login, controlled admin bootstrap, product CRUD/search/category/price filtering, per-user cart add/view/update/remove with server-computed totals, and order management: checkout from the cart with stock verification and atomic inventory reduction (failed multi-item checkouts roll back), server-computed totals with item snapshots, per-customer order history and admin-managed status (`Pending`, `Processing`, `Shipped`, `Delivered`, `Cancelled`).

A browser storefront is included: `public/` is served by the same Express app and covers login/register, product browsing with search and filters, cart management, checkout, order history, and an admin panel for product CRUD and order status. It is plain HTML/CSS/JavaScript with no build step and no extra dependencies.

## Setup

Requires Node.js 22+ and a MongoDB database.

1. Run `npm ci`.
2. Copy `.env.example` to `.env` and configure `MONGO_URI`.
3. Set `JWT_SECRET` to a private random value of at least 32 characters. No default secret is accepted.
4. Optional admin: configure both `ADMIN_EMAIL` and `ADMIN_PASSWORD` before the first start. Use an unregistered email. An existing customer is never promoted by bootstrap. An existing admin must match the configured password; startup does not silently reset it.
5. Run `npm start`. `GET /health` checks the HTTP service. Open `http://localhost:5000/` for the storefront; the JSON API lives under `/api/...`.

Never commit `.env`, credentials or tokens.

## Current endpoints

| Method | Path | Purpose | Access |
|---|---|---|---|
| POST | `/api/auth/register` | Create customer, return JWT | Public |
| POST | `/api/auth/login` | Log in, return JWT | Public |
| POST | `/api/products` | Create product | Admin |
| GET | `/api/products` | List/search/filter | Authenticated |
| GET | `/api/products/:id` | Product detail | Authenticated |
| PUT | `/api/products/:id` | Edit product | Admin |
| DELETE | `/api/products/:id` | Delete product | Admin |
| POST | `/api/cart` | Add `{productId, quantity}` | Authenticated |
| GET | `/api/cart` | Items and server-side total | Authenticated |
| PATCH | `/api/cart/:itemId` | Change `{quantity}` | Authenticated, own cart |
| DELETE | `/api/cart/:itemId` | Remove cart item | Authenticated, own cart |
| POST | `/api/orders` | Place order from own cart | Authenticated |
| GET | `/api/orders/my-orders` | Own orders | Authenticated |
| GET | `/api/orders` | Own orders; all orders for admin | Authenticated |
| GET | `/api/orders/:id` | Order detail | Owner or admin |
| PATCH | `/api/orders/:id/status` | Set `{status}` | Admin |

Pass JWTs as `Authorization: Bearer <token>`. Product query parameters: `search`, `category`, `minPrice`, `maxPrice`, `sort`. `sort` accepts `price-asc`, `price-desc` or `name-asc`; any other value returns 400, and the default is newest first. Search/category are literal case-insensitive text, not user-supplied regular expressions. Price bounds must be finite non-negative decimals. Stock and quantity must be safe integers; quantities must be positive.

## Tests

`npm run test:unit` runs database-free regression tests with explicit model stubs. This is separate from database integration testing.

`npm test` runs those regressions, then auth/products/cart/orders HTTP integration suites. Set `TEST_MONGO_URI` to the authorized isolated Atlas test database. The safety guard currently accepts only `cluster0.huy3laf.mongodb.net/ecommerce_a2_test`; it refuses other hosts/databases and has no binary-download fallback. Tests delete the `users`, `products`, `carts` and `orders` collections' contents in this test database before and after each suite. Never point them at a database with valued data. Run suites sequentially, not concurrently.

Verified on November 19, 2026: unit 8/8 groups; auth 16/16, products 15/15, cart 17/17 and orders 38/38 HTTP assertions, using the isolated test database. Checkout verifies stock per line, reduces inventory with conditional updates, rolls back earlier lines when a later line fails, computes totals from database prices and clears the cart only after a successful order.
