import { Request, Response } from "express";
import { db } from "../prisma/db";
import { evaluateAndSaveAIScreening } from "./screening.controller";
import {
  isEmailDecisionStatus,
  sendApplicationStatusEmail,
} from "../services/email.service";
import {
  CV_FILE_FIELDS,
  COVER_LETTER_FILE_FIELDS,
  GENERIC_FILE_FIELDS,
} from "../middlewares/upload.middleware";

// Mendeteksi pelanggaran unique constraint (lamaran ganda pada lowongan yang sama).
// Prisma 7 memakai kode `P2002`; Prisma 8 menampilkan `SqlQueryError` driver dengan
// `sqlState` `23505` (unique_violation). Keduanya ditangani agar aman lintas versi.
const isDuplicateApplicationError = (error: unknown): boolean => {
  if (!error || typeof error !== "object") return false;

  const err = error as {
    code?: unknown;
    sqlState?: unknown;
    cause?: unknown;
  };

  if (err.code === "P2002") return true;
  if (err.sqlState === "23505" || err.code === "23505") return true;

  return (
    err.cause !== undefined &&
    err.cause !== error &&
    isDuplicateApplicationError(err.cause)
  );
};

const DUPLICATE_APPLICATION_MESSAGE = "Anda sudah melamar pada lowongan ini.";

// Menyeragamkan nama field agar pencocokan tidak sensitif huruf besar/kecil & pemisah
// (mis. `coverLetter`, `cover_letter`, dan `surat-lamaran` dianggap sama).
const normalizeFieldName = (name: string): string =>
  name.replace(/[\s._-]/g, "").toLowerCase();

// Type guard sederhana untuk memastikan sebuah nilai benar-benar objek berkas Multer.
const isMulterFile = (value: unknown): value is Express.Multer.File =>
  typeof value === "object" &&
  value !== null &&
  typeof (value as { filename?: unknown }).filename === "string";

// Mengumpulkan SELURUH berkas terunggah dari `req` secara fleksibel agar tidak
// bergantung pada satu nama field saja. Mendukung:
// - `req.file` (upload.single),
// - `req.files` berupa objek { [fieldName]: File[] } (upload.fields), dan
// - `req.files` berupa array File[] (upload.any).
const collectUploadedFiles = (req: Request): Express.Multer.File[] => {
  if (req.file) {
    return [req.file];
  }

  const files = req.files;
  if (!files) {
    return [];
  }

  if (Array.isArray(files)) {
    return files.filter(isMulterFile);
  }

  return Object.values(files).flat().filter(isMulterFile);
};

// Mencari berkas berdasarkan daftar nama field yang diizinkan (lihat upload.middleware),
// sehingga CV/Resumé dan surat lamaran dapat dibedakan meski dikirim bersamaan.
const findUploadedFile = (
  req: Request,
  fieldNames: readonly string[],
): Express.Multer.File | undefined => {
  const wanted = fieldNames.map(normalizeFieldName);
  return collectUploadedFiles(req).find((file) =>
    wanted.includes(normalizeFieldName(file.fieldname)),
  );
};

// CV/Resumé wajib berupa PDF. Utamakan MIME type, dengan fallback ekstensi `.pdf`
// agar tetap toleran bila browser mengirim MIME yang kurang spesifik.
const isPdfFile = (file: Express.Multer.File): boolean =>
  file.mimetype === "application/pdf" ||
  file.originalname.toLowerCase().endsWith(".pdf");

// URL publik berkas hasil unggahan (folder statis disajikan pada `/uploads`).
const buildUploadedFileUrl = (file: Express.Multer.File): string =>
  `/uploads/cvs/${file.filename}`;

// Mengekstrak parameter route Express (string | string[] | undefined) menjadi string aman.
const extractRouteParam = (
  value: string | string[] | undefined,
): string | undefined => {
  const raw = Array.isArray(value) ? value[0] : value;
  return toOptionalString(raw);
};

// Menormalkan nilai skalar dari `req.body` (data multipart selalu berupa string)
// menjadi `string | undefined` agar aman disimpan ke kolom teks Application.
const toOptionalString = (value: unknown): string | undefined => {
  if (value === undefined || value === null) return undefined;
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : undefined;
  }
  if (typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  return undefined;
};

// Jawaban kuesioner dapat dikirim sebagai string maupun objek/array; simpan
// sebagai string JSON agar muat pada kolom teks `questionnaireAnswers`.
const toQuestionnaireAnswers = (value: unknown): string | undefined => {
  if (value === undefined || value === null) return undefined;
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : undefined;
  }
  if (typeof value === "object") {
    try {
      const serialized = JSON.stringify(value);
      return serialized && serialized !== "{}" ? serialized : undefined;
    } catch {
      return undefined;
    }
  }
  return undefined;
};

// Mengenali penanda boolean dari body multipart ("true"/"1") maupun JSON (true/1).
const isTruthyFlag = (value: unknown): boolean =>
  value === true || value === 1 || value === "true" || value === "1";

// AI screening hanya boleh dilewati bila pelamar secara EKSPLISIT memintanya,
// yaitu `optOutScreening === true` (atau "true"/"1") atau `screeningMethod = 'manual'`.
const isScreeningOptedOut = (body: Record<string, unknown>): boolean => {
  if (isTruthyFlag(body["optOutScreening"]) || isTruthyFlag(body["optOut"])) {
    return true;
  }
  const method = String(body["screeningMethod"] ?? "")
    .trim()
    .toLowerCase();
  return method === "manual" || method === "off" || method === "none";
};

// ---------------------------------------------------------------------------
// Sinkronisasi status seleksi & pesan HRD.
//
// Nilai enum `ApplicationStatus` (contract.prisma) bersifat kanonik berbahasa
// Inggris: PENDING | SCREENED | INTERVIEW | REJECTED | ACCEPTED. UI HRD
// menampilkan tahap seleksi dalam Bahasa Indonesia (Wawancara/Diterima/Ditolak),
// sehingga nilai yang dikirim frontend dinormalisasi lebih dulu ke nilai kanonik.
// ---------------------------------------------------------------------------

type ApplicationStatusValue =
  "PENDING" | "SCREENED" | "INTERVIEW" | "REJECTED" | "ACCEPTED";

// Status kanonik yang boleh disimpan (selaras dengan enum contract.prisma).
const ALLOWED_APPLICATION_STATUSES: readonly ApplicationStatusValue[] = [
  "PENDING",
  "SCREENED",
  "INTERVIEW",
  "REJECTED",
  "ACCEPTED",
];

// Pemetaan alias (termasuk label Bahasa Indonesia) -> nilai enum kanonik.
// Pencocokan tidak sensitif huruf besar/kecil maupun pemisah (mis. "Wawancara",
// "wawancara", "di-terima" tetap dikenali).
const APPLICATION_STATUS_ALIASES: Record<string, ApplicationStatusValue> = {
  PENDING: "PENDING",
  MENUNGGU: "PENDING",
  SCREENED: "SCREENED",
  SCREENING: "SCREENED",
  SELEKSI: "SCREENED",
  INTERVIEW: "INTERVIEW",
  WAWANCARA: "INTERVIEW",
  INTERVIEWED: "INTERVIEW",
  ACCEPTED: "ACCEPTED",
  ACCEPT: "ACCEPTED",
  DITERIMA: "ACCEPTED",
  HIRED: "ACCEPTED",
  LOLOS: "ACCEPTED",
  REJECTED: "REJECTED",
  REJECT: "REJECTED",
  DITOLAK: "REJECTED",
  GAGAL: "REJECTED",
};

// Pesan portal pelamar bawaan untuk tiap status seleksi apabila HR tidak mengirim
// pesan kustom saat mengubah status.
const DEFAULT_STATUS_HR_MESSAGES: Record<ApplicationStatusValue, string> = {
  PENDING:
    "Lamaran Anda telah kami terima dan sedang menunggu proses peninjauan.",
  SCREENED: "Lolos screening awal, silakan tunggu jadwal wawancara.",
  INTERVIEW: "Undangan wawancara dikirim via WhatsApp/Email.",
  ACCEPTED: "Selamat, Anda diterima bergabung di MOI Fresh!",
  REJECTED:
    "Terima kasih telah melamar di MOI Fresh. Mohon maaf, saat ini lamaran Anda belum dapat melanjutkan ke tahap berikutnya.",
};

// Menormalkan nilai status dari body/query menjadi nilai enum kanonik, atau
// `undefined` bila tidak dikenali.
const normalizeApplicationStatus = (
  value: unknown,
): ApplicationStatusValue | undefined => {
  if (typeof value !== "string") return undefined;
  const key = value.replace(/[\s._-]/g, "").toUpperCase();
  return APPLICATION_STATUS_ALIASES[key];
};

// Nama field yang mungkin dipakai frontend untuk pesan/catatan HRD. Nilai pertama
// yang terisi dipakai lalu disimpan ke kolom `hrMessage` (kanonik) & `hrNote`.
const HR_MESSAGE_FIELDS = [
  "hrMessage",
  "hrNote",
  "hrdNote",
  "hrResponse",
  "message",
  "note",
  "catatan",
  "pesan",
] as const;

// Mengambil pesan/catatan HRD dari body (menerima berbagai alias field).
const extractHrMessage = (
  body: Record<string, unknown>,
): string | undefined => {
  for (const field of HR_MESSAGE_FIELDS) {
    const value = toOptionalString(body[field]);
    if (value !== undefined) return value;
  }
  return undefined;
};

type CreatedApplication = Awaited<
  ReturnType<typeof db.orm.public.Application.create>
>;
type ScreeningEvaluation = Awaited<
  ReturnType<typeof evaluateAndSaveAIScreening>
>;

export const applyJob = async (req: Request, res: Response): Promise<void> => {
  try {
    const userId = req.user?.id;
    if (!userId) {
      res.status(401).json({
        message: "Tidak terotentikasi. Silakan login terlebih dahulu.",
      });
      return;
    }

    const body = (req.body ?? {}) as Record<string, unknown>;
    const jobId = toOptionalString(body["jobId"]);
    if (!jobId) {
      res.status(400).json({ message: "Field jobId wajib disertakan!" });
      return;
    }

    // --- Validasi CV/Resumé (WAJIB: berkas PDF yang diunggah atau field cvUrl) ---
    let cvUrl: string | undefined = toOptionalString(body["cvUrl"]);
    const cvFile =
      findUploadedFile(req, CV_FILE_FIELDS) ??
      findUploadedFile(req, GENERIC_FILE_FIELDS);
    if (cvFile) {
      if (!isPdfFile(cvFile)) {
        res.status(400).json({ message: "CV/Resumé harus berupa file PDF!" });
        return;
      }
      cvUrl = buildUploadedFileUrl(cvFile);
    }

    if (!cvUrl) {
      res.status(400).json({
        message:
          "CV/Resumé wajib disertakan berupa file PDF yang diunggah atau melalui field cvUrl!",
      });
      return;
    }

    // --- Surat Lamaran (OPSIONAL) ---
    // `coverLetter` diterima sebagai string teks apa pun (mis. langsung diketik di
    // form) TANPA menuntut unggah berkas surat lamaran terpisah. Bila pelamar
    // mengirim berkas surat lamaran, lokasi berkasnya dipakai sebagai alternatif.
    // Bila keduanya kosong, kolom `coverLetter` dibiarkan null (sesuai kontrak
    // nullable `coverLetter String?`).
    const coverLetterText =
      toOptionalString(body["coverLetter"]) ??
      toOptionalString(body["suratLamaran"]);
    const coverLetterFile = findUploadedFile(req, COVER_LETTER_FILE_FIELDS);

    // Nilai untuk kolom `coverLetter`: utamakan teks yang dikirim; bila pelamar
    // hanya mengunggah berkas, simpan lokasi berkasnya agar HRD tetap dapat
    // mengaksesnya; jika keduanya kosong, simpan null (opsional).
    const coverLetter =
      coverLetterText ??
      (coverLetterFile ? buildUploadedFileUrl(coverLetterFile) : undefined);

    const job = await db.orm.public.Job.where({ id: jobId }).first();
    if (!job) {
      res.status(404).json({ message: "Lowongan pekerjaan tidak ditemukan!" });
      return;
    }

    if (job.status !== "OPEN") {
      res
        .status(400)
        .json({ message: "Lowongan pekerjaan ini sudah ditutup!" });
      return;
    }

    const existingApplication = await db.orm.public.Application.where({
      userId: String(userId),
      jobId,
    }).first();

    if (existingApplication) {
      res.status(409).json({ message: DUPLICATE_APPLICATION_MESSAGE });
      return;
    }

    // Field tambahan dari form pelamaran dipetakan ke kolom Application.
    // `coverLetter` sudah dinormalisasi di atas: berupa teks apa pun (opsional)
    // atau lokasi berkas surat lamaran bila pelamar mengunggahnya.
    const expectedSalary = toOptionalString(body["expectedSalary"]);
    const qualification = toOptionalString(body["qualification"]);
    const questionnaireAnswers = toQuestionnaireAnswers(
      body["questionnaireAnswers"] ?? body["questionnaire"] ?? body["answers"],
    );

    let newApplication: CreatedApplication;
    try {
      newApplication = await db.orm.public.Application.create({
        userId: String(userId),
        jobId,
        cvUrl,
        status: "PENDING",
        expectedSalary,
        qualification,
        coverLetter,
        questionnaireAnswers,
      });
    } catch (createError) {
      // Menangkap double-submit bersamaan yang lolos dari pengecekan di atas.
      if (isDuplicateApplicationError(createError)) {
        res.status(409).json({ message: DUPLICATE_APPLICATION_MESSAGE });
        return;
      }
      throw createError;
    }

    // AI Screening SELALU dijalankan otomatis begitu lamaran tersimpan,
    // kecuali pelamar secara eksplisit memilih screening manual.
    const optOutScreening = isScreeningOptedOut(body);

    let screeningResult: ScreeningEvaluation = null;
    if (optOutScreening) {
      // Tandai bahwa screening dilewati atas permintaan pelamar.
      await db.orm.public.Application.where({ id: newApplication.id }).update({
        screeningStatus: "SKIPPED",
      });
    } else {
      try {
        screeningResult = await evaluateAndSaveAIScreening(newApplication.id);
      } catch (error) {
        // Kegagalan screening tidak boleh menggagalkan pelamaran. Status
        // FAILED sudah ditandai di dalam evaluateAndSaveAIScreening.
        console.error(
          `Auto AI screening gagal untuk lamaran ${newApplication.id}; lamaran tetap tersimpan tanpa hasil screening.`,
          error,
        );
      }
    }

    // Ambil ulang lamaran agar respons menyertakan status & hasil screening terbaru.
    const savedApplication = await db.orm.public.Application.where({
      id: newApplication.id,
    })
      .include("screeningResult")
      .first();

    const application = savedApplication ?? {
      ...newApplication,
      screeningResult,
    };

    res.status(201).json({
      message: optOutScreening
        ? "Lamaran pekerjaan berhasil dikirim! (AI screening dilewati atas permintaan pelamar)"
        : screeningResult
          ? "Lamaran pekerjaan berhasil dikirim dan otomatis di-screening oleh AI!"
          : "Lamaran pekerjaan berhasil dikirim! Screening AI akan tersedia setelah layanan pulih.",
      application,
      metadata: {
        expectedSalary: newApplication.expectedSalary ?? null,
        qualification: newApplication.qualification ?? null,
        coverLetter: newApplication.coverLetter ?? null,
        questionnaireAnswers: newApplication.questionnaireAnswers ?? null,
        screening: {
          optedOut: optOutScreening,
          performed: Boolean(screeningResult),
          status:
            application.screeningStatus ??
            (optOutScreening ? "SKIPPED" : "PENDING"),
        },
      },
    });
  } catch (error) {
    res.status(500).json({ message: "Error server", error });
  }
};

export const getAllApplications = async (
  req: Request,
  res: Response,
): Promise<void> => {
  try {
    const { jobId, brand, status, minScore, search } = req.query;

    let query = db.orm.public.Application;

    if (jobId && typeof jobId === "string") {
      query = query.where({ jobId });
    }

    // Filter status menerima nilai kanonik maupun label Indonesia (Wawancara/
    // Diterima/Ditolak) melalui normalisasi yang sama dengan update status.
    const normalizedStatus = normalizeApplicationStatus(status);
    if (normalizedStatus) {
      query = query.where({ status: normalizedStatus });
    }

    let applications = await query
      .include("user")
      .include("job")
      .include("screeningResult")
      .orderBy((a) => a.createdAt.desc())
      .all();

    if (brand && typeof brand === "string") {
      applications = applications.filter(
        (app) => app.job?.brand?.toLowerCase() === brand.toLowerCase(),
      );
    }

    if (search && typeof search === "string") {
      const s = search.toLowerCase();
      applications = applications.filter(
        (app) =>
          app.user?.name?.toLowerCase().includes(s) ||
          app.user?.email?.toLowerCase().includes(s) ||
          app.job?.title?.toLowerCase().includes(s),
      );
    }

    if (minScore !== undefined) {
      const min = Number(minScore);
      if (!isNaN(min)) {
        applications = applications.filter(
          (app) => app.screeningResult && app.screeningResult.aiScore >= min,
        );
      }
    }

    res.status(200).json({
      message: "Berhasil mengambil data pelamar untuk dashboard",
      total: applications.length,
      filters: { jobId, brand, status, minScore, search },
      applications,
    });
  } catch (error) {
    res.status(500).json({ message: "Error server", error });
  }
};

export const getMyApplications = async (
  req: Request,
  res: Response,
): Promise<void> => {
  try {
    const userId = req.user?.id;
    if (!userId) {
      res.status(401).json({ message: "Tidak terotentikasi" });
      return;
    }

    const applications = await db.orm.public.Application.where({
      userId: String(userId),
    })
      .include("job")
      .include("screeningResult")
      .orderBy((a) => a.createdAt.desc())
      .all();

    res.status(200).json({
      message: "Berhasil mengambil riwayat lamaran saya",
      total: applications.length,
      applications,
    });
  } catch (error) {
    res.status(500).json({ message: "Error server", error });
  }
};

export const getApplicationsByJob = async (
  req: Request,
  res: Response,
): Promise<void> => {
  try {
    const jobId = extractRouteParam(req.params.jobId);
    if (!jobId) {
      res.status(400).json({ message: "Parameter jobId tidak valid!" });
      return;
    }

    const job = await db.orm.public.Job.where({ id: jobId }).first();
    if (!job) {
      res.status(404).json({ message: "Lowongan pekerjaan tidak ditemukan!" });
      return;
    }

    const applications = await db.orm.public.Application.where({
      jobId,
    })
      .include("user")
      .include("job")
      .include("screeningResult")
      .orderBy((a) => a.createdAt.desc())
      .all();

    res.status(200).json({
      message: "Berhasil mengambil daftar pelamar pada lowongan ini",
      jobTitle: job.title,
      brand: job.brand,
      total: applications.length,
      applications,
    });
  } catch (error) {
    res.status(500).json({ message: "Error server", error });
  }
};

export const getApplicationById = async (
  req: Request,
  res: Response,
): Promise<void> => {
  try {
    const id = extractRouteParam(req.params.id);
    if (!id) {
      res.status(400).json({ message: "Parameter ID lamaran tidak valid!" });
      return;
    }
    const currentUserId = req.user?.id;
    const currentUserRole = req.user?.role;

    const application = await db.orm.public.Application.where({
      id,
    })
      .include("user")
      .include("job")
      .include("screeningResult")
      .first();

    if (!application) {
      res.status(404).json({ message: "Lamaran tidak ditemukan!" });
      return;
    }

    if (currentUserRole !== "HR" && application.userId !== currentUserId) {
      res.status(403).json({
        message: "Akses ditolak! Anda tidak memiliki akses ke lamaran ini.",
      });
      return;
    }

    res.status(200).json({ application });
  } catch (error) {
    res.status(500).json({ message: "Error server", error });
  }
};

/**
 * Memperbarui status tahap seleksi & pesan HRD untuk sebuah lamaran (khusus HR).
 *
 * Menerima `status` dalam bentuk kanonik (PENDING/SCREENED/INTERVIEW/ACCEPTED/
 * REJECTED) maupun label UI HRD berbahasa Indonesia (Wawancara -> INTERVIEW,
 * Diterima -> ACCEPTED, Ditolak -> REJECTED). Pesan/catatan HRD opsional dibaca
 * dari field `hrMessage`, `hrNote`, `message`, `catatan`, atau `pesan`, lalu
 * disimpan ke kolom `hrMessage` (kanonik) & `hrNote` (cermin) di PostgreSQL.
 */
export const updateApplicationStatus = async (
  req: Request,
  res: Response,
): Promise<void> => {
  try {
    const id = extractRouteParam(req.params.id);
    if (!id) {
      res.status(400).json({ message: "Parameter ID lamaran tidak valid!" });
      return;
    }
    const body = (req.body ?? {}) as Record<string, unknown>;

    // Normalisasi status (mendukung label Bahasa Indonesia dari UI HRD).
    const status = normalizeApplicationStatus(body["status"]);
    if (!status) {
      res.status(400).json({
        message: `Status tidak valid! Pilihan: ${ALLOWED_APPLICATION_STATUSES.join(", ")} (atau label Wawancara/Diterima/Ditolak).`,
      });
      return;
    }

    const existingApplication = await db.orm.public.Application.where({
      id,
    }).first();

    if (!existingApplication) {
      res.status(404).json({ message: "Lamaran tidak ditemukan!" });
      return;
    }

    // Jika HR tidak mengirim pesan kustom, gunakan pesan default yang sesuai
    // dengan status terbaru agar tampilan di portal pelamar selalu sinkron.
    const hrMessage =
      extractHrMessage(body) ?? DEFAULT_STATUS_HR_MESSAGES[status];

    // Simpan perubahan status & pesan HRD langsung ke PostgreSQL via Prisma.
    // `hrNote` ditulis sebagai cermin `hrMessage` agar field apa pun yang dibaca
    // frontend (hrMessage/hrNote) selalu berisi pesan HRD terbaru.
    await db.orm.public.Application.where({ id }).update({
      status,
      statusUpdatedAt: new Date(),
      hrMessage,
      hrNote: hrMessage,
    });

    // Sinkronkan kuota terisi (`filledQuota`) pada lowongan terkait dengan
    // transisi status lamaran ini: +1 saat lamaran masuk ke ACCEPTED (dari
    // status selain ACCEPTED), dan -1 saat keluar dari ACCEPTED ke status lain
    // (dirapikan agar tidak pernah bernilai negatif). `filledQuota` nullable,
    // sehingga nilai kosong diperlakukan sebagai 0.
    const previousStatus = existingApplication.status;
    const becomesAccepted =
      status === "ACCEPTED" && previousStatus !== "ACCEPTED";
    const leavesAccepted =
      previousStatus === "ACCEPTED" && status !== "ACCEPTED";

    if (becomesAccepted || leavesAccepted) {
      const job = await db.orm.public.Job.where({
        id: existingApplication.jobId,
      }).first();

      if (job) {
        const currentFilledQuota = job.filledQuota ?? 0;
        const nextFilledQuota = becomesAccepted
          ? currentFilledQuota + 1
          : Math.max(0, currentFilledQuota - 1);

        await db.orm.public.Job.where({ id: existingApplication.jobId }).update(
          { filledQuota: nextFilledQuota },
        );
      }
    }

    // Ambil ulang lamaran agar respons memuat status & pesan HRD terbaru lengkap
    // dengan relasi (user, job, screeningResult).
    const updatedApplication = await db.orm.public.Application.where({
      id,
    })
      .include("user")
      .include("job")
      .include("screeningResult")
      .first();

    res.status(200).json({
      message: `Status lamaran berhasil diubah menjadi ${status}!`,
      application: updatedApplication,
    });
  } catch (error) {
    res.status(500).json({ message: "Error server", error });
  }
};

/**
 * Menyimpan pesan/catatan HRD untuk sebuah lamaran (khusus HR) TANPA mengubah
 * status tahap seleksi yang sedang berjalan.
 *
 * Dipakai tombol "Simpan Catatan" pada UI HRD yang mengirim nilai pada field
 * `hrdNote` (atau alias `hrMessage`/`hrNote`). Nilai dinormalisasi melalui
 * `extractHrMessage`, lalu disimpan ke kolom `hrMessage` (kanonik) & `hrNote`
 * (cermin) sekaligus memperbarui `statusUpdatedAt` sebagai penanda aktivitas
 * terakhir. Kolom `status` sengaja TIDAK diubah.
 */
export const updateApplicationNote = async (
  req: Request,
  res: Response,
): Promise<void> => {
  try {
    const id = extractRouteParam(req.params.id);
    if (!id) {
      res.status(400).json({ message: "Parameter ID lamaran tidak valid!" });
      return;
    }
    const body = (req.body ?? {}) as Record<string, unknown>;

    // Menerima `hrdNote`, `hrMessage`, maupun `hrNote` (lihat HR_MESSAGE_FIELDS).
    const hrMessage = extractHrMessage(body);
    if (hrMessage === undefined) {
      res.status(400).json({
        message:
          "Catatan HRD wajib diisi pada field hrdNote, hrMessage, atau hrNote!",
      });
      return;
    }

    const existingApplication = await db.orm.public.Application.where({
      id,
    }).first();

    if (!existingApplication) {
      res.status(404).json({ message: "Lamaran tidak ditemukan!" });
      return;
    }

    // Simpan catatan ke `hrMessage` & `hrNote` serta tandai waktu pembaruan.
    // `status` tidak disertakan agar tahap seleksi berjalan tetap utuh.
    await db.orm.public.Application.where({ id }).update({
      hrMessage,
      hrNote: hrMessage,
      statusUpdatedAt: new Date(),
    });

    // Ambil ulang lamaran agar respons memuat catatan terbaru lengkap dengan relasi.
    const updatedApplication = await db.orm.public.Application.where({
      id,
    })
      .include("user")
      .include("job")
      .include("screeningResult")
      .first();

    res.status(200).json({
      message: "Catatan HRD berhasil disimpan!",
      application: updatedApplication,
    });
  } catch (error) {
    res.status(500).json({ message: "Error server", error });
  }
};

/**
 * Mengirim email pemberitahuan ke pelamar melalui Resend berdasarkan status
 * keputusan HRD yang sedang aktif pada lamaran (INTERVIEW, ACCEPTED, REJECTED).
 * Mengambil nama, email pelamar, serta posisi/brand lowongan dari database.
 */
export const sendApplicationEmail = async (
  req: Request,
  res: Response,
): Promise<void> => {
  try {
    const id = extractRouteParam(req.params.id);
    if (!id) {
      res.status(400).json({ message: "Parameter ID lamaran tidak valid!" });
      return;
    }

    const application = await db.orm.public.Application.where({
      id,
    })
      .include("user")
      .include("job")
      .first();

    if (!application) {
      res.status(404).json({ message: "Lamaran tidak ditemukan!" });
      return;
    }

    if (!isEmailDecisionStatus(application.status)) {
      res.status(400).json({
        message:
          "Email hanya tersedia untuk status keputusan HRD (Wawancara, Diterima, atau Ditolak).",
      });
      return;
    }

    const recipientEmail = application.user?.email?.trim();
    if (!recipientEmail) {
      res.status(400).json({ message: "Alamat email pelamar tidak tersedia." });
      return;
    }

    const result = await sendApplicationStatusEmail({
      to: recipientEmail,
      applicantName: application.user?.name || "Kandidat",
      jobTitle: application.job?.title || "Posisi Dilamar",
      brandName: application.job?.brand,
      department: application.job?.department,
      location: application.job?.location,
      status: application.status,
    });

    const responseMessage = result.isTestingRedirect
      ? `Email testing (${application.status}) dikirim ke ${result.to} (tujuan asli: ${result.intendedTo})`
      : `Email berhasil dikirim ke ${result.to}`;

    res.status(200).json({
      message: responseMessage,
      email: result,
    });
  } catch (error) {
    const message =
      error instanceof Error
        ? error.message
        : "Gagal mengirim email melalui Resend.";
    const statusCode = !process.env.RESEND_API_KEY?.trim() ? 500 : 502;
    res.status(statusCode).json({ message });
  }
};
