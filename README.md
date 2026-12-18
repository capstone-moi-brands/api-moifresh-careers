# MOI Fresh — Careers Backend API (`be-moifresh-careers`)

REST API backend untuk portal karir dan sistem rekrutmen **PT Tangga Hijau Kreasi (MOI Fresh Group)** dengan dukungan autentikasi JWT + cookie `HttpOnly`, manajemen lowongan & lamaran, unggah berkas CV/avatar, skrining CV berbasis AI, notifikasi email, serta dokumentasi Swagger/OpenAPI.

## Tech Stack

- **Runtime & Framework:** Node.js (`>= 24`), Express 5, TypeScript
- **Database & ORM:** PostgreSQL, Prisma ORM v8 (`@prisma/client`, `@prisma/orm-postgres`)
- **Autentikasi & Keamanan:** JWT (`jsonwebtoken`), `bcryptjs`, `cookie-parser`, CORS dinamis (`CLIENT_URL`)
- **File Upload:** `multer` (disajikan statis melalui `/uploads`)
- **AI Screening & Email:** `@google/genai`, layanan eksternal skrining CV, `resend`
- **Dokumentasi API:** `swagger-jsdoc`, `swagger-ui-express`

## Prasyarat

- **Node.js** versi `>= 24`
- Instance **PostgreSQL** aktif

## Instalasi & Menjalankan Lokal

```bash
# 1. Masuk ke direktori backend
cd backend

# 2. Instal dependensi
npm install

# 3. Siapkan file .env (lihat daftar variabel di bawah)

# 4. Inisialisasi / sinkronkan skema database
npm run db:init

# 5. Jalankan server development (watch mode)
npm run dev
```

Server berjalan default pada `http://localhost:3000`.

## Script Tersedia

| Script | Keterangan |
| --- | --- |
| `npm run dev` | Menjalankan server development (`tsx watch src/index.ts`) |
| `npm run build` | Mengompilasi TypeScript ke folder `dist/` (`tsc`) |
| `npm start` | Menjalankan hasil build produksi (`node dist/index.js`) |
| `npm run contract:emit` | Meng-emit artefak kontrak Prisma setelah perubahan `contract.prisma` |
| `npm run db:init` | Inisialisasi state database secara manual (`prisma db init`) |
| `npm run db:update` | Memperbarui state database (`prisma db update`) |

## Variabel Environment (`.env`)

Variabel yang digunakan oleh server dan layanan backend:

- `PORT` — Port server Express (default `3000`)
- `DATABASE_URL` — Connection string PostgreSQL untuk Prisma
- `JWT_SECRET` — Secret key untuk menandatangani token JWT
- `CLIENT_URL` — Daftar origin frontend yang diizinkan CORS, dipisahkan koma (contoh: `https://moibrands.vercel.app`). Origin `http://localhost:5173` selalu diizinkan untuk development lokal.
- `AI_SERVICE_URL` / `MOI_SCREENING_API_URL` / `SCREENING_BASE_URL` & `SCREENING_API_KEY` — Konfigurasi layanan analisis/skrining CV AI
- `RESEND_API_KEY` — API key layanan email Resend untuk mengirim pemberitahuan status lamaran ke pelamar

## Dokumentasi API (Swagger)

Setelah server dijalankan (`npm run dev` atau `npm start`), dokumentasi interaktif tersedia di:

- **Swagger UI:** `http://localhost:3000/api-docs`
- **OpenAPI JSON Spec:** `http://localhost:3000/api-docs.json`

## Ringkasan Endpoint Utama

- **`/api/auth`** — Registrasi pelamar, login, logout, ambil data user aktif (`/user`), serta kelola akun HR (`/hr-accounts`)
- **`/api/profile`** — Ambil & perbarui profil pelamar termasuk upload foto avatar (`multipart/form-data`)
- **`/api/jobs`** — Daftar lowongan publik, detail lowongan, serta CRUD & ubah status lowongan (khusus `HR`)
- **`/api/applications`** — Kirim lamaran + upload CV PDF (khusus `APPLICANT`), riwayat lamaran saya (`/my`, `/me`), manajemen pelamar, ubah status, catatan HRD, dan kirim email status (khusus `HR`)
- **`/api/screenings` & `/api/screening`** — Jalankan skrining AI, hitung ulang (*rescreen*), dan ambil hasil skrining pelamar
- **`/uploads`** — Penyajian file statis untuk berkas hasil unggahan (`uploads/avatars/` dan `uploads/cvs/`)

## Model Database (Prisma)

Didefinisikan pada `src/prisma/contract.prisma`:
- `User` — Akun pelamar & HRD beserta data profil dan `avatarUrl`
- `Job` — Data lowongan pekerjaan, kuota, departemen, dan tenggat waktu
- `Application` — Data lamaran, jawaban kuesioner, `cvUrl`, status seleksi, dan catatan HRD
- `ScreeningResult` — Skor kecocokan AI, ringkasan, kelebihan/kekurangan, rekomendasi, dan saran pertanyaan wawancara

## Catatan Penyimpanan File (`/uploads`)

Saat ini `multer` menyimpan file CV ke `uploads/cvs/` dan avatar ke `uploads/avatars/` pada disk lokal server. Pada platform container *ephemeral* (seperti Railway tanpa Volume), file di disk lokal akan hilang saat container restart atau redeploy sementara path-nya masih tersimpan di database (menyebabkan HTTP 404). Untuk deployment production jangka panjang, disarankan menggunakan persistent volume atau object storage (seperti S3/R2/Supabase Storage).
