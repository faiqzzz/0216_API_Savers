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
│   ├── config/
│   │   └── env.js                  # Loader .env lokal & validasi environment fail-fast
│   ├── db/
│   │   └── pool.js                 # Konfigurasi pg.Pool & helper koneksi PostgreSQL
│   ├── middleware/
│   │   ├── errorHandler.js         # Penanganan error terpusat sesuai amplop kontrak
│   │   └── notFoundHandler.js      # Penanganan 404 sesuai amplop kontrak
│   ├── routes/
│   │   ├── healthRoutes.js         # Route GET /api/health
│   │   ├── dashboardRoutes.js     # Route GET /api/dashboard (JWT)
│   │   └── index.js                # Pendaftaran router utama di bawah /api
│   ├── services/
│   │   └── healthService.js        # Layanan status health check aman
│   ├── utils/
│   │   ├── appError.js             # Kelas error operasional terstruktur
│   │   ├── asyncHandler.js         # Pembungkus async route untuk Express 4
│   │   └── response.js             # Helper amplop respons sukses & error
│   ├── app.js                      # Factory aplikasi Express
│   └── server.js                   # Entry point server HTTP & graceful shutdown
├── test/
│   └── baseline.test.js            # Tes otomatis validasi env, health, 404, dan error JSON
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

### Selesai (Tahap 1–3 Awal — Kerangka Dasar, Schema PostgreSQL, Autentikasi & Dashboard Inti)
- [x] Inisialisasi repositori `0216_API_Savers` dengan Node.js 22 ESM, `express@4.21.2`, dan `pg`
- [x] Pemisahan struktur `src/` (`config`, `db`, `middleware`, `repositories`, `routes`, `services`, `utils`, `validators`, `app`, `server`)
- [x] Validasi environment saat startup (termasuk `JWT_ACCESS_SECRET` dan proteksi `ENABLE_PLAN_SIMULATION=false` di `production`)
- [x] Migrasi SQL 7 tabel data domain SRS (`db/migrations/001_initial_schema.sql`), composite FK ownership, fungsi rekonsiliasi saldo target, dan seed kategori bawaan idempoten (`db/seeds/001_default_categories.sql`) beserta runner `npm run db:migrate` & `npm run db:seed`
- [x] Endpoint autentikasi (`POST /api/auth/register`, `/login`, `/refresh`, `/logout`, `/switch-plan`), bcrypt cost 12, SHA-256 refresh token rotation + deteksi replay fail-closed, rate limit IP + `Retry-After`, serta middleware JWT, akun aktif, dan verifikasi role `PRO` langsung di PostgreSQL
- [x] Endpoint Dashboard `GET /api/dashboard` terautentikasi: agregat saldo dan arus kas bulanan zona `Asia/Jakarta`, target prioritas, serta isolasi kepemilikan
- [x] Endpoint health check `GET /api/health`, middleware JSON, penanganan 404, amplop error sesuai [`docs/API_CONTRACT_v0.6.md`](docs/API_CONTRACT_v0.6.md), dan tes otomatis backend terakhir (14/14 lulus)
- [x] Migrasi, seed, serta endpoint Dashboard inti (`GET /api/dashboard`) diverifikasi pada PostgreSQL lokal (metrik bulanan `Asia/Jakarta`, target prioritas, dan isolasi kepemilikan data pengguna terverifikasi)

### Catatan Struktur Tabel PostgreSQL
Database Savers terdiri atas **7 tabel data domain sesuai SRS v0.4** (`users`, `refresh_tokens`, `categories`, `saving_targets`, `transactions`, `recurring_plans`, `monthly_budgets`) dan **1 tabel teknis/metadata `schema_migrations`** yang dibuat oleh `src/db/migrate.js` semata-mata untuk melacak riwayat migrasi agar `npm run db:migrate` bersifat idempoten. Tabel `schema_migrations` bukan entitas bisnis dan tidak dihitung sebagai bagian dari ERD/RAT SRS.

### Belum Diimplementasikan (Tahap Berikutnya)
- [ ] Konfigurasi/deployment PostgreSQL cloud dan verifikasi pada instance cloud
- [ ] Rincian Dashboard PRO (anggaran & pengingat berkala) dan endpoint Profil (`GET`/`PATCH /api/profile`)
- [ ] Endpoint CRUDS Kategori, Target Tabungan, dan Transaksi (rekonsiliasi atomik & idempotensi)
- [ ] Endpoint fitur PRO: Rencana Setoran Berkala, Anggaran Bulanan, dan Snapshot Laporan (`csv`/`pdf`)

---

## Progres Mingguan

| Tanggal | Minggu | Progres |
| --- | --- | --- |
| 2026-12-13 | Week 4 | Inisialisasi kerangka backend REST API (Node.js 22, Express 4.21.2, `pg`), validasi environment, `GET /api/health`, middleware error, serta dokumentasi kontrak API v0.4. |
| 2026-12-18 | Week 5 | Migrasi 7 tabel PostgreSQL + seed kategori bawaan idempoten, implementasi autentikasi JWT + refresh rotation + RBAC + simulasi paket, pembaruan kontrak API hingga `docs/API_CONTRACT_v0.6.md`, serta endpoint Dashboard terautentikasi `GET /api/dashboard` (terverifikasi pada PostgreSQL lokal; tes backend terakhir 14/14 lulus). |
