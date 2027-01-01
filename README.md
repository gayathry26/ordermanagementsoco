# SoCo – School Order & Uniform Management Portal

A complete full-stack School Order & Uniform Management Portal built strictly with **HTML5, CSS3, Vanilla JavaScript (ES6)** on the frontend, **Core Node.js (`http` + `crypto` modules, zero frameworks)** on the backend, and **MySQL (`mysql2` driver, raw parameterized SQL queries, transactions)** on the database layer.

---

## Google Cloud Run

See the [Cloud Run and Cloud SQL deployment guide](docs/cloud-run-deployment.md) for the container, database migration, admin bootstrap, and private attachment setup.

## Tech Stack (Zero Frameworks / Zero ORMs)

- **Frontend:** HTML5, CSS3, Vanilla JavaScript (ES6)
- **Backend:** Node.js built-in `http` & `crypto` modules (no Express, no NestJS)
- **Database:** MySQL (XAMPP) via `mysql2` driver with parameterized SQL & transactions (no Prisma/Sequelize)
- **Branding:** SoCo palette — Black `#111111`, Green `#8CC63F`, Magenta `#E6007E`, Yellow `#FFF200`, White `#FFFFFF`, Light Grey `#F5F5F5`

---

## Local Setup (VS Code + Node.js + XAMPP MySQL)

### 1. Start XAMPP MySQL
Open **XAMPP Control Panel** and click **Start** next to **MySQL** (default `127.0.0.1:3306`, user `root`, empty password).

### 2. Install `mysql2` Driver
Open this folder (`d:\ordermanaement`) in **VS Code**, open the terminal, and run:
```bash
npm install
```

### 3. Initialize MySQL Database
- **For testing with realistic demo data (Recommended):**
  ```bash
  npm run db:demo
  ```
- **For a clean production database (schema + Admin account only):**
  ```bash
  npm run db:init
  ```
*(You can also import `database/schema.sql` directly into phpMyAdmin.)*

### 4. Start the Node.js Server
```bash
npm start
```
Open your browser and visit: **http://127.0.0.1:3000**

---

## Optional Environment Variables

If your local MySQL uses a custom port or password, set these before running `npm run db:demo` or `npm start`:
- `PORT` (default `3000`)
- `SOCO_DB_HOST` (default `127.0.0.1`)
- `SOCO_DB_PORT` (default `3306`)
- `SOCO_DB_USER` (default `root`)
- `SOCO_DB_PASSWORD` (default empty)
- `SOCO_DB_NAME` (default `soco_portal`)

---

## Demo Login Credentials (after `npm run db:demo`)

| Role | Username | Password | Access Scope |
|---|---|---|---|
| SoCo Admin | `admin` | `Admin@123` | All schools, KAMs, products, orders, issues, reports |
| Key Account Manager | `kam_rohan` | `Kam@123` | **ABC Public School** only |
| Key Account Manager | `kam_priya` | `Kam@123` | **Greenfield International Academy** only |
| School Principal | `principal_abc` | `Principal@123` | **ABC Public School** only |
| School Principal | `principal_green` | `Principal@123` | **Greenfield International Academy** only |

> **Demo Verification Scenario:** Log in as `principal_abc` and go to **Deliveries** or **Issues**. For student **Arun Kumar**, **School Shirt** and **School Pant** are `Delivered` (issue reporting **Available**), while **School Blazer** (`Processing`) and **School Tie** (`Pending`) remain **locked** until delivered.

---

## Security & Business Rules Enforced

- **Password Hashing:** Node.js `crypto.scryptSync` with per-user random salt and `crypto.timingSafeEqual`.
- **Sessions & CSRF:** Server-side sessions stored in `HttpOnly; SameSite=Lax` cookies with 30-minute inactivity timeout and `X-CSRF-Token` validation on every `POST`, `PUT`, and `DELETE` request.
- **Role & School Isolation:** Backend enforces `admin`, `kam` (via `kam_school_assignments`), and `principal` (via `users.school_id`) on every API route and report export.
- **Independent Product Tracking:** Every purchased product (`order_items`) has its own `measurements` and `deliveries` record.
- **Post-Delivery Issue Lock:** `POST /api/issues` verifies `deliveries.status === 'Delivered'` for that exact `order_item_id`, blocks duplicates, validates image attachments by magic bytes (JPG/PNG/WEBP <= 3 MB), and records full `issue_history`.
- **Activity Logs:** All key actions are persisted in `activity_logs`.
