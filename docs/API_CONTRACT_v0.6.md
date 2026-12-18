# Kontrak REST API Savers

**Status:** Draft untuk implementasi
**Acuan kebutuhan:** SRS Savers v0.4, terbit 5 Desember 2026
**Kontrak:** v0.6
**Klien:** repository Android `0216_Savers`
**Server:** repository API `0216_API_Savers`

**Revisi v0.2:** Menetapkan `recurring_plan_id` opsional pada request DEPOSIT untuk setoran yang dikonfirmasi dari rencana berkala; pembuatan transaksi, pembaruan saldo, dan pemajuan jadwal dilakukan atomik. Field tersebut bukan kolom baru pada tabel `transactions`.
**Revisi v0.3:** Menetapkan `transactions.id` sebagai kunci idempotensi opsional yang dibuat klien untuk mencegah request DEPOSIT yang sama menggandakan saldo atau memajukan jadwal dua kali setelah timeout.
**Revisi v0.4:** Mengunci batas waktu transaksi, nama query anggaran, status ownership, validasi `current_amount`, envelope dan field sesi, logout idempoten, konfigurasi transport, pagination, target prioritas dashboard, serta bentuk snapshot laporan.
**Revisi v0.5:** Memperjelas aturan validasi kata sandi Register (minimal 8 karakter Unicode dan maksimal 72 byte UTF-8 sesuai batas bcrypt; konfirmasi harus sama) serta Login (email dan password wajib diisi tanpa menerapkan batas minimum Register).
**Revisi v0.6:** Menetapkan payload `GET /api/dashboard`, perhitungan ringkasan bulanan dalam zona waktu `Asia/Jakarta`, target prioritas, serta autentikasi Bearer untuk endpoint dashboard.

Dokumen ini menyelaraskan batas antara aplikasi Android dan backend. SRS v0.4 menjadi sumber kebutuhan. Bentuk envelope JSON dan beberapa nama field respons yang belum ditentukan SRS dicatat sebagai usulan kontrak di sini; keduanya harus dipakai sama oleh klien dan server setelah disepakati.

## 1. Prinsip kontrak

- Prefix endpoint: `/api` sesuai SRS; tidak memakai prefix `/api/v1`. Base URL disediakan melalui konfigurasi `API_BASE_URL` per varian/environment dan nilainya tetap TBD sampai hosting dipilih.
- Transport: HTTPS/TLS dan JSON UTF-8. Semua endpoint terlindungi memakai `Authorization: Bearer <access_token>`, kecuali endpoint autentikasi yang menggunakan kredensial/token di body.
- Nama properti JSON mengikuti `snake_case` agar selaras dengan field SRS dan skema PostgreSQL.
- ID resource adalah UUID. Nominal disimpan sebagai `NUMERIC(15,2)`; pada JSON, nominal dikirim sebagai string desimal agar tidak terkena pembulatan floating point, contoh `"500000.00"`.
- Timestamp memakai ISO-8601 UTC (`Z`). Filter tanggal laporan memakai `YYYY-MM-DD` dan kalender `Asia/Jakarta`.
- `users.id` dari sesi terverifikasi menjadi sumber `user_id`; klien tidak boleh menentukan pemilik resource melalui body/query.
- Semua operasi CRUDS pada kategori, target, transaksi, rencana, dan anggaran memerlukan koneksi. Cache offline hanya untuk Dashboard; arsip laporan lokal dapat dibaca/dihapus tanpa API.
- Deployment demo/produksi wajib HTTPS/TLS. Aplikasi Android native tidak memerlukan CORS; jangan mengaktifkan wildcard CORS. Jika klien browser ditambahkan, origin harus di-allowlist. Timeout jaringan mengikuti konfigurasi klien/server dan perlu disetel saat integrasi.
- Backend memvalidasi sesi, role, ownership, foreign key lintas pemilik, input, dan aturan bisnis. Penyembunyian menu di Android bukan otorisasi.

## 2. Matriks endpoint

| Kelompok | Method dan path | Akses |
|---|---|---|
| Registrasi | `POST /api/auth/register` | Publik; membuat akun `STANDARD` dan sesi |
| Login | `POST /api/auth/login` | Publik |
| Rotasi sesi | `POST /api/auth/refresh` | Refresh token valid |
| Logout | `POST /api/auth/logout` | Refresh token sesi yang akan dicabut; dapat dipanggil worker logout tertunda |
| Simulasi paket | `POST /api/auth/switch-plan` | Sesi aktif; hanya development/demo saat `ENABLE_PLAN_SIMULATION=true` |
| Dashboard | `GET /api/dashboard` | `STANDARD` dan `PRO` |
| Profil | `GET /api/profile`, `PATCH /api/profile` | Sesi aktif; profil sendiri |
| Kategori | `GET /api/categories`, `GET /api/categories/{id}`, `POST /api/categories`, `PUT /api/categories/{id}`, `DELETE /api/categories/{id}` | `STANDARD` dan `PRO`; daftar mencakup kategori bawaan dan milik sendiri |
| Target | `GET /api/targets`, `GET /api/targets/{id}`, `POST /api/targets`, `PUT /api/targets/{id}`, `DELETE /api/targets/{id}` | `STANDARD` dan `PRO`; aturan batas target berlaku |
| Transaksi | `GET /api/transactions`, `GET /api/transactions/{id}`, `POST /api/transactions`, `PUT /api/transactions/{id}`, `DELETE /api/transactions/{id}` | `STANDARD` dan `PRO`; mutasi saldo harus atomik |
| Rencana berkala | `GET /api/recurring-plans`, `GET /api/recurring-plans/{id}`, `POST /api/recurring-plans`, `PUT /api/recurring-plans/{id}`, `DELETE /api/recurring-plans/{id}` | `PRO` aktif; role diverifikasi langsung di PostgreSQL |
| Anggaran | `GET /api/budgets`, `GET /api/budgets/{id}`, `POST /api/budgets`, `PUT /api/budgets/{id}`, `DELETE /api/budgets/{id}` | `PRO` aktif; role diverifikasi langsung di PostgreSQL |
| Ringkasan laporan | `GET /api/reports/summary?from=YYYY-MM-DD&to=YYYY-MM-DD&format=csv` | `STANDARD` dan `PRO` |
| Sumber ekspor PDF | `GET /api/reports/summary?from=YYYY-MM-DD&to=YYYY-MM-DD&format=pdf` | `PRO` aktif; role diverifikasi langsung di PostgreSQL |

### 2.1 Dashboard — `GET /api/dashboard`

Endpoint memerlukan `Authorization: Bearer <access_token>` dan hanya mengembalikan ringkasan milik akun sesi aktif. Bulan berjalan dan seluruh batas tanggal transaksi memakai kalender `Asia/Jakarta`. Nominal dikirim sebagai string desimal.

```json
{
  "data": {
    "as_of": "2026-12-13",
    "timezone": "Asia/Jakarta",
    "savings_total": "125.50",
    "monthly_deposit_total": "125.50",
    "monthly_income_total": "500.00",
    "monthly_expense_total": "200.00",
    "monthly_net_cash_flow": "300.00",
    "priority_target": {
      "id": "d1111111-1111-4111-8111-111111110001",
      "title": "Dana Darurat",
      "current_amount": "125.50",
      "target_amount": "15000000.00",
      "progress_percentage": 0.0,
      "deadline": "2027-12-31",
      "status": "ACTIVE"
    }
  }
}
```

`savings_total` menjumlahkan `saving_targets.current_amount` milik pengguna. Tiga nilai bulanan menjumlahkan transaksi bulan berjalan menurut jenis `DEPOSIT`, `INCOME`, dan `EXPENSE`; `monthly_net_cash_flow` adalah pemasukan dikurangi pengeluaran. `priority_target` adalah target `ACTIVE` dengan deadline paling dekat (seri: `created_at ASC`, lalu `id ASC`) atau `null` bila tidak ada.
Tidak ada resource API untuk membuat/mengelola laporan tersimpan. SRS v0.4 menetapkan file PDF/CSV sebagai file lokal Android; server hanya menyediakan snapshot JSON untuk rentang tanggal. Arsip dibaca dan dihapus melalui penyimpanan lokal Android.

`GET /{id}` dicantumkan untuk operasi baca detail yang disebut dalam SRS. Aturan pagination dan urutan koleksi ditetapkan pada Bagian 6.

## 3. Bentuk sukses dan error

SRS menentukan JSON dan kode HTTP, tetapi belum menentukan envelope umum. Kontrak berikut adalah usulan tunggal untuk dipakai kedua repo:

Respons satu objek:

```json
{
  "data": {
    "id": "d1111111-1111-4111-8111-111111110001"
  }
}
```

Respons daftar:

```json
{
  "data": [],
  "meta": {
    "count": 0,
    "limit": 100,
    "offset": 0,
    "total_count": 0
  }
}
```

Respons error:

```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Periksa kembali data yang dimasukkan.",
    "fields": {
      "amount": "Nominal harus lebih besar dari 0."
    }
  }
}
```

Pesan yang dilihat pengguna berbahasa Indonesia. Detail internal, query SQL, stack trace, token, dan data pengguna lain tidak dikembalikan.

| HTTP | Makna pada API Savers |
|---|---|
| `200` | Baca atau mutasi sukses; DELETE memakai `200` dengan envelope sukses |
| `201` | Resource berhasil dibuat |
| `400` | JSON rusak, query/format request tidak dapat dibaca |
| `401` | Sesi/kredensial/token tidak valid, kedaluwarsa, dicabut, atau akun nonaktif; autentikasi gagal memakai pesan generik |
| `403` | Role tidak berhak, simulasi paket dimatikan, resource bukan milik pengguna, atau batas target STANDARD tercapai |
| `404` | Resource yang diminta tidak ditemukan |
| `409` | Konflik unik atau integritas referensial, misalnya kategori/target tidak dapat dihapus karena masih dirujuk |
| `422` | Data dapat dibaca tetapi melanggar aturan nilai/tanggal/bisnis atau batas laporan |
| `429` | Rate limit; wajib menyertakan `Retry-After` dalam detik |
| `500` | Kegagalan internal; mutasi atomik di-rollback dan tidak boleh memberi hasil sukses parsial |

Untuk resource yang ada tetapi bukan milik akun aktif, API membalas `403` sesuai DBR-OWN-1. `404` dipakai jika resource memang tidak ditemukan.

## 4. Autentikasi dan role

### 4.1 Register

`POST /api/auth/register`

```json
{
  "name": "Ridho Faiq Ahmad",
  "email": "ridho@example.com",
  "password": "minimal-8-karakter",
  "confirm_password": "minimal-8-karakter"
}
```

- `name`: setelah trim, 1–100 karakter.
- `email`: format email valid, maksimal 150 karakter; backend menyimpan bentuk `LOWER(TRIM(email))` dan memastikan unik.
- `password`: minimal 8 karakter Unicode dan maksimal 72 byte UTF-8 sesuai batas bcrypt; konfirmasi harus sama (`confirm_password == password`).
- Backend membuat akun `STANDARD`, hash password dengan bcrypt cost 12, menerbitkan token, dan menyimpan akun serta hash refresh token dalam satu transaksi SQL.
- Duplikasi email: `409`; validasi: `400/422`; rate limit: `429` + `Retry-After`.

### 4.2 Login dan token

`POST /api/auth/login`

```json
{"email":"ridho@example.com","password":"<kata-sandi-pengguna>"}
```

- Validasi input: `email` dan `password` wajib diisi (tidak kosong); aturan panjang minimum Register (8 karakter Unicode) tidak berlaku pada form maupun endpoint Login.

Respons sesi:

```json
{
  "data": {
    "access_token": "<jwt>",
    "access_token_expires_in": 900,
    "refresh_token": "<opaque-256-bit-token>",
    "refresh_token_expires_at": "2026-12-20T08:00:00Z",
    "user": {
      "id": "11111111-1111-4111-8111-111111110001",
      "name": "Ridho Faiq Ahmad",
      "email": "ridho@example.com",
      "role": "STANDARD"
    }
  }
}
```

- Access JWT berlaku 15 menit dan memuat sekurang-kurangnya `user_id` dan `role`.
- Refresh token adalah token acak kriptografis 256-bit, berlaku 7 hari. Server menyimpan SHA-256-nya, bukan nilai asli.
- Klien menyimpan token dengan AES-256-GCM dan kunci Android Keystore. Password tidak pernah dikembalikan.
- Kredensial salah dan akun nonaktif memberi `401` dengan `AUTHENTICATION_FAILED` dan pesan generik agar status email tidak bocor.
- Register/login/refresh dibatasi 10 request per 60 detik per IP; kelebihan batas memberi `429` dan `Retry-After`.

### 4.3 Refresh rotation

`POST /api/auth/refresh`

```json
{"refresh_token":"<current-refresh-token>"}
```

Refresh token valid yang belum kedaluwarsa/dicabut ditukar atomik menjadi pasangan baru. Token lama diberi `revoked_at`; token baru disimpan sebagai hash. Klaim role baru diambil dari database. Jika akun tidak aktif, request mengembalikan `401 AUTHENTICATION_FAILED`. Pemakaian ulang token yang sudah dicabut dianggap replay: cabut seluruh sesi aktif pengguna dan kembalikan `401 REFRESH_TOKEN_INVALID`. Token tidak dikenal, kedaluwarsa, atau dicabut juga mengembalikan `401 REFRESH_TOKEN_INVALID`.

### 4.4 Logout online dan offline

`POST /api/auth/logout`

```json
{"refresh_token":"<refresh-token-to-revoke>"}
```

Endpoint mencabut refresh token dengan membandingkan SHA-256 dan menandai `revoked_at`. Body hilang atau malformed menghasilkan `400`. Token tidak dikenal, kedaluwarsa, atau sudah dicabut tetap menghasilkan `200` tanpa mengungkap status token (logout idempoten), sehingga worker dapat menutup pekerjaan secara terminal. Logout Android menghapus token/cache sesi lokal segera. Saat offline, Android menyimpan salinan refresh token yang masih perlu dicabut dalam antrean lokal terenkripsi dan mengirimkannya ke endpoint ini melalui WorkManager saat koneksi tersedia. Worker menghapus antrean secara terminal setelah `200` atau waktu token lewat `expires_at`; gangguan sementara/`5xx`/`429` dicoba ulang dengan backoff.

Access JWT bersifat stateless: logout tidak membatalkan JWT yang telah terbit, sehingga token tersebut dapat berlaku sampai kedaluwarsa alami, paling lama 15 menit. Refresh token yang dicabut tidak dapat memperpanjang sesi.

### 4.5 Simulasi perubahan paket

`POST /api/auth/switch-plan`

Body:

```json
{"target_role":"PRO"}
```

Endpoint hanya aktif di development/demo saat `ENABLE_PLAN_SIMULATION=true`; production wajib membalas `403`. Backend mengubah role pengguna yang terautentikasi, mencabut semua refresh token aktif, lalu menerbitkan pasangan token baru dengan role terkini. Downgrade tidak menghapus rencana, anggaran, PDF lokal, atau target yang sudah ada. API PRO menjadi `403`; Android membatalkan pengingat lokal. Data dan file lama tetap dapat dibaca sesuai aturan SRS.

## 5. Kontrak data resource

Field berikut memakai nama SRS. Field sistem (`id`, `user_id`, `created_at`, role, dan saldo turunan) tidak boleh dipercaya dari body klien.

### 5.1 Profil

`GET /api/profile` mengembalikan profil sendiri: `id`, `name`, `email`, `role`, `preferences`.
`PATCH /api/profile` menerima `name` dan/atau `preferences`; email read-only.

- `name`: 1–100 karakter setelah trim.
- `preferences`: objek JSON root, maksimal 16 KB; array, primitif, JSON rusak, atau payload terlalu besar ditolak.

### 5.2 Kategori

Resource `categories`: `id`, `user_id` nullable (NULL berarti kategori bawaan), `name`, `type`, `icon`, `color_hex`, `metadata`, `created_at`.

- `type`: `INCOME`, `EXPENSE`, `SAVING`.
- Create/update kategori pribadi: `name` 1–80 karakter; `icon` opsional maksimal 50; `color_hex` opsional `#RRGGBB`; `metadata` objek JSON maksimal 16 KB.
- GET/search mengembalikan kategori bawaan dan kategori milik pengguna saja; kategori bawaan tidak dapat diubah/dihapus.
- Filter: `q` untuk nama, `type` untuk jenis.
- Delete atau perubahan `type` ditolak `409` bila kategori telah direferensikan target, transaksi, atau anggaran.

### 5.3 Target tabungan

Resource `saving_targets`: `id`, `user_id`, `category_id`, `title`, `target_amount`, `current_amount`, `deadline`, `status`, `custom_fields`, `created_at`.

- Create menerima `category_id`, `title`, `target_amount`, `deadline`, `custom_fields`; `current_amount` selalu diisi server `0.00`.
- `category_id` harus menunjuk kategori `SAVING` bawaan atau milik pengguna yang sama.
- `title`: 1–120 karakter; `target_amount`: `0.01`–`9,999,999,999,999.99`; `deadline` tidak lebih awal dari tanggal sekarang di `Asia/Jakarta`; `custom_fields` objek JSON maksimal 16 KB.
- `current_amount` read-only, dihitung dari transaksi DEPOSIT. Jika dikirim saat create atau update, request ditolak `422`; DTO Android untuk create/update tidak boleh menyertakan field ini.
- `status`: `ACTIVE`, `COMPLETED`, `PAUSED`. Hanya target `ACTIVE` menerima DEPOSIT. Status `COMPLETED`/`PAUSED` mengikuti FR-TGT-6; transisi `PAUSED → ACTIVE` wajib validasi batas.
- STANDARD maksimum 3 target `ACTIVE`; PRO tidak dibatasi. Create dan reaktivasi STANDARD yang menaikkan jumlah aktif menjadi lebih dari 3 ditolak `403`. Batas diperiksa dalam transaksi SQL dengan row lock pada `users`.
- Delete target dengan DEPOSIT ditolak `409`. Target tanpa DEPOSIT boleh dihapus; rencana berkala yang mengacu target tersebut ikut terhapus sesuai `ON DELETE CASCADE`.
- Filter: `q` judul, `status`, `category_id`.

### 5.4 Transaksi

Resource `transactions`: `id`, `user_id`, `target_id` nullable, `category_id`, `type`, `amount`, `note`, `transaction_date`, `extra_attributes`, `created_at`.

- `type`: `DEPOSIT`, `INCOME`, `EXPENSE`.
- `amount`: `0.01`–`9,999,999,999,999.99`; `note` opsional maksimal 500 karakter; `extra_attributes` objek JSON maksimal 16 KB.
- `transaction_date` tidak boleh lebih besar dari waktu validasi server ditambah toleransi 5 menit (`NOW() + INTERVAL '5 minutes'`), sesuai FR-TRX-1/3 SRS. UC-08 di SRS menyebut batas ketat `CURRENT_TIMESTAMP`; untuk kontrak implementasi ini, aturan rinci FR menjadi acuan dan perbedaan internal SRS dicatat sebagai inkonsistensi dokumentasi.
- `DEPOSIT`: `target_id` wajib menunjuk target `ACTIVE` milik pengguna; kategori harus `SAVING` milik pengguna atau bawaan.
- Untuk `POST /api/transactions`, klien boleh mengirim `id` berupa UUID yang dibuat sekali saat pengguna mengonfirmasi simpan. Klien wajib menggunakan ID dan payload yang sama ketika mengulangi request yang hasilnya belum diketahui. Jika ID belum ada, server membuat transaksi menggunakan ID itu; bila `id` tidak dikirim, server membuat UUID sesuai default database.
- Jika ID yang sama sudah tercatat untuk pengguna yang sama dan seluruh field transaksi tersimpan sama, server mengembalikan transaksi yang sudah ada dengan `200` tanpa mengubah saldo/status atau memajukan jadwal lagi. Jika ID sama dipakai dengan field transaksi berbeda, server mengembalikan `409 Conflict`. ID transaksi milik pengguna lain tidak boleh dibaca melalui mekanisme ini.
- Untuk setoran yang dicatat dari kartu rencana berkala, request `POST /api/transactions` boleh menyertakan `recurring_plan_id`. Field ini hanya konteks request dan tidak menambah kolom pada tabel `transactions`.
- `INCOME`: `target_id = null`, kategori bertipe `INCOME` milik pengguna atau bawaan.
- `EXPENSE`: `target_id = null`, kategori bertipe `EXPENSE` milik pengguna atau bawaan.
- Mutasi DEPOSIT (create/update/delete/perpindahan target) wajib memakai satu SQL transaction. Target terkait dikunci `FOR UPDATE` dalam urutan UUID deterministik; nilai `current_amount` dan status target direkonsiliasi bersama transaksi agar tidak ada saldo parsial/lost update.
- Jika `recurring_plan_id` dikirim, backend memverifikasi role PRO aktif di database, plan aktif dan milik pengguna, target plan sama dengan `target_id`, serta target sedang `ACTIVE`. Dalam SQL transaction yang sama backend mencatat DEPOSIT, memperbarui saldo/status target, lalu memajukan `next_run_date` berdasarkan `frequency` dan `schedule_config` (termasuk aturan `anchor_day` untuk MONTHLY). Jika salah satu langkah gagal, seluruh operasi di-ROLLBACK. Request tanpa `recurring_plan_id` tidak mengubah rencana berkala.
- Pemeriksaan duplikasi berdasarkan `id` dilakukan sebelum mutasi bisnis. Request ulang yang sudah sukses tidak boleh mengulang efek saldo maupun efek jadwal. Android tidak membuat UUID baru untuk retry atas satu aksi konfirmasi yang sama.
- Aplikasi hanya mengirim `recurring_plan_id` setelah pengguna menekan konfirmasi simpan dari alur “Catat Setoran”; pengingat lokal sendiri tidak pernah memanggil pembuatan transaksi.
- Filter: `q` untuk note, `type`, `category_id`, `from`, `to`. Read riwayat diurutkan `transaction_date` terbaru dahulu.

Contoh body setoran biasa:

```json
{
  "id": "e1111111-1111-4111-8111-111111110010",
  "type": "DEPOSIT",
  "target_id": "d1111111-1111-4111-8111-111111110001",
  "category_id": "c0000000-0000-4000-8000-000000000001",
  "amount": "500000.00",
  "transaction_date": "2026-12-12T01:00:00Z",
  "note": "Setoran dana darurat",
  "extra_attributes": {}
}
```

Contoh body setoran yang dikonfirmasi dari rencana berkala menambahkan konteks request:

```json
{
  "id": "e2222222-2222-4222-8222-222222220010",
  "type": "DEPOSIT",
  "target_id": "d2222222-2222-4222-8222-222222220002",
  "category_id": "c2222222-2222-4222-8222-222222220004",
  "recurring_plan_id": "f2222222-2222-4222-8222-222222220001",
  "amount": "500000.00",
  "transaction_date": "2026-12-12T01:00:00Z",
  "note": "Setoran dari rencana berkala",
  "extra_attributes": {}
}
```

### 5.5 Rencana setoran berkala (PRO)

Resource `recurring_plans`: `id`, `user_id`, `target_id`, `title`, `amount`, `frequency`, `next_run_date`, `is_active`, `schedule_config`, `created_at`.

- Semua operasi endpoint memeriksa `users.role = PRO` dan `is_active = true` langsung di PostgreSQL; STANDARD mendapat `403`.
- Target harus milik pengguna yang sama. `title`: 1–120 karakter; `amount`: rentang nominal SRS; `frequency`: `DAILY`, `WEEKLY`, `MONTHLY`; `next_run_date` tidak lampau pada tanggal lokal; `schedule_config` objek JSON maksimal 16 KB.
- Reminder dijadwalkan oleh Android secara lokal (default 08:00 `Asia/Jakarta`). API tidak membuat transaksi otomatis. Pengguna harus mengonfirmasi DEPOSIT.
- Jadwal bulanan mempertahankan `anchor_day`; tanggal berikutnya dihitung `min(anchor_day, last_day_of_month)` agar tanggal 29/30/31 tidak mengalami date drift.
- Filter: `q` judul, `frequency`, `is_active`.
- Downgrade ke STANDARD menolak akses API PRO (`403`) tetapi tidak menghapus baris rencana.

### 5.6 Anggaran bulanan (PRO)

Resource `monthly_budgets`: `id`, `user_id`, `category_id`, `period_month`, `period_year`, `limit_amount`, `alert_rules`, `created_at`; response baca juga menyertakan nilai kalkulasi `spent_amount`, `remaining_amount`, `usage_percent`, `alert_status`.

- Semua operasi endpoint memeriksa role aktif PRO langsung di PostgreSQL; STANDARD mendapat `403`.
- `category_id` harus kategori EXPENSE bawaan atau milik pengguna yang sama.
- `period_month`: 1–12; `period_year`: `>= 2024` (tanpa batas maksimum, sesuai SRS v0.4); `limit_amount`: `0.01`–`9,999,999,999,999.99`.
- Kombinasi `(user_id, category_id, period_month, period_year)` unik; duplikasi `409`.
- `alert_rules` maksimal 16 KB; `{}` atau tidak dikirim saat create dinormalisasi menjadi `{"warning_percent":80,"critical_percent":100}`. Syarat: angka dan `0 <= warning_percent < critical_percent <= 100`.
- `spent_amount` adalah jumlah EXPENSE untuk kategori dan bulan/tahun di `Asia/Jakarta`; perubahan transaksi langsung tercermin. `remaining_amount` boleh negatif. `usage_percent` boleh di atas 100; `alert_status` ialah `NORMAL`, `WARNING`, atau `CRITICAL` sesuai ambang.
- Anggaran hanya memantau dan memberi peringatan; pengeluaran tetap dapat dicatat saat melebihi 100%.
- Filter: `category_id`/nama kategori, `period_month`, `period_year`.

### 5.7 Snapshot laporan (data API; file lokal)

`GET /api/reports/summary?from=...&to=...&format=csv|pdf` mengembalikan JSON historis untuk dirender menjadi file lokal Android. Tidak ada tabel `reports` atau `saved_reports` di skema SRS v0.4.

- Tanggal inklusif: `from <= to <= CURRENT_DATE` pada `Asia/Jakarta`; rentang maksimal 366 hari.
- Maksimal 5.000 baris transaksi dan payload/hasil file maksimal 10 MB; di luar batas ditolak `422` dengan anjuran mempersempit rentang.
- Summary setidaknya memuat total INCOME, EXPENSE, arus kas bersih, total DEPOSIT periode, rincian transaksi periode, dan saldo historis per target pada akhir tanggal `to`.
- Transaksi dipilih pada `[start_of_day(from), end_of_day(to)]` Asia/Jakarta. Saldo target historis dihitung dari DEPOSIT dengan `transaction_date <= end_of_day(to)`, tidak memakai saldo saat ini.
- `format=csv` dapat dipakai STANDARD dan PRO. `format=pdf` hanya PRO dan pemeriksaan role harus membaca PostgreSQL saat request.
- Respons tetap JSON sesuai IR-COM-1; aplikasi Android membuat file atomik `.tmp` lalu rename ke `Context.filesDir/reports/`. Aplikasi tidak mengirim file lokal ke backend.

Bentuk respons stabil:

```json
{
  "data": {
    "from": "2026-12-01",
    "to": "2026-12-31",
    "timezone": "Asia/Jakarta",
    "summary": {
      "income_total": "0.00",
      "expense_total": "0.00",
      "net_cash_flow": "0.00",
      "deposit_total": "0.00"
    },
    "transactions": [],
    "target_balances_as_of_to": []
  }
}
```

Setiap elemen `target_balances_as_of_to` memuat `target_id`, `title`, `balance`, `target_amount`, dan `status`; saldo adalah saldo historis pada akhir tanggal `to`.

## 6. Filter, pagination, dan urutan

SRS v0.4 menentukan filter `q`, `type`, `status`, `category_id`, `from`, `to`, `frequency`, `is_active`, `period_month`, dan `period_year` sesuai resource di atas. Untuk `/api/budgets`, gunakan `period_month` dan `period_year` (Activity Diagram SRS memakai alias `month`/`year`, tetapi nama tabel dan Bab 5–6 menjadi acuan kontrak). Nilai query harus di-URL-encode. Pencarian nama/catatan memakai perilaku case-insensitive (`ILIKE`) sebagaimana SRS.

Semua endpoint daftar mendukung `limit` dan `offset`: default `limit=100`, maksimum `100`; default `offset=0`. Respons `meta` berisi `count` (jumlah item pada halaman), `limit`, `offset`, dan `total_count` (jumlah total setelah filter). Jika parameter tidak valid, API membalas `400`.

Urutan default deterministik: transaksi `transaction_date DESC, id DESC`; kategori, target, rencana berkala, dan anggaran `created_at DESC, id DESC`. Klien harus menggunakan `total_count` untuk mengetahui apakah masih ada halaman.

Untuk Dashboard, `priority_target` adalah target `ACTIVE` dengan deadline terdekat; seri diputuskan oleh `created_at ASC`, lalu `id ASC`. Jika tidak ada target aktif, nilainya `null`.

## 7. Aturan umum validasi data dinamis

Enam properti JSONB berikut harus berupa objek JSON di root, maksimal 16 KB setelah serialisasi UTF-8; array, string, angka, boolean, `null`, JSON rusak, dan payload lebih besar ditolak tanpa mutasi parsial:

| Tabel | Field |
|---|---|
| `users` | `preferences` |
| `categories` | `metadata` |
| `saving_targets` | `custom_fields` |
| `transactions` | `extra_attributes` |
| `recurring_plans` | `schedule_config` |
| `monthly_budgets` | `alert_rules` |

## 8. Aturan respons dan transaksi atomik

- Create sukses: `201`; read/update/delete sukses: `200`.
- Email dinormalisasi `LOWER(TRIM(email))` dan unik.
- Seluruh resource privat di-scope dengan ID user dari access token; relasi kategori/target wajib berasal dari user yang sama atau kategori bawaan yang diizinkan.
- `saving_targets.current_amount = SUM(transactions.amount WHERE type='DEPOSIT' AND target_id=saving_targets.id)` selalu benar setelah COMMIT.
- Seluruh mutasi transaksi yang memengaruhi saldo/target berjalan dalam transaksi SQL yang sama; kegagalan apa pun menyebabkan ROLLBACK.
- Target STANDARD dibatasi melalui lock user, bukan hanya pemeriksaan jumlah sebelum INSERT.
- Kategori terpakai dan target dengan setoran tidak dapat dihapus (`409`). Target tanpa setoran menghapus rencana terkait secara cascade.
- Semua endpoint PRO membaca role dan status aktif terbaru dari PostgreSQL. Klaim role dalam JWT tidak cukup untuk endpoint PRO.
- Auth rate limit: 10 request / 60 detik / IP untuk register, login, refresh; sertakan `Retry-After`.

## 9. Hal yang masih perlu dikonfigurasi

Keputusan perilaku API untuk tahap ini sudah ditetapkan di atas. Nilai operasional yang belum tersedia dan tidak boleh ditebak:

1. Base URL lokal/demo/produksi (`API_BASE_URL`), penyedia PostgreSQL cloud, dan hosting backend.
2. Sertifikat TLS dan nilai timeout konkret untuk klien/server.
3. CORS hanya jika kelak ada klien browser; daftar origin harus eksplisit.
4. Secret JWT dan kredensial database dikelola melalui environment/secret store dan tidak dimasukkan ke kontrak atau Git.

Catatan konsistensi SRS: nama query pada diagram anggaran (`month`/`year`) berbeda dari nama field dan filter yang dipakai di bagian data (`period_month`/`period_year`); kontrak memilih nama kedua. Batas `transaction_date` di UC-08 juga berbeda dari FR-TRX-1/3; kontrak memakai toleransi 5 menit dari FR rinci.

## 10. Checklist implementasi bersama

- [ ] Backend mengimplementasikan rute dan aturan sesuai tabel endpoint.
- [ ] Mobile memakai request/response, enum, timezone, dan aturan validasi yang sama.
- [ ] Otorisasi diuji terhadap akses silang user dan downgrade PRO yang langsung berlaku.
- [ ] Mutasi DEPOSIT diuji untuk create, update, delete, dan seluruh perpindahan jenis/target secara atomik.
- [ ] Seluruh skenario sukses, validasi, konflik, offline, rate limit, dan JSONB diuji.
- [ ] Versi kontrak pada kedua repository diperbarui bila SRS atau API berubah.
