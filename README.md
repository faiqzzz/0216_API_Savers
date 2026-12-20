# 0216_API_Savers — Backend REST API Savers

Repositori backend REST API untuk proyek akhir mata kuliah **Pengembangan Aplikasi Mobile (PAM) 2026** — **Savers**. Repositori ini terpisah dari repositori klien Android (`0216_Savers`).

Acuan spesifikasi:
- **Kebutuhan & aturan bisnis:** `SRS_Savers_v0.4.pdf`
- **Kontrak integrasi Android–backend:** [`docs/API_CONTRACT_v0.6.md`](docs/API_CONTRACT_v0.6.md) *(riwayat sebelumnya: [`v0.4`](docs/API_CONTRACT_v0.4.md), [`v0.5`](docs/API_CONTRACT_v0.5.md))*

---

## Prasyarat

- **Node.js 22 LTS** (teruji pada `v22.20.0`, minimum `>=22.0.0`)
- **npm** (paket bawaan Node.js 22)
- **PostgreSQL cloud** (misalnya Neon atau Supabase) yang dapat diakses melalui URI `DATABASE_URL`

Dependensi runtime yang digunakan dijaga minimal:
- `express@4.21.2` — framework HTTP REST API
- `pg` — driver resmi PostgreSQL (tanpa ORM)
- `bcryptjs` — hashing kata sandi bcrypt (cost 12) sesuai SRS v0.4
- `jsonwebtoken` — penandatanganan dan verifikasi Access Token JWT (HS256)

Loader `.env`, hashing SHA-256 (`node:crypto`), rate limiter IP, dan test runner (`node:test`) menggunakan modul bawaan Node.js 22.

---

## Struktur Proyek

```text
0216_API_Savers/
├── docs/
│   ├── API_CONTRACT_v0.6.md        # Kontrak REST API Android–backend (v0.6, aktif)
│   ├── API_CONTRACT_v0.5.md        # Riwayat kontrak REST API (v0.5)
│   └── API_CONTRACT_v0.4.md        # Riwayat kontrak REST API (v0.4)
├── src/
│   ├── config/env.js               # Loader .env lokal & validasi environment fail-fast
│   ├── db/                         # pool.js, migrate.js, seed.js
│   ├── middleware/                 # authMiddleware.js, rateLimit.js, errorHandler.js, notFoundHandler.js
│   ├── repositories/               # auth, dashboard, profile, category, target, transaction, recurringPlan, budget, report
│   ├── routes/                     # health, auth, dashboard, profile, category, target, transaction, recurringPlan, budget, report, index
│   ├── services/                   # authService.js, healthService.js
│   ├── validators/                 # auth, profile, category, target, transaction, recurringPlan, budget, report
│   ├── utils/                      # appError.js, asyncHandler.js, response.js, token.js
│   ├── app.js                      # Factory aplikasi Express
│   └── server.js                   # Entry point server HTTP & graceful shutdown
├── test/                           # 9 berkas tes otomatis node:test (27/27 lulus)
├── render.yaml                     # Blueprint deployment Render (tanpa nilai rahasia)
├── .env.example                    # Contoh konfigurasi tanpa rahasia
├── .gitignore
├── package.json
└── README.md
```

---

## Konfigurasi Lokal

1. Instal dependensi:

   ```bash
   npm install
   ```

2. Salin berkas contoh konfigurasi menjadi `.env`:

   ```bash
   # PowerShell (Windows)
   Copy-Item .env.example .env

   # macOS / Linux / Git Bash
   cp .env.example .env
   ```

3. Buka `.env` dan isi nilai konfigurasi Anda, terutama `DATABASE_URL` dari layanan PostgreSQL cloud. Jangan pernah mem-commit file `.env` ke Git.

### Variabel Environment

| Variabel | Wajib | Default | Keterangan |
|---|---|---|---|
| `NODE_ENV` | Tidak | `development` | Salah satu dari `development`, `demo`, `test`, `production`. |
| `PORT` | Tidak | `3000` | Port server HTTP (`1`–`65535`). |
| `DATABASE_URL` | **Ya** | — | URI PostgreSQL (`postgres://` atau `postgresql://`). |
| `DATABASE_SSL` | Tidak | `true` | Mengaktifkan TLS/SSL untuk koneksi PostgreSQL cloud. |
| `DATABASE_SSL_REJECT_UNAUTHORIZED` | Tidak | `true` | Verifikasi sertifikat TLS database. |
| `DATABASE_POOL_MAX` | Tidak | `10` | Jumlah maksimal koneksi dalam `pg.Pool` (`1`–`100`). |
| `DATABASE_CONNECTION_TIMEOUT_MS` | Tidak | `5000` | Timeout koneksi database dalam milidetik (`1000`–`60000`). |
| `DATABASE_IDLE_TIMEOUT_MS` | Tidak | `30000` | Timeout koneksi idle pool dalam milidetik (`1000`–`300000`). |
| `JSON_BODY_LIMIT` | Tidak | `100kb` | Batas ukuran body JSON pada middleware `express.json()`. |
| `ENABLE_PLAN_SIMULATION` | Tidak | `false` | Flag simulasi perubahan paket `STANDARD` ↔ `PRO`. **Wajib `false` di `production`**; server menolak startup bila bernilai `true` pada `NODE_ENV=production`. |

---

## Menjalankan Server dan Pengujian

- **Mode pengembangan (auto-reload bawaan Node.js 22):**

  ```bash
  npm run dev
  ```

- **Mode standar:**

  ```bash
  npm start
  ```

- **Menjalankan tes otomatis kerangka dasar:**

  ```bash
  npm test
  ```

### Endpoint Aktif Saat Ini

- `GET /api/health`

  Contoh respons `200 OK`:

  ```json
  {
    "data": {
      "status": "ok",
      "service": "savers-api",
      "environment": "development",
      "timestamp": "2026-12-13T15:15:00.000Z"
    }
  }
  ```

  Endpoint ini sengaja tidak mengembalikan kredensial, string koneksi database, stack trace, atau informasi internal server.

---

## Status Pekerjaan

### Selesai (Implementasi Backend Lengkap Sesuai Kontrak v0.6)
- [x] Inisialisasi repositori `0216_API_Savers` dengan Node.js 22 ESM, `express@4.21.2`, dan `pg`
- [x] Pemisahan struktur `src/` (`config`, `db`, `middleware`, `repositories`, `routes`, `services`, `utils`, `validators`, `app`, `server`)
- [x] Validasi environment saat startup (termasuk `JWT_ACCESS_SECRET` dan proteksi `ENABLE_PLAN_SIMULATION=false` di `production`)
- [x] Migrasi SQL 7 tabel data domain SRS (`db/migrations/001_initial_schema.sql`), composite FK ownership, fungsi rekonsiliasi saldo target, dan seed kategori bawaan idempoten (`db/seeds/001_default_categories.sql`) beserta runner `npm run db:migrate` & `npm run db:seed`
- [x] Endpoint autentikasi (`POST /api/auth/register`, `/login`, `/refresh`, `/logout`, `/switch-plan`), bcrypt cost 12, SHA-256 refresh token rotation + deteksi replay fail-closed, logout idempoten, rate limit IP + `Retry-After`, serta middleware JWT, akun aktif, dan verifikasi role `PRO` langsung di PostgreSQL
- [x] Endpoint Dashboard (`GET /api/dashboard`): agregat saldo dan arus kas bulanan zona `Asia/Jakarta`, target prioritas, isolasi kepemilikan, serta `budget_summary` bulan berjalan khusus `PRO` (`null` untuk `STANDARD`)
- [x] Endpoint Profil (`GET /api/profile`, `PATCH /api/profile`) dengan email read-only dan validasi `preferences` JSONB maksimal 16 KB
- [x] Endpoint CRUDS Kategori (`GET`/`POST`/`PUT`/`DELETE /api/categories`) untuk kategori bawaan baca-saja dan kategori pribadi, penolakan `403`/`409` saat direferensikan
- [x] Endpoint CRUDS Target Tabungan (`GET`/`POST`/`PUT`/`DELETE /api/targets`) dengan batas 3 target `ACTIVE` akun `STANDARD` (row lock `users`), validasi tenggat `Asia/Jakarta`, dan penolakan hapus `409` bila memiliki setoran
- [x] Endpoint CRUDS Transaksi & Setoran (`GET`/`POST`/`PUT`/`DELETE /api/transactions`) untuk `DEPOSIT`/`INCOME`/`EXPENSE`, idempotensi UUID, rekonsiliasi saldo/status target atomik (`COMPLETED`/`PAUSED`), serta pemajuan jadwal `recurring_plan_id` atomik
- [x] Endpoint CRUDS fitur `PRO` Rencana Setoran Berkala (`/api/recurring-plans`) dan Anggaran Bulanan (`/api/budgets`) dengan verifikasi role `PRO` dari PostgreSQL, `anchor_day`, serta kalkulasi pemakaian/sisa/ambang (`NORMAL`/`WARNING`/`CRITICAL`)
- [x] Endpoint Snapshot Laporan (`GET /api/reports/summary?from=...&to=...&format=csv|pdf`) dengan batas 366 hari, 5.000 baris, 10 MB, saldo target historis per akhir tanggal `to`, dan proteksi `format=pdf` khusus `PRO`
- [x] Endpoint health check `GET /api/health`, penanganan 404/error sesuai [`docs/API_CONTRACT_v0.6.md`](docs/API_CONTRACT_v0.6.md), tes otomatis backend **27/27 lulus**, serta smoke test terhadap PostgreSQL lokal
- [x] Persiapan konfigurasi deployment cloud (`render.yaml`, proteksi TLS PostgreSQL wajib aktif & `trust proxy` di `production`)

### Catatan Struktur Tabel PostgreSQL
Database Savers terdiri atas **7 tabel data domain sesuai SRS v0.4** (`users`, `refresh_tokens`, `categories`, `saving_targets`, `transactions`, `recurring_plans`, `monthly_budgets`) dan **1 tabel teknis/metadata `schema_migrations`** yang dibuat oleh `src/db/migrate.js` semata-mata untuk melacak riwayat migrasi agar `npm run db:migrate` bersifat idempoten. Tabel `schema_migrations` bukan entitas bisnis dan tidak dihitung sebagai bagian dari ERD/RAT SRS.

### Panduan Deployment Cloud (Neon PostgreSQL + Render)

Konfigurasi blueprint tersedia di [`render.yaml`](render.yaml) (tanpa nilai rahasia).

1. **Siapkan PostgreSQL di Neon:**
   - Buat project PostgreSQL 16 (region terdekat, mis. `ap-southeast-1` / Singapore) dan salin connection string TLS (`sslmode=require`) ke secret store, bukan ke Git.
2. **Siapkan Web Service di Render:**
   - Hubungkan repositori `faiqzzz/0216_API_Savers` (branch `main`) sebagai Blueprint (`render.yaml`) atau Web Service manual (`Build Command: npm ci --omit=dev`, `Start Command: npm start`, `Health Check Path: /api/health`).
3. **Pisahkan Variabel Non-Rahasia dan Secret di Render Environment:**
   - **Non-rahasia (sudah tercantum di `render.yaml`):** `NODE_ENV=production`, `DATABASE_SSL=true`, `DATABASE_SSL_REJECT_UNAUTHORIZED=true`, `ENABLE_PLAN_SIMULATION=false`, `BCRYPT_COST=12`, `JWT_ACCESS_TTL_SECONDS=900`, `REFRESH_TOKEN_TTL_DAYS=7`, `AUTH_RATE_LIMIT_MAX=10`, `AUTH_RATE_LIMIT_WINDOW_SECONDS=60`, `JSON_BODY_LIMIT=100kb`, `DATABASE_POOL_MAX=10`, `DATABASE_CONNECTION_TIMEOUT_MS=5000`, `DATABASE_IDLE_TIMEOUT_MS=30000`. *(Port `PORT` disediakan otomatis oleh Render.)*
   - **Secret (wajib diisi manual di Render Dashboard -> Environment, tidak pernah di Git):** `DATABASE_URL`, `JWT_ACCESS_SECRET` (acak kuat minimal 32 karakter).
4. **Jalankan Migrasi & Seed Idempoten:**
   - Setelah database Neon siap dan `DATABASE_URL` terpasang di environment shell/job, jalankan `npm run db:migrate` lalu `npm run db:seed`.
5. **Hubungkan Klien Android:**
   - Arahkan build rilis Android ke domain HTTPS Render (`https://<nama-service>.onrender.com/api/`) melalui `local.properties` atau `-PAPI_BASE_URL=...` (build release Android menolak HTTP cleartext).

### Belum Diimplementasikan (Tahap Deployment Cloud)
- [ ] Pembuatan project Neon & layanan Render di dashboard provider serta pengisian secret `DATABASE_URL` dan `JWT_ACCESS_SECRET`
- [ ] Eksekusi `npm run db:migrate` & `npm run db:seed` pada PostgreSQL cloud dan verifikasi integrasi akhir pada instance production HTTPS/TLS
