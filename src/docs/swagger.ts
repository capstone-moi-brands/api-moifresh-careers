import { Application, Request, Response } from "express";
import swaggerUi from "swagger-ui-express";

// Operasi re-screening dipakai untuk dua jalur: kanonik router
// (`/api/screenings/...`) dan alias singular (`/api/screening/...`) yang diminta klien.
const rescreenScreeningOperation = {
  post: {
    tags: ["AI Screening"],
    summary: "Menjalankan Ulang AI Screening (Khusus HR)",
    description:
      "Mengambil ulang lamaran beserta data lowongan terbaru dari database, menjalankan ulang AI screening dengan konteks lowongan terkini, lalu menyimpan (upsert) hasilnya ke ScreeningResult lamaran tersebut.",
    security: [{ bearerAuth: [] }],
    parameters: [
      {
        name: "applicationId",
        in: "path",
        required: true,
        description: "ID Lamaran Kerja (UUID)",
        schema: { type: "string" },
      },
    ],
    responses: {
      "200": {
        description: "Screening AI berhasil dijalankan ulang",
        content: {
          "application/json": {
            schema: {
              type: "object",
              properties: {
                message: { type: "string" },
                screening: { $ref: "#/components/schemas/ScreeningResult" },
              },
            },
          },
        },
      },
      "400": { description: "ID lamaran tidak valid" },
      "401": { description: "Tidak terotentikasi" },
      "403": { description: "Akses ditolak (Bukan role HR)" },
      "404": { description: "Lamaran tidak ditemukan" },
      "503": { description: "Layanan screening sedang tidak tersedia" },
    },
  },
};

// Operasi pembaruan profil dipakai oleh PUT /api/profile dan alias PATCH /api/profile
// (keduanya menuju handler yang sama).
const updateProfileOperation = {
  tags: ["Profile"],
  summary: "Memperbarui Profil Pengguna (PUT/PATCH)",
  description:
    "Memperbarui profil user yang sedang login (partial update). Menerima application/json maupun multipart/form-data (untuk unggah berkas foto profil). Semua field OPSIONAL: hanya field yang dikirim yang diubah.",
  security: [{ bearerAuth: [] }],
  requestBody: {
    required: true,
    content: {
      "application/json": {
        schema: { $ref: "#/components/schemas/UpdateProfileRequest" },
      },
      "multipart/form-data": {
        schema: {
          type: "object",
          properties: {
            name: { type: "string", description: "Nama lengkap pengguna" },
            phone: { type: "string", description: "Nomor telepon/WhatsApp" },
            location: { type: "string", description: "Lokasi/kota domisili" },
            isFreshGraduate: {
              type: "boolean",
              description: "Penanda Fresh Graduate (true/false)",
            },
            careerHistory: {
              type: "string",
              description: "Riwayat karir (string JSON array/objek)",
            },
            education: {
              type: "string",
              description: "Riwayat pendidikan (string JSON array/objek)",
            },
            certifications: {
              type: "string",
              description: "Lisensi & sertifikasi (string JSON array/objek)",
            },
            skills: {
              type: "string",
              description: "Keahlian (string JSON array string)",
            },
            avatarUrl: {
              type: "string",
              description: "URL/path foto profil bila tidak mengunggah berkas",
            },
            avatar: {
              type: "string",
              format: "binary",
              description: "Berkas foto profil (JPG/PNG/WEBP/GIF, maks. 3MB)",
            },
          },
        },
      },
    },
  },
  responses: {
    "200": {
      description: "Profil berhasil diperbarui",
      content: {
        "application/json": {
          schema: {
            type: "object",
            properties: {
              message: {
                type: "string",
                example: "Profil berhasil diperbarui!",
              },
              user: { $ref: "#/components/schemas/User" },
            },
          },
        },
      },
    },
    "400": {
      description:
        "Tidak ada field profil yang dikirim, atau format berkas tidak valid",
    },
    "401": { description: "Tidak terotentikasi" },
    "404": { description: "User tidak ditemukan" },
  },
};

export const swaggerSpec = {
  openapi: "3.0.0",
  info: {
    title: "MOI Brands Careers API",
    version: "1.0.0",
    description:
      "Dokumentasi lengkap REST API untuk Job Portal & Recruitment System MOI Brands. Dilengkapi dengan otentikasi JWT, manajemen lowongan, pelamaran kerja (upload CV), dan evaluasi AI Screening.",
    contact: {
      name: "MOI Brands Tech Team",
    },
  },
  servers: [
    {
      url: "http://localhost:3000",
      description: "Development Server",
    },
  ],
  components: {
    securitySchemes: {
      bearerAuth: {
        type: "http",
        scheme: "bearer",
        bearerFormat: "JWT",
        description: "Masukkan JWT Token dengan format: Bearer <token>",
      },
      cookieAuth: {
        type: "apiKey",
        in: "cookie",
        name: "token",
        description:
          'JWT disimpan pada HttpOnly cookie bernama "token" dan dikirim otomatis oleh browser setelah login.',
      },
    },
    schemas: {
      User: {
        type: "object",
        properties: {
          id: {
            type: "string",
            format: "uuid",
            example: "123e4567-e89b-12d3-a456-426614174000",
          },
          name: { type: "string", example: "John Doe" },
          email: {
            type: "string",
            format: "email",
            example: "johndoe@moibrands.com",
          },
          role: {
            type: "string",
            enum: ["HR", "APPLICANT"],
            example: "APPLICANT",
          },
          phone: {
            type: "string",
            nullable: true,
            description: "Nomor telepon/WhatsApp pengguna",
            example: "081234567890",
          },
          location: {
            type: "string",
            nullable: true,
            description: "Lokasi/kota domisili pengguna",
            example: "Jakarta Selatan",
          },
          avatarUrl: {
            type: "string",
            nullable: true,
            description:
              "URL/path foto profil (mis. /uploads/avatars/avatar-1712345678.jpg)",
            example: "/uploads/avatars/avatar-1712345678.jpg",
          },
          isFreshGraduate: {
            type: "boolean",
            nullable: true,
            default: false,
            description: "Penanda apakah pengguna Fresh Graduate",
            example: true,
          },
          careerHistory: {
            type: "object",
            nullable: true,
            description:
              "Riwayat karir/pengalaman kerja (JSON bebas: array/objek)",
            additionalProperties: true,
          },
          education: {
            type: "object",
            nullable: true,
            description: "Riwayat pendidikan (JSON bebas: array/objek)",
            additionalProperties: true,
          },
          certifications: {
            type: "object",
            nullable: true,
            description: "Lisensi & sertifikasi (JSON bebas: array/objek)",
            additionalProperties: true,
          },
          skills: {
            type: "object",
            nullable: true,
            description: "Keahlian (JSON bebas: array string/objek)",
            additionalProperties: true,
          },
          createdAt: { type: "string", format: "date-time" },
        },
      },
      UpdateProfileRequest: {
        type: "object",
        description:
          "Payload pembaruan profil (partial update). SEMUA field opsional: hanya field yang dikirim yang diubah. Field JSON (careerHistory, education, certifications, skills) menerima objek/array (application/json) atau string JSON (multipart/form-data).",
        properties: {
          name: {
            type: "string",
            description: "Nama lengkap pengguna",
            example: "Budi Santoso",
          },
          phone: {
            type: "string",
            nullable: true,
            description: "Nomor telepon/WhatsApp",
            example: "081234567890",
          },
          location: {
            type: "string",
            nullable: true,
            description: "Lokasi/kota domisili",
            example: "Bandung",
          },
          avatarUrl: {
            type: "string",
            nullable: true,
            description:
              "URL/path foto profil. Dapat diisi langsung, atau diunggah sebagai berkas gambar pada multipart/form-data (field apa pun, mis. avatar/photo/file).",
            example: "/uploads/avatars/avatar-1712345678.jpg",
          },
          isFreshGraduate: {
            type: "boolean",
            nullable: true,
            description: "Penanda Fresh Graduate",
            example: true,
          },
          careerHistory: {
            type: "object",
            nullable: true,
            description:
              "Riwayat karir/pengalaman kerja (array/objek JSON atau string JSON)",
            additionalProperties: true,
            example: [
              { company: "MOI Brands", role: "Barista", year: "2023-2024" },
            ],
          },
          education: {
            type: "object",
            nullable: true,
            description:
              "Riwayat pendidikan (array/objek JSON atau string JSON)",
            additionalProperties: true,
            example: [
              { school: "SMK Negeri 1", degree: "SMA/SMK", year: "2022" },
            ],
          },
          certifications: {
            type: "object",
            nullable: true,
            description:
              "Lisensi & sertifikasi (array/objek JSON atau string JSON)",
            additionalProperties: true,
            example: [
              {
                name: "Barista Certification",
                issuer: "MOI Academy",
                year: "2024",
              },
            ],
          },
          skills: {
            type: "array",
            nullable: true,
            description: "Keahlian (array string atau string JSON)",
            items: { type: "string" },
            example: ["Customer Service", "Latte Art", "POS System"],
          },
        },
      },
      Job: {
        type: "object",
        properties: {
          id: {
            type: "string",
            format: "uuid",
            example: "123e4567-e89b-12d3-a456-426614174001",
          },
          title: { type: "string", example: "Social Media Specialist" },
          description: {
            type: "string",
            example:
              "Bertanggung jawab mengelola strategi konten sosial media.",
          },
          requirements: {
            type: "string",
            example: "Pengalaman min. 1 tahun di digital marketing.",
          },
          brand: { type: "string", example: "MOI Fresh" },
          status: { type: "string", enum: ["OPEN", "CLOSED"], example: "OPEN" },
          createdAt: { type: "string", format: "date-time" },
        },
      },
      Application: {
        type: "object",
        properties: {
          id: {
            type: "string",
            format: "uuid",
            example: "123e4567-e89b-12d3-a456-426614174002",
          },
          userId: { type: "string", format: "uuid" },
          jobId: { type: "string", format: "uuid" },
          cvUrl: { type: "string", example: "/uploads/cvs/cv-1712345678.pdf" },
          status: {
            type: "string",
            enum: ["PENDING", "SCREENED", "INTERVIEW", "ACCEPTED", "REJECTED"],
            example: "INTERVIEW",
            description:
              "Tahap seleksi. PENDING=menunggu, SCREENED=lolos screening, INTERVIEW=wawancara, ACCEPTED=diterima, REJECTED=ditolak.",
          },
          hrMessage: {
            type: "string",
            nullable: true,
            description:
              "Pesan/catatan HRD terbaru yang ditampilkan ke pelamar.",
            example:
              "Selamat! Anda lolos ke tahap wawancara. Tim kami akan menghubungi Anda.",
          },
          hrNote: {
            type: "string",
            nullable: true,
            description:
              "Cermin (mirror) dari hrMessage agar kompatibel dengan field hrNote.",
          },
          statusUpdatedAt: {
            type: "string",
            format: "date-time",
            nullable: true,
            description: "Waktu terakhir status/pesan HRD diperbarui.",
          },
          expectedSalary: {
            type: "string",
            nullable: true,
            example: "5000000",
          },
          qualification: {
            type: "string",
            nullable: true,
            example: "S1 Teknik Informatika",
          },
          coverLetter: {
            type: "string",
            nullable: true,
            example: "Saya sangat tertarik dengan posisi ini...",
          },
          questionnaireAnswers: {
            type: "string",
            nullable: true,
            description:
              "Jawaban kuesioner pelamar (disimpan sebagai string JSON)",
            example: '{"bersedia_shift":"ya"}',
          },
          screeningStatus: {
            type: "string",
            enum: ["PENDING", "PROCESSING", "COMPLETED", "FAILED", "SKIPPED"],
            example: "COMPLETED",
            description:
              "Status proses AI screening otomatis. FAILED berarti layanan AI gagal/timeout (lamaran tetap tersimpan) dan screening bisa dijalankan ulang oleh HR.",
          },
          screeningError: {
            type: "string",
            nullable: true,
            description:
              "Alasan kegagalan screening bila screeningStatus = FAILED.",
            example: null,
          },
          createdAt: { type: "string", format: "date-time" },
          user: { $ref: "#/components/schemas/User" },
          job: { $ref: "#/components/schemas/Job" },
          screeningResult: { $ref: "#/components/schemas/ScreeningResult" },
        },
      },
      ScreeningResult: {
        type: "object",
        properties: {
          id: { type: "string", format: "uuid" },
          applicationId: { type: "string", format: "uuid" },
          aiScore: { type: "integer", minimum: 0, maximum: 100, example: 88 },
          aiInsight: {
            type: "string",
            description:
              "Narasi analisis AI lengkap (multi-bagian) untuk dibaca HRD.",
            example:
              "Ringkasan: Layak dipertimbangkan...\n\nKelebihan / Poin Kuat:\n- ...\n\nRekomendasi Keputusan: DISARANKAN untuk dilanjutkan...",
          },
          decision: { type: "string", nullable: true, example: "DITERIMA" },
          decisionThreshold: { type: "integer", nullable: true, example: 65 },
          scoreJustification: {
            type: "string",
            nullable: true,
            description: "Alasan/justifikasi penilaian skor kecocokan (0-100).",
          },
          summary: {
            type: "string",
            nullable: true,
            description: "Ringkasan singkat untuk HRD.",
          },
          strengths: {
            type: "string",
            nullable: true,
            description:
              "Daftar kelebihan/poin kuat kandidat (string JSON array).",
            example: '["Menguasai skill inti posisi: Recruitment"]',
          },
          gaps: {
            type: "string",
            nullable: true,
            description:
              "Daftar kekurangan/catatan risiko (gap) (string JSON array).",
            example: '["Belum terlihat penguasaan skill wajib: HRIS"]',
          },
          recommendation: {
            type: "string",
            nullable: true,
            description: "Rekomendasi keputusan untuk HRD.",
          },
          interviewQuestions: {
            type: "string",
            nullable: true,
            description:
              "Pertanyaan wawancara yang disarankan (string JSON array).",
            example:
              '["Ceritakan contoh konkret saat Anda menggunakan \\"Payroll\\"..."]',
          },
          matchedSkills: {
            type: "string",
            nullable: true,
            description: "Skill cocok (JSON array).",
          },
          missingSkills: {
            type: "string",
            nullable: true,
            description: "Skill belum terpenuhi (JSON array).",
          },
          subScores: {
            type: "string",
            nullable: true,
            description: "Rincian sub-skor (JSON object).",
          },
          jobPosition: { type: "string", nullable: true, example: "HR Staff" },
          modelVersion: {
            type: "string",
            nullable: true,
            example: "lightgbm-1.0",
          },
          mode: { type: "string", nullable: true, example: "model" },
          rawResponse: {
            type: "string",
            nullable: true,
            description: "Respons mentah layanan AI (JSON).",
          },
          createdAt: { type: "string", format: "date-time" },
        },
      },
      RegisterRequest: {
        type: "object",
        required: ["name", "email", "password"],
        properties: {
          name: { type: "string", example: "Budi Santoso" },
          email: {
            type: "string",
            format: "email",
            example: "budi@example.com",
          },
          password: {
            type: "string",
            format: "password",
            example: "Secret123!",
          },
          role: {
            type: "string",
            enum: ["HR", "APPLICANT"],
            default: "APPLICANT",
            example: "APPLICANT",
          },
        },
      },
      LoginRequest: {
        type: "object",
        required: ["email", "password"],
        properties: {
          email: {
            type: "string",
            format: "email",
            example: "budi@example.com",
          },
          password: {
            type: "string",
            format: "password",
            example: "Secret123!",
          },
        },
      },
      CreateJobRequest: {
        type: "object",
        required: ["title", "description", "requirements", "brand"],
        properties: {
          title: { type: "string", example: "Barista & Store Crew" },
          description: {
            type: "string",
            example: "Melayani customer dan meracik minuman sesuai standar.",
          },
          requirements: {
            type: "string",
            example: "Pria/Wanita max 25 tahun, ramah dan disiplin.",
          },
          brand: { type: "string", example: "MOI Fresh" },
        },
      },
      UpdateJobRequest: {
        type: "object",
        properties: {
          title: { type: "string", example: "Senior Barista" },
          description: { type: "string" },
          requirements: { type: "string" },
          brand: { type: "string" },
          status: { type: "string", enum: ["OPEN", "CLOSED"] },
        },
      },
      UpdateJobStatusRequest: {
        type: "object",
        required: ["status"],
        properties: {
          status: {
            type: "string",
            enum: ["OPEN", "CLOSED"],
            example: "CLOSED",
          },
        },
      },
      UpdateApplicationStatusRequest: {
        type: "object",
        required: ["status"],
        properties: {
          status: {
            type: "string",
            enum: ["PENDING", "SCREENED", "INTERVIEW", "ACCEPTED", "REJECTED"],
            example: "INTERVIEW",
            description:
              "Tahap seleksi baru. Menerima nilai kanonik maupun label UI HRD: Wawancara=INTERVIEW, Diterima=ACCEPTED, Ditolak=REJECTED.",
          },
          hrMessage: {
            type: "string",
            nullable: true,
            description:
              "Pesan/catatan HRD yang ditampilkan ke pelamar (opsional).",
            example:
              "Selamat! Anda lanjut ke tahap wawancara pada 20 Des 2026 pukul 10:00.",
          },
          hrNote: {
            type: "string",
            nullable: true,
            description:
              "Alias pesan HRD (opsional). Disimpan sebagai cermin dari hrMessage bila diisi.",
          },
        },
      },
      MessageResponse: {
        type: "object",
        properties: {
          message: { type: "string", example: "Operasi berhasil." },
        },
      },
    },
  },
  paths: {
    "/api/auth/register": {
      post: {
        tags: ["Authentication"],
        summary: "Registrasi Pengguna Baru",
        description:
          "Mendaftarkan akun baru sebagai Pelamar (APPLICANT) atau HR.",
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: { $ref: "#/components/schemas/RegisterRequest" },
            },
          },
        },
        responses: {
          "201": {
            description: "Registrasi berhasil",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    message: { type: "string", example: "Register berhasil!" },
                    userId: { type: "string", format: "uuid" },
                  },
                },
              },
            },
          },
          "400": {
            description: "Email sudah terdaftar",
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/MessageResponse" },
              },
            },
          },
          "500": {
            description: "Kesalahan internal server",
          },
        },
      },
    },
    "/api/auth/login": {
      post: {
        tags: ["Authentication"],
        summary: "Login Akun",
        description:
          'Login menggunakan email dan password untuk mendapatkan token JWT. Token dikirim pada response JSON dan juga disimpan sebagai HttpOnly cookie bernama "token".',
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: { $ref: "#/components/schemas/LoginRequest" },
            },
          },
        },
        responses: {
          "200": {
            description: "Login berhasil",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    message: { type: "string", example: "Login sukses!" },
                    token: { type: "string", example: "eyJhbGciOiJIUzI1Ni..." },
                    user: {
                      type: "object",
                      properties: {
                        id: { type: "string", format: "uuid" },
                        name: { type: "string" },
                        role: { type: "string", enum: ["HR", "APPLICANT"] },
                      },
                    },
                  },
                },
              },
            },
          },
          "401": {
            description: "Password salah",
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/MessageResponse" },
              },
            },
          },
          "404": {
            description: "User tidak ditemukan",
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/MessageResponse" },
              },
            },
          },
        },
      },
    },
    "/api/auth/user": {
      get: {
        tags: ["Authentication"],
        summary: "Mendapatkan Data Profil Pengguna Login",
        description:
          "Mengambil seluruh field profil pengguna yang sedang login berdasarkan JWT token (tanpa field sensitif password): id, name, email, role, phone, location, avatarUrl, isFreshGraduate, careerHistory, education, certifications, skills, createdAt.",
        security: [{ bearerAuth: [] }],
        responses: {
          "200": {
            description: "Data profil ditemukan",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    user: { $ref: "#/components/schemas/User" },
                  },
                },
              },
            },
          },
          "401": {
            description: "Token tidak valid atau tidak disertakan",
          },
          "404": {
            description: "User tidak ditemukan",
          },
        },
      },
    },
    "/api/auth/logout": {
      post: {
        tags: ["Authentication"],
        summary: "Logout Akun",
        description:
          'Menghapus HttpOnly cookie "token" sehingga sesi pengguna berakhir.',
        responses: {
          "200": {
            description: "Logout berhasil",
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/MessageResponse" },
              },
            },
          },
        },
      },
    },
    "/api/auth/hr-accounts": {
      get: {
        tags: ["Authentication"],
        summary: "Daftar Akun HR (Khusus HR)",
        description:
          "Mengambil daftar seluruh akun dengan role HR tanpa field sensitif password.",
        security: [{ bearerAuth: [] }],
        responses: {
          "200": {
            description: "Daftar akun HR ditemukan",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    total: { type: "integer" },
                    accounts: {
                      type: "array",
                      items: { $ref: "#/components/schemas/User" },
                    },
                  },
                },
              },
            },
          },
          "401": { description: "Tidak terotentikasi" },
          "403": { description: "Akses ditolak (Bukan role HR)" },
        },
      },
      post: {
        tags: ["Authentication"],
        summary: "Buat Akun HR Baru (Khusus HR)",
        description:
          "Membuat akun baru dengan role HR oleh admin HR yang sedang login tanpa mengganti sesi/cookie aktif.",
        security: [{ bearerAuth: [] }],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["name", "email", "password"],
                properties: {
                  name: { type: "string", example: "Rina Wijaya" },
                  email: {
                    type: "string",
                    format: "email",
                    example: "rina.hr@moifresh.com",
                  },
                  password: {
                    type: "string",
                    minLength: 6,
                    example: "password123",
                  },
                },
              },
            },
          },
        },
        responses: {
          "201": {
            description: "Akun HR baru berhasil dibuat",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    message: { type: "string" },
                    user: { $ref: "#/components/schemas/User" },
                  },
                },
              },
            },
          },
          "400": { description: "Input tidak valid" },
          "401": { description: "Tidak terotentikasi" },
          "403": { description: "Akses ditolak (Bukan role HR)" },
          "409": { description: "Email sudah terdaftar" },
        },
      },
    },
    "/api/profile": {
      get: {
        tags: ["Profile"],
        summary: "Mendapatkan Profil Pengguna Login",
        description:
          "Mengambil seluruh field profil user yang sedang login (tanpa field sensitif password). Data profil yang sama juga tersedia pada GET /api/auth/user.",
        security: [{ bearerAuth: [] }],
        responses: {
          "200": {
            description: "Data profil ditemukan",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    user: { $ref: "#/components/schemas/User" },
                  },
                },
              },
            },
          },
          "401": { description: "Token tidak valid atau tidak disertakan" },
          "404": { description: "User tidak ditemukan" },
        },
      },
      put: updateProfileOperation,
      patch: updateProfileOperation,
    },
    "/api/jobs": {
      get: {
        tags: ["Jobs"],
        summary: "Mendapatkan Daftar Lowongan Pekerjaan",
        description:
          "Endpoint publik untuk melihat daftar lowongan kerja dengan opsi filter status, brand, dan pencarian kata kunci.",
        parameters: [
          {
            name: "brand",
            in: "query",
            description: "Filter berdasarkan nama brand (contoh: MOI Fresh)",
            schema: { type: "string" },
          },
          {
            name: "status",
            in: "query",
            description: "Filter berdasarkan status lowongan",
            schema: { type: "string", enum: ["OPEN", "CLOSED"] },
          },
          {
            name: "search",
            in: "query",
            description: "Pencarian kata kunci pada judul lowongan",
            schema: { type: "string" },
          },
        ],
        responses: {
          "200": {
            description: "Daftar lowongan pekerjaan",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    message: { type: "string" },
                    total: { type: "integer", example: 5 },
                    jobs: {
                      type: "array",
                      items: { $ref: "#/components/schemas/Job" },
                    },
                  },
                },
              },
            },
          },
        },
      },
      post: {
        tags: ["Jobs"],
        summary: "Membuat Lowongan Pekerjaan Baru (Khusus HR)",
        description: "Hanya dapat diakses oleh user dengan role HR.",
        security: [{ bearerAuth: [] }],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: { $ref: "#/components/schemas/CreateJobRequest" },
            },
          },
        },
        responses: {
          "201": {
            description: "Lowongan pekerjaan berhasil dibuat",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    message: { type: "string" },
                    job: { $ref: "#/components/schemas/Job" },
                  },
                },
              },
            },
          },
          "400": { description: "Field wajib tidak lengkap" },
          "401": { description: "Tidak terotentikasi" },
          "403": { description: "Akses ditolak (Bukan role HR)" },
        },
      },
    },
    "/api/jobs/{id}": {
      get: {
        tags: ["Jobs"],
        summary: "Detail Lowongan Pekerjaan",
        description:
          "Endpoint publik untuk melihat detail suatu lowongan berdasarkan ID.",
        parameters: [
          {
            name: "id",
            in: "path",
            required: true,
            description: "ID Lowongan Pekerjaan (UUID)",
            schema: { type: "string" },
          },
        ],
        responses: {
          "200": {
            description: "Detail lowongan pekerjaan",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    job: { $ref: "#/components/schemas/Job" },
                  },
                },
              },
            },
          },
          "404": { description: "Lowongan tidak ditemukan" },
        },
      },
      put: {
        tags: ["Jobs"],
        summary: "Memperbarui Data Lowongan Pekerjaan (Khusus HR)",
        description: "Hanya dapat diakses oleh user dengan role HR.",
        security: [{ bearerAuth: [] }],
        parameters: [
          {
            name: "id",
            in: "path",
            required: true,
            description: "ID Lowongan Pekerjaan (UUID)",
            schema: { type: "string" },
          },
        ],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: { $ref: "#/components/schemas/UpdateJobRequest" },
            },
          },
        },
        responses: {
          "200": {
            description: "Lowongan pekerjaan berhasil diperbarui",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    message: { type: "string" },
                    job: { $ref: "#/components/schemas/Job" },
                  },
                },
              },
            },
          },
          "401": { description: "Tidak terotentikasi" },
          "403": { description: "Akses ditolak (Bukan role HR)" },
          "404": { description: "Lowongan tidak ditemukan" },
        },
      },
      delete: {
        tags: ["Jobs"],
        summary: "Menghapus Lowongan Pekerjaan (Khusus HR)",
        description: "Hanya dapat diakses oleh user dengan role HR.",
        security: [{ bearerAuth: [] }],
        parameters: [
          {
            name: "id",
            in: "path",
            required: true,
            description: "ID Lowongan Pekerjaan (UUID)",
            schema: { type: "string" },
          },
        ],
        responses: {
          "200": {
            description: "Lowongan pekerjaan berhasil dihapus",
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/MessageResponse" },
              },
            },
          },
          "401": { description: "Tidak terotentikasi" },
          "403": { description: "Akses ditolak (Bukan role HR)" },
          "404": { description: "Lowongan tidak ditemukan" },
        },
      },
    },
    "/api/jobs/{id}/status": {
      patch: {
        tags: ["Jobs"],
        summary: "Mengubah Status Lowongan Kerja (Khusus HR)",
        description: "Mengubah status lowongan menjadi OPEN atau CLOSED.",
        security: [{ bearerAuth: [] }],
        parameters: [
          {
            name: "id",
            in: "path",
            required: true,
            description: "ID Lowongan Pekerjaan (UUID)",
            schema: { type: "string" },
          },
        ],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: { $ref: "#/components/schemas/UpdateJobStatusRequest" },
            },
          },
        },
        responses: {
          "200": {
            description: "Status lowongan berhasil diubah",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    message: { type: "string" },
                    job: { $ref: "#/components/schemas/Job" },
                  },
                },
              },
            },
          },
          "400": { description: "Status tidak valid" },
          "401": { description: "Tidak terotentikasi" },
          "403": { description: "Akses ditolak (Bukan role HR)" },
          "404": { description: "Lowongan tidak ditemukan" },
        },
      },
    },
    "/api/applications": {
      get: {
        tags: ["Applications"],
        summary: "Melihat Seluruh Lamaran Kerja (Khusus HR)",
        description:
          "Mengambil seluruh berkas pelamar untuk HR dashboard dengan dukungan filter jobId, brand, status, minScore AI, dan search.",
        security: [{ bearerAuth: [] }],
        parameters: [
          {
            name: "jobId",
            in: "query",
            description: "Filter ID lowongan tertentu",
            schema: { type: "string" },
          },
          {
            name: "brand",
            in: "query",
            description: "Filter berdasarkan nama brand lowongan",
            schema: { type: "string" },
          },
          {
            name: "status",
            in: "query",
            description:
              "Filter berdasarkan status lamaran (menerima nilai kanonik atau label Wawancara/Diterima/Ditolak)",
            schema: {
              type: "string",
              enum: [
                "PENDING",
                "SCREENED",
                "INTERVIEW",
                "ACCEPTED",
                "REJECTED",
              ],
            },
          },
          {
            name: "minScore",
            in: "query",
            description: "Filter batas minimum skor AI (contoh: 80)",
            schema: { type: "integer" },
          },
          {
            name: "search",
            in: "query",
            description: "Pencarian nama pelamar, email, atau judul lowongan",
            schema: { type: "string" },
          },
        ],
        responses: {
          "200": {
            description: "Daftar pelamar untuk HR dashboard",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    message: { type: "string" },
                    total: { type: "integer", example: 12 },
                    filters: { type: "object" },
                    applications: {
                      type: "array",
                      items: { $ref: "#/components/schemas/Application" },
                    },
                  },
                },
              },
            },
          },
          "401": { description: "Tidak terotentikasi" },
          "403": { description: "Akses ditolak (Bukan role HR)" },
        },
      },
      post: {
        tags: ["Applications"],
        summary:
          "Mengajukan Lamaran Kerja & Auto AI Screening (Khusus Pelamar)",
        description:
          "Pelamar WAJIB menyertakan CV/Resumé berformat PDF (unggah berkas atau field cvUrl). Surat lamaran (coverLetter) bersifat OPSIONAL: cukup dikirim sebagai string teks apa pun tanpa perlu mengunggah berkas surat lamaran terpisah. Sistem akan otomatis menjalankan AI Screening.",
        security: [{ bearerAuth: [] }],
        requestBody: {
          required: true,
          content: {
            "multipart/form-data": {
              schema: {
                type: "object",
                required: ["jobId"],
                properties: {
                  jobId: {
                    type: "string",
                    description: "ID Lowongan Pekerjaan yang dilamar",
                    example: "123e4567-e89b-12d3-a456-426614174001",
                  },
                  cv: {
                    type: "string",
                    format: "binary",
                    description: "File CV dalam format PDF (maks. 5MB)",
                  },
                  cvUrl: {
                    type: "string",
                    description:
                      "URL alternatif CV jika tidak mengunggah file langsung",
                    example: "https://example.com/my-cv.pdf",
                  },
                  expectedSalary: {
                    type: "string",
                    description:
                      'Ekspektasi gaji pelamar (contoh: "5000000" atau "Rp 5.000.000")',
                  },
                  qualification: {
                    type: "string",
                    description: "Kualifikasi/pendidikan terakhir pelamar",
                  },
                  coverLetter: {
                    type: "string",
                    description:
                      "Teks surat lamaran / cover letter pelamar sebagai string (OPSIONAL). Tidak menuntut unggah berkas surat lamaran terpisah; bila kosong, kolom disimpan null.",
                  },
                  suratLamaran: {
                    type: "string",
                    format: "binary",
                    description:
                      "Berkas surat lamaran sebagai alternatif bila tidak menulis teks surat lamaran (PDF/DOC/DOCX, maks. 5MB)",
                  },
                  questionnaire: {
                    type: "string",
                    description: "Jawaban kuesioner pelamar (string JSON)",
                  },
                  optOutScreening: {
                    type: "boolean",
                    description:
                      "Set true untuk melewati AI Screening otomatis. AI Screening selalu dijalankan kecuali pelamar secara eksplisit memilih manual.",
                  },
                  screeningMethod: {
                    type: "string",
                    enum: ["auto", "manual"],
                    description:
                      'Set "manual" agar AI Screening tidak dijalankan otomatis.',
                  },
                },
              },
            },
          },
        },
        responses: {
          "201": {
            description: "Lamaran berhasil dikirim dan di-screening AI",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    message: { type: "string" },
                    application: { $ref: "#/components/schemas/Application" },
                  },
                },
              },
            },
          },
          "400": {
            description:
              "CV/Resumé (PDF) tidak disertakan, format berkas tidak valid, datanya tidak lengkap, atau lowongan sudah tutup",
          },
          "401": { description: "Tidak terotentikasi" },
          "403": { description: "Akses ditolak (Bukan role APPLICANT)" },
          "404": { description: "Lowongan pekerjaan tidak ditemukan" },
        },
      },
    },
    "/api/applications/my": {
      get: {
        tags: ["Applications"],
        summary: "Riwayat Lamaran Saya (Khusus Pelamar)",
        description:
          "Melihat semua lowongan yang pernah dilamar oleh pengguna yang sedang login beserta status dan skornya.",
        security: [{ bearerAuth: [] }],
        responses: {
          "200": {
            description: "Daftar riwayat lamaran pelamar",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    message: { type: "string" },
                    total: { type: "integer" },
                    applications: {
                      type: "array",
                      items: { $ref: "#/components/schemas/Application" },
                    },
                  },
                },
              },
            },
          },
          "401": { description: "Tidak terotentikasi" },
          "403": { description: "Akses ditolak (Bukan role APPLICANT)" },
        },
      },
    },
    "/api/applications/job/{jobId}": {
      get: {
        tags: ["Applications"],
        summary: "Daftar Pelamar untuk Lowongan Tertentu (Khusus HR)",
        description:
          "Mengambil seluruh lamaran yang masuk untuk satu lowongan spesifik.",
        security: [{ bearerAuth: [] }],
        parameters: [
          {
            name: "jobId",
            in: "path",
            required: true,
            description: "ID Lowongan Pekerjaan (UUID)",
            schema: { type: "string" },
          },
        ],
        responses: {
          "200": {
            description: "Daftar lamaran pada lowongan",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    message: { type: "string" },
                    jobTitle: { type: "string" },
                    brand: { type: "string" },
                    total: { type: "integer" },
                    applications: {
                      type: "array",
                      items: { $ref: "#/components/schemas/Application" },
                    },
                  },
                },
              },
            },
          },
          "401": { description: "Tidak terotentikasi" },
          "403": { description: "Akses ditolak (Bukan role HR)" },
          "404": { description: "Lowongan tidak ditemukan" },
        },
      },
    },
    "/api/applications/{id}": {
      get: {
        tags: ["Applications"],
        summary: "Detail Satu Lamaran Kerja",
        description:
          "Dapat diakses oleh HR atau oleh pelamar pemilik lamaran tersebut.",
        security: [{ bearerAuth: [] }],
        parameters: [
          {
            name: "id",
            in: "path",
            required: true,
            description: "ID Lamaran Kerja (UUID)",
            schema: { type: "string" },
          },
        ],
        responses: {
          "200": {
            description: "Detail lamaran ditemukan",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    application: { $ref: "#/components/schemas/Application" },
                  },
                },
              },
            },
          },
          "401": { description: "Tidak terotentikasi" },
          "403": {
            description: "Akses ditolak (Bukan pemilik lamaran atau HR)",
          },
          "404": { description: "Lamaran tidak ditemukan" },
        },
      },
      put: {
        tags: ["Applications"],
        summary: "Update Status Lamaran & Pesan HRD (Khusus HR)",
        description:
          "Alias dari PATCH /api/applications/{id}/status. Mengubah tahap seleksi (PENDING/SCREENED/INTERVIEW/ACCEPTED/REJECTED atau label Wawancara/Diterima/Ditolak) sekaligus menyimpan pesan HRD (hrMessage/hrNote).",
        security: [{ bearerAuth: [] }],
        parameters: [
          {
            name: "id",
            in: "path",
            required: true,
            description: "ID Lamaran Kerja (UUID)",
            schema: { type: "string" },
          },
        ],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                $ref: "#/components/schemas/UpdateApplicationStatusRequest",
              },
            },
          },
        },
        responses: {
          "200": {
            description: "Status lamaran berhasil diubah",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    message: { type: "string" },
                    application: { $ref: "#/components/schemas/Application" },
                  },
                },
              },
            },
          },
          "400": { description: "Status tidak valid" },
          "401": { description: "Tidak terotentikasi" },
          "403": { description: "Akses ditolak (Bukan role HR)" },
          "404": { description: "Lamaran tidak ditemukan" },
        },
      },
    },
    "/api/applications/{id}/status": {
      patch: {
        tags: ["Applications"],
        summary: "Update Status Lamaran & Pesan HRD (Khusus HR)",
        description:
          "HR dapat mengubah tahap seleksi lamaran menjadi PENDING, SCREENED, INTERVIEW (Wawancara), ACCEPTED (Diterima), atau REJECTED (Ditolak), sekaligus menyimpan pesan/catatan HRD (hrMessage/hrNote) yang akan tampil pada riwayat lamaran pelamar. Tersedia juga alias endpoint PATCH/PUT /api/applications/{id}.",
        security: [{ bearerAuth: [] }],
        parameters: [
          {
            name: "id",
            in: "path",
            required: true,
            description: "ID Lamaran Kerja (UUID)",
            schema: { type: "string" },
          },
        ],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                $ref: "#/components/schemas/UpdateApplicationStatusRequest",
              },
            },
          },
        },
        responses: {
          "200": {
            description: "Status lamaran berhasil diubah",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    message: { type: "string" },
                    application: { $ref: "#/components/schemas/Application" },
                  },
                },
              },
            },
          },
          "400": { description: "Status tidak valid" },
          "401": { description: "Tidak terotentikasi" },
          "403": { description: "Akses ditolak (Bukan role HR)" },
          "404": { description: "Lamaran tidak ditemukan" },
        },
      },
    },
    "/api/applications/{id}/send-email": {
      post: {
        tags: ["Applications"],
        summary: "Kirim Email Status Seleksi ke Pelamar via Resend (Khusus HR)",
        description:
          "Mengirim email HTML berbahasa Indonesia ke alamat email pelamar sesuai status keputusan HRD yang aktif (INTERVIEW, ACCEPTED, atau REJECTED).",
        security: [{ bearerAuth: [] }],
        parameters: [
          {
            name: "id",
            in: "path",
            required: true,
            description: "ID Lamaran Kerja (UUID)",
            schema: { type: "string" },
          },
        ],
        responses: {
          "200": {
            description: "Email berhasil dikirim melalui Resend",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    message: { type: "string" },
                    email: {
                      type: "object",
                      properties: {
                        id: { type: "string" },
                        to: { type: "string" },
                        intendedTo: { type: "string" },
                        isTestingRedirect: { type: "boolean" },
                        from: { type: "string" },
                        subject: { type: "string" },
                        status: {
                          type: "string",
                          enum: ["INTERVIEW", "ACCEPTED", "REJECTED"],
                        },
                      },
                    },
                  },
                },
              },
            },
          },
          "400": {
            description:
              "Status belum masuk tahap keputusan HRD (Wawancara/Diterima/Ditolak) atau email pelamar kosong",
          },
          "401": { description: "Tidak terotentikasi" },
          "403": { description: "Akses ditolak (Bukan role HR)" },
          "404": { description: "Lamaran tidak ditemukan" },
          "502": { description: "Gagal mengirim email melalui layanan Resend" },
        },
      },
    },
    "/api/screenings/{applicationId}": {
      post: {
        tags: ["AI Screening"],
        summary: "Menjalankan Ulang Evaluasi AI Screening (Khusus HR)",
        description:
          "Memicu evaluasi kecocokan kandidat ulang menggunakan AI berdasarkan kriteria posisi dan CV kandidat.",
        security: [{ bearerAuth: [] }],
        parameters: [
          {
            name: "applicationId",
            in: "path",
            required: true,
            description: "ID Lamaran Kerja (UUID)",
            schema: { type: "string" },
          },
        ],
        responses: {
          "200": {
            description: "Screening AI berhasil dieksekusi",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    message: { type: "string" },
                    screening: { $ref: "#/components/schemas/ScreeningResult" },
                  },
                },
              },
            },
          },
          "401": { description: "Tidak terotentikasi" },
          "403": { description: "Akses ditolak (Bukan role HR)" },
          "404": { description: "Lamaran tidak ditemukan" },
        },
      },
      get: {
        tags: ["AI Screening"],
        summary: "Melihat Hasil AI Screening Suatu Lamaran",
        description:
          "Mendapatkan skor dan analisis kecocokan AI untuk suatu lamaran.",
        security: [{ bearerAuth: [] }],
        parameters: [
          {
            name: "applicationId",
            in: "path",
            required: true,
            description: "ID Lamaran Kerja (UUID)",
            schema: { type: "string" },
          },
        ],
        responses: {
          "200": {
            description: "Hasil screening AI ditemukan",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    screening: { $ref: "#/components/schemas/ScreeningResult" },
                  },
                },
              },
            },
          },
          "401": { description: "Tidak terotentikasi" },
          "404": { description: "Hasil screening belum tersedia" },
        },
      },
    },
    "/api/screenings/{applicationId}/rescreen": rescreenScreeningOperation,
    "/api/screening/{applicationId}/rescreen": rescreenScreeningOperation,
  },
};

export const setupSwagger = (app: Application): void => {
  app.use(
    "/api-docs",
    swaggerUi.serve,
    swaggerUi.setup(swaggerSpec, {
      customSiteTitle: "MOI Brands Careers API Documentation",
      customCss: ".swagger-ui .topbar { display: none }",
      swaggerOptions: {
        persistAuthorization: true,
      },
    }),
  );

  app.get("/api-docs.json", (_req: Request, res: Response) => {
    res.setHeader("Content-Type", "application/json");
    res.send(swaggerSpec);
  });
};
