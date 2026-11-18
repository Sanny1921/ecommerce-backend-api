# A2 E-Commerce Backend API — Recovery Handoff (Nov 18, 2026)

Owner context: CSP201 Assignment 2, due Nov 30 08:08 IST on DigiCampus; user wants all assignments complete by end Nov 27. This build targets Nov 25 done, leaving buffer. User uploads the submission himself — never submit to DigiCampus.

## Source of truth
- Requirement PDF: "CSP201 Assignment 2 - E-Commerce Backend API.pdf" (from DigiCampus assignment 88591, classroom 21377). Backend ONLY — no frontend, no deployment, no README demanded by the brief. README endpoint table still planned (matches A1 approved pattern).
- Repo: https://github.com/Sanny1921/ecommerce-backend-api (private, id 1462394699, created Nov 18).
- Push token: fine-grained PAT "ecommerce-backend-api push" (Contents read/write, this repo only, expires Dec 18), saved in vault as "GitHub ecommerce-backend-api push token (Instinct)".

## State after Nov 18 (2 milestones ahead of plan)
- Commit 1 (pushed, verified on GitHub): scaffold — single index.js, Express + Mongoose, models User/Product/Cart/Order, bcrypt+JWT auth, customer/admin roles, health route. Committed as Sanny1921 <79357283+Sanny1921@users.noreply.github.com>.
- Commit 2 (committed locally, PUSH PENDING vault sandbox approval): products CRUD (POST/GET list/GET :id/PUT/DELETE), search + category + price-range filters, role enforcement (401 no token, 403 customer), plus auth hardening — public register ALWAYS creates customer (role field ignored), admin exists only via ADMIN_EMAIL/ADMIN_PASSWORD env bootstrap at startup.
- Tests: test-auth.js 13/13 PASS (incl. privilege-escalation denial: register with role=admin stays customer, DB-verified; bootstrap admin logs in as admin). test-products.js 15/15 PASS. All are real HTTP calls against the app booted on mongodb-memory-server.
  - TEST FOOTPRINT: mongodb-memory-server downloads a real mongod binary (~100 MB, one time, cached in ~/.cache) — local only, no new hosted service, nothing billed. If this is unwelcome, switch tests to the shared Atlas free cluster ("Student Management - MongoDB database user" vault login, mongodb.com) with a throwaway db name; Atlas had ~510 MB free on Oct 24 (unverified since).

## Remaining milestones (plan: done Nov 25)
1. Cart: POST /api/cart (add), GET /api/cart (with server-side total), PATCH quantity, DELETE item. One cart per user.
2. Orders: POST /api/orders from cart — verify stock for every item, snapshot name/price/qty, compute total server-side, decrement inventory atomically, clear cart; GET /api/orders/my-orders (customer sees ONLY own); PATCH /api/orders/:id/status (admin; Processing/Shipped/Delivered, enum includes Pending/Cancelled).
3. Validation + error-code pass: 400 invalid id/body, 401 no/bad token, 403 wrong role, 404 missing, 409 conflicts (duplicate email; also out-of-stock order attempt).
4. Full endpoint test run vs running server + seed script (sample products for demo).
5. README: endpoint table (method/path/purpose/auth), setup steps (env, install, run, test), note admin bootstrap env vars.

## Rules to keep
- Real meaningful commits, one per day, after ~6am IST (UTC streak rule). No fake or backdated commits.
- No deployment (brief doesn't ask; no live permission anyway). No spending.
- No OTP/security-mail reads; any code flow goes through main to the user.
- Vault item needs one-time user approval for sandbox use (approval_url already with main) — after that, git push works non-interactively via: git -c credential.helper='!f() { echo username=Sanny1921; echo "password=$(cat TOKENFILE)"; }; f' push https://github.com/Sanny1921/ecommerce-backend-api.git main:main
  (token file via: tools vault write-file --key password --name 'GitHub ecommerce-backend-api push token (Instinct)' --return-channel none, then tools workspace put, delete file after; never print it)
- git remote add is BLOCKED in the workspace shell (safety rule); push with the full URL as above.
