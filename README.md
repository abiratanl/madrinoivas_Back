<a id="summary"></a>
<br>

# Madri Noivas - Backend (Node.js + TypeScript + PostgreSQL + Prisma + Docker) #

A robust, production-ready backend application for the Madri Noivas clothing rental platform. Built with Node.js, **TypeScript**, PostgreSQL and Prisma ORM, it features a fully Dockerized environment, JWT authentication, **Swagger documentation**, **Automated Testing**, Role-Based Access Control (RBAC), **Rate Limiting**, and a secure invite-only registration flow.
<br>

## 📋 Summary ##
- [Key Features](#key-features)
- [Tech Stack](#tech-stack)
- [Getting Started](#getting-started)
- [API Documentation](#api-documentation)
- [Project Structure](#project-structure)
- [Security Features](#security-features)
- [Email & DNS Configuration (Cloudflare)](#email-dns-configuration)
- [Setup for a New Project](#customization)
- [Troubleshooting](#troubleshooting)
<br><a id="key-features"></a><br>

## 🚀 Key Features &nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; [⬆️](#summary) ##

- **Dockerized Environment:** Zero-config setup with Docker & Docker Compose.
- **MVC Architecture:** Clean separation of concerns (Controllers, Services, Models).
- **🛡️ Advanced Security:**
  - **JWT Authentication:** Secure stateless authentication.
  - **Rate Limiting:** Protection against DDoS (Global) and Brute-Force attacks (Login specific) behind an Nginx reverse proxy.
  - **Password Hashing:** Uses `bcryptjs` for secure storage.
  - **Helmet & CORS:** HTTP header security.
- **🔄 Account Recovery:** Complete "Forgot Password" and "Reset Password" flow with token expiration logic calculated database-side.
- 📚 **Fully Documented**: Interactive API documentation via **Swagger/OpenAPI 3.0**.
- **🧪 Production-Grade Tests**: Comprehensive test suite (Unit, Integration, and Security) using **Jest** and **Supertest** running in band to prevent race conditions.
- **Data Integrity**: Uses **UUIDs** for primary keys and implements **Soft Deletes** (logical exclusion) to preserve data history for rental transactions and products.
- **RBAC (Role-Based Access Control):** Native support for roles: `admin`, `proprietario` (owner), and `atendente` (staff/attendant).
- **Invite-Only Workflow:** Public registration is disabled. Users are created via admin invites and activate their accounts via token sent to their email.
- **Database Migrations:** Schema versioned with **Prisma Migrate** and applied automatically on container startup.

<br><a id="tech-stack"></a><br>

## 🛠️ Tech Stack &nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; [⬆️](#summary) ##

- **Runtime:** Node.js
- **Language:** TypeScript (strict mode, compiled to `dist/` via `tsc`)
- **Framework:** Express.js
- **Database:** PostgreSQL 16 (Neon in production)
- **ORM:** Prisma (`@prisma/client` with migrations in `prisma/migrations`)
- **Infrastructure:** Hostinger VPS (Ubuntu), Nginx Reverse Proxy, Cloudflare (DNS)
- **Testing**: Jest, Supertest, Cross-Env (TypeScript sources transformed via `ts-jest`)
- **Documentation**: Swagger UI, YAML
- **Dev Tools:** tsx (TypeScript watch mode), Nodemon (configured for Docker hot-reloading)

---
<br><a id="getting-started"></a><br>

## 🏁 Getting Started &nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; [⬆️](#summary) ##

 **Prerequisites**

- [Docker](https://www.docker.com/) and Docker Compose installed on your machine.
- You **do not** need Node.js or MySQL installed locally to run the project.
- Optional: Node.js (v18+) if you wish to run tests locally outside Docker.

### 1. Clone the repository ###

```bash
git clone <repository-url>
cd madrinoivas-backend
```

### 2. Configure Environment Variables ###

Create the `.env` file based on the example provided.

**Linux/Mac:**
```bash
cp .env.example .env
```

**Windows (PowerShell):**
```bash
copy .env.example .env
```

Note: The default values in `.env.example` are already configured to work with the Docker container.

### 3. Run the Application ###

Start the application and the database containers:

```bash
docker compose up --build
```

The server will start at: `http://localhost:3000`

### 4. TypeScript Workflow (local development) ###

The entire codebase under `src/` is written in TypeScript. The most common commands are:

```bash
npm run dev        # starts the API with tsx watch (hot-reload, no build step)
npm run typecheck  # type-checks the project without emitting files (tsc --noEmit)
npm run build      # compiles TypeScript to dist/ (tsc)
npm start          # runs the compiled build (node dist/server.js)
```

Note: `npm run dev` runs the `.ts` sources directly via `tsx`, while `npm start` always runs the compiled output in `dist/` — remember to run `npm run build` first when starting outside Docker.

---
<br><a id="api-documentation"></a><br>

## 📚 API Documentation &nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; [⬆️](#summary) ##

The API is fully documented using Swagger (OpenAPI 3.0). The definitions are maintained in `src/docs/swagger.ts`.

Once the server is running, access the interactive documentation at:

👉 **http://localhost:3000/api-docs**

---

### 🧪 Running Tests ###

This boilerplate comes with a complete test suite covering:

1. **Unit Tests**: Controller logic and mocks.
2. **Integration Tests**: Real database operations (CRUD).
3. **Security Tests**: Rate limiting verification and Password Reset flows.

To run the tests locally (requires Node.js installed):

```bash
# Install dependencies
npm install

# Run the test command:
npm test
```
Note: The `npm test` command is configured to run tests sequentially (`--runInBand`) to avoid database race conditions. The test files require the TypeScript sources in `src/` directly — Jest transforms them on the fly using `ts-jest` (and `babel-jest` for the `.js` test files).

---

### 🗄️ Database & Default Users ###

The schema is managed by **Prisma Migrate** (`prisma/migrations`). When the stack starts via `docker compose up`, the API container applies the pending migrations automatically (`prisma migrate deploy`). To create the initial administrator and seed sample data:

```bash
npm run seed:admin   # creates the initial admin user
npm run seed         # populates sample data
```

The seed creates the following users (password hashes represent `123456`):

| Role | Email | Password (Hash) | 
| :--- | :--- | :--- |
| **Admin** | admin@loja.com | 123456 |
| **Proprietario** (Owner) | dono@loja.com | 123456 | 
| **Atendente** (Staff) | atendente@loja.com | 123456|

---
<br><a id="project-structure"></a><br>

## 📂 Project Structure &nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; [⬆️](#summary) ##

```plaintext
src/
├── config/         # Prisma client (prisma.ts), multer config
├── controllers/    # Request handlers (Auth, User, Rental, ...)
├── middlewares/    # Auth (JWT), Rate Limit, and RBAC logic
├── models/         # Data access layer (Prisma queries)
├── routes/         # API Route definitions
├── services/       # Email, upload and contract services
├── types/          # Shared TypeScript types/interfaces
├── docs/           # swagger.ts (OpenAPI 3.0 definitions)
├── utils/          # Helper scripts (env validation)
├── app.ts          # Express app setup
└── server.ts       # Entry point
prisma/
├── schema.prisma   # Data model definition
└── migrations/     # Versioned SQL migrations (Prisma Migrate)
tests/
├── auth.test.js           # Login & Token logic
├── integration.test.js    # End-to-end DB tests
├── password_reset.test.js # Forgot/Reset password flow
├── ratelimit.test.js      # Brute-force protection tests
└── user.test.js           # Unit tests (Mocked)
```
<br><a id="security-features"></a><br>

## 🔒 Security Features &nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; [⬆️](#summary) ##

**1. Rate Limiting (Behind Nginx)**
- The application uses `express-rate-limit`. Because it operates behind an Nginx reverse proxy, the Express server is explicitly configured to read the `X-Forwarded-For` header by enabling `app.set('trust proxy', 1)`.
- **Global API**: Limits IPs to 100 requests per 15 minutes.
- **Login Endpoint**: Strict limit of 5 failed attempts per 15 minutes to prevent brute-force attacks.

**2. Authentication Flow**
Protected routes require a **Bearer Token** in the Authorization header.
1. `POST /api/auth/login` to receive a token.
2. Send header: `Authorization: Bearer <YOUR_TOKEN>`

**3. Password Recovery & User Registration (Invite Flow)**
- Public "Sign Up" is disabled. 
- Admin sends an invite via `/api/auth/invite`.
- The system generates a secure token and emails it to the user.
- The user completes registration or resets their password via token validation.

---
<br><a id="email-dns-configuration"></a><br>

## 📧 Email & DNS Configuration (Cloudflare) &nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; [⬆️](#summary) ##

The application utilizes NodeMailer to dispatch transactional emails (invites, temporary passwords) via Hostinger SMTP. Because the domain's DNS is managed by **Cloudflare**, strict DNS configurations are required to ensure 10/10 deliverability and prevent emails from landing in spam.

### ⚠️ The "Gray Cloud" Rule (Proxy Status)
Any DNS record related to email authentication (`TXT`, `CNAME`, `MX`) or secondary protocols (like `ftp`) **MUST** have the Cloudflare Proxy status disabled (**DNS Only**). If proxied (Orange Cloud), receiving mail servers cannot read the cryptographic signatures and will fail the message.

### Required DNS Records
The following records must be present and configured as **DNS Only** in the Cloudflare dashboard:

**1. SPF (Sender Policy Framework)**
*   **Type:** `TXT`
*   **Name:** `@` (or `madrinoivas.com.br`)
*   **Content:** `v=spf1 include:_spf.mail.hostinger.com ~all`

**2. DKIM (DomainKeys Identified Mail)**
*   **Type:** `CNAME`
*   **Name:** E.g., `hostingermail-a._domainkey` (Generated in the Hostinger Email Panel)
*   **Content:** The corresponding cryptographic key provided by Hostinger.
*   *Note: Ensure all 3 DKIM keys generated by Hostinger are added as DNS Only.*

**3. DMARC**
*   **Type:** `TXT`
*   **Name:** `_dmarc`
*   **Content:** `v=DMARC1; p=none; rua=mailto:nao-responda@madrinoivas.com.br`

---
<br><a id="customization"></a><br>

## ⚙️ Customization (Setup for a New Project) &nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; [⬆️](#summary) ##

If you are cloning this boilerplate to start a brand new project, follow these steps to detach it from the template and configure the database correctly:

**1. Update Project Metadata**
Open `package.json` and update the `name`, `version`, and `description` fields to match your new project.

**2. Security Configuration (.env)**
In your `.env` file (created from `.env.example`), **you must change**:
* `JWT_SECRET`: Generate a new long random string (e.g., using `openssl rand -base64 32`).
* `DATABASE_URL`: Point to your own PostgreSQL database (e.g., a new Neon project).

**3. Database Setup**
With `DATABASE_URL` configured, create the schema and the initial admin:

```bash
npm run prisma:migrate   # applies the migrations (prisma migrate dev)
npm run seed:admin       # creates the initial admin user
```

**4. Re-initialize Git**
To detach this project from the boilerplate repository and start a fresh history:
```bash
# 1. Remove the existing git history
rm -rf .git  # (Linux/Mac) or 'rd .git /s /q' (Windows)

# 2. Start a new repository
git init
git add .
git commit -m "initial commit"
```
---
<br><a id="troubleshooting"></a><br>

## 🛠 Troubleshooting   &nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; [⬆️](#summary) ##

**PostgreSQL Port Conflict (5432)**
If you already have a PostgreSQL instance running locally on port **5432**, the Docker container will fail to start.
* **Symptom**:  The `docker compose up` command displays the error: `Bind for 0.0.0.0:5432 failed: port is already allocated`.
* **Solution**: The compose file already maps the container to `5433:5432` by default; adjust `DB_PORT_EXTERNAL` in your `.env` if needed and point `DATABASE_URL` at the same port.

**Connection Error During Tests (ECONNREFUSED / Prisma can't reach the database)**
Check that `DATABASE_URL` (or `DATABASE_URL_TEST` for the Jest suite) is correct and that the database is reachable. For the integration tests, `tests/setup.js` swaps `DATABASE_URL` for `DATABASE_URL_TEST` when `NODE_ENV=test`.

---
<br>

### 🤝 Contributing ###

1. Create a feature branch (`git checkout -b feature/amazing-feature`)
2. Commit your changes (`git commit -m 'feat: add amazing feature'`)
3. Push to the branch (`git push origin feature/amazing-feature`)
4. Open a Pull Request

---
**License:** This project is open-source and available under the MIT License.