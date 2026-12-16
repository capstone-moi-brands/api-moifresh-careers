import { Request, Response } from 'express';
import { db } from '../prisma/db';
import { evaluateAndSaveAIScreening } from './screening.controller';
import {
    CV_FILE_FIELDS,
    COVER_LETTER_FILE_FIELDS,
    GENERIC_FILE_FIELDS,
} from '../middlewares/upload.middleware';

// Mendeteksi pelanggaran unique constraint (lamaran ganda pada lowongan yang sama).
// Prisma 7 memakai kode `P2002`; Prisma 8 menampilkan `SqlQueryError` driver dengan
// `sqlState` `23505` (unique_violation). Keduanya ditangani agar aman lintas versi.
const isDuplicateApplicationError = (error: unknown): boolean => {
    if (!error || typeof error !== 'object') return false;

    const err = error as {
        code?: unknown;
        sqlState?: unknown;
        cause?: unknown;
    };

    if (err.code === 'P2002') return true;
    if (err.sqlState === '23505' || err.code === '23505') return true;

    return err.cause !== undefined && err.cause !== error && isDuplicateApplicationError(err.cause);
};

const DUPLICATE_APPLICATION_MESSAGE = 'Anda sudah melamar pada lowongan ini.';

// Batas panjang teks surat lamaran (jumlah karakter) sesuai ketentuan form pelamaran.
const COVER_LETTER_MIN_LENGTH = 200;
const COVER_LETTER_MAX_LENGTH = 600;

// Menyeragamkan nama field agar pencocokan tidak sensitif huruf besar/kecil & pemisah
// (mis. `coverLetter`, `cover_letter`, dan `surat-lamaran` dianggap sama).
const normalizeFieldName = (name: string): string => name.replace(/[\s._-]/g, '').toLowerCase();

// Type guard sederhana untuk memastikan sebuah nilai benar-benar objek berkas Multer.
const isMulterFile = (value: unknown): value is Express.Multer.File =>
    typeof value === 'object' &&
    value !== null &&
    typeof (value as { filename?: unknown }).filename === 'string';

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
    fieldNames: readonly string[]
): Express.Multer.File | undefined => {
    const wanted = fieldNames.map(normalizeFieldName);
    return collectUploadedFiles(req).find((file) =>
        wanted.includes(normalizeFieldName(file.fieldname))
    );
};

// CV/Resumé wajib berupa PDF. Utamakan MIME type, dengan fallback ekstensi `.pdf`
// agar tetap toleran bila browser mengirim MIME yang kurang spesifik.
const isPdfFile = (file: Express.Multer.File): boolean =>
    file.mimetype === 'application/pdf' || file.originalname.toLowerCase().endsWith('.pdf');

// URL publik berkas hasil unggahan (folder statis disajikan pada `/uploads`).
const buildUploadedFileUrl = (file: Express.Multer.File): string => `/uploads/cvs/${file.filename}`;

// Menormalkan nilai skalar dari `req.body` (data multipart selalu berupa string)
// menjadi `string | undefined` agar aman disimpan ke kolom teks Application.
const toOptionalString = (value: unknown): string | undefined => {
    if (value === undefined || value === null) return undefined;
    if (typeof value === 'string') {
        const trimmed = value.trim();
        return trimmed.length > 0 ? trimmed : undefined;
    }
    if (typeof value === 'number' || typeof value === 'boolean') {
        return String(value);
    }
    return undefined;
};

// Jawaban kuesioner dapat dikirim sebagai string maupun objek/array; simpan
// sebagai string JSON agar muat pada kolom teks `questionnaireAnswers`.
const toQuestionnaireAnswers = (value: unknown): string | undefined => {
    if (value === undefined || value === null) return undefined;
    if (typeof value === 'string') {
        const trimmed = value.trim();
        return trimmed.length > 0 ? trimmed : undefined;
    }
    if (typeof value === 'object') {
        try {
            const serialized = JSON.stringify(value);
            return serialized && serialized !== '{}' ? serialized : undefined;
        } catch {
            return undefined;
        }
    }
    return undefined;
};

// Mengenali penanda boolean dari body multipart ("true"/"1") maupun JSON (true/1).
const isTruthyFlag = (value: unknown): boolean =>
    value === true || value === 1 || value === 'true' || value === '1';

// AI screening hanya boleh dilewati bila pelamar secara EKSPLISIT memintanya,
// yaitu `optOutScreening === true` (atau "true"/"1") atau `screeningMethod = 'manual'`.
const isScreeningOptedOut = (body: Record<string, unknown>): boolean => {
    if (isTruthyFlag(body['optOutScreening']) || isTruthyFlag(body['optOut'])) {
        return true;
    }
    const method = String(body['screeningMethod'] ?? '').trim().toLowerCase();
    return method === 'manual' || method === 'off' || method === 'none';
};

export const applyJob = async (req: Request, res: Response): Promise<void> => {
    try {
        const userId = req.user?.id;
        if (!userId) {
            res.status(401).json({ message: 'Tidak terotentikasi. Silakan login terlebih dahulu.' });
            return;
        }

        const body = (req.body ?? {}) as Record<string, unknown>;
        const { jobId } = body;
        if (!jobId) {
            res.status(400).json({ message: 'Field jobId wajib disertakan!' });
            return;
        }

        // --- Validasi CV/Resumé (WAJIB: berkas PDF yang diunggah atau field cvUrl) ---
        let cvUrl: unknown = toOptionalString(body['cvUrl']);
        const cvFile =
            findUploadedFile(req, CV_FILE_FIELDS) ?? findUploadedFile(req, GENERIC_FILE_FIELDS);
        if (cvFile) {
            if (!isPdfFile(cvFile)) {
                res.status(400).json({ message: 'CV/Resumé harus berupa file PDF!' });
                return;
            }
            cvUrl = buildUploadedFileUrl(cvFile);
        }

        if (!cvUrl) {
            res.status(400).json({
                message:
                    'CV/Resumé wajib disertakan berupa file PDF yang diunggah atau melalui field cvUrl!',
            });
            return;
        }

        // --- Validasi Surat Lamaran (WAJIB: teks 200–600 karakter ATAU berkas unggahan) ---
        const coverLetterText =
            toOptionalString(body['coverLetter']) ?? toOptionalString(body['suratLamaran']);
        const coverLetterFile = findUploadedFile(req, COVER_LETTER_FILE_FIELDS);

        const hasValidCoverLetterText =
            coverLetterText !== undefined &&
            coverLetterText.length >= COVER_LETTER_MIN_LENGTH &&
            coverLetterText.length <= COVER_LETTER_MAX_LENGTH;

        if (!coverLetterFile && coverLetterText === undefined) {
            res.status(400).json({
                message: `Surat lamaran wajib disertakan: isi teks surat lamaran (${COVER_LETTER_MIN_LENGTH}–${COVER_LETTER_MAX_LENGTH} karakter) atau unggah berkas surat lamaran!`,
            });
            return;
        }

        if (!coverLetterFile && !hasValidCoverLetterText) {
            res.status(400).json({
                message: `Teks surat lamaran harus ${COVER_LETTER_MIN_LENGTH}–${COVER_LETTER_MAX_LENGTH} karakter (saat ini ${coverLetterText?.length ?? 0} karakter)!`,
            });
            return;
        }

        // Nilai untuk kolom `coverLetter`: utamakan teks yang valid; bila pelamar hanya
        // mengunggah berkas, simpan lokasi berkasnya agar HRD tetap dapat mengaksesnya.
        const coverLetter = hasValidCoverLetterText
            ? coverLetterText
            : coverLetterFile
                ? buildUploadedFileUrl(coverLetterFile)
                : undefined;

        const job = await db.orm.public.Job.where({ id: String(jobId) }).first();
        if (!job) {
            res.status(404).json({ message: 'Lowongan pekerjaan tidak ditemukan!' });
            return;
        }

        if (job.status !== 'OPEN') {
            res.status(400).json({ message: 'Lowongan pekerjaan ini sudah ditutup!' });
            return;
        }

        const existingApplication = await db.orm.public.Application
            .where({ userId: String(userId), jobId: String(jobId) })
            .first();

        if (existingApplication) {
            res.status(409).json({ message: DUPLICATE_APPLICATION_MESSAGE });
            return;
        }

        // Field tambahan dari form pelamaran dipetakan ke kolom Application.
        // `coverLetter` sudah dinormalisasi & divalidasi di atas (teks 200–600 karakter
        // atau berkas surat lamaran yang diunggah).
        const expectedSalary = toOptionalString(body['expectedSalary']);
        const qualification = toOptionalString(body['qualification']);
        const questionnaireAnswers = toQuestionnaireAnswers(
            body['questionnaireAnswers'] ?? body['questionnaire'] ?? body['answers']
        );

        let newApplication;
        try {
            newApplication = await db.orm.public.Application.create({
                userId: String(userId),
                jobId: String(jobId),
                cvUrl: String(cvUrl),
                status: 'PENDING',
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

        let screeningResult = null;
        if (optOutScreening) {
            // Tandai bahwa screening dilewati atas permintaan pelamar.
            await db.orm.public.Application
                .where({ id: newApplication.id })
                .update({ screeningStatus: 'SKIPPED' });
        } else {
            try {
                screeningResult = await evaluateAndSaveAIScreening(newApplication.id);
            } catch (error) {
                // Kegagalan screening tidak boleh menggagalkan pelamaran. Status
                // FAILED sudah ditandai di dalam evaluateAndSaveAIScreening.
                console.error(
                    `Auto AI screening gagal untuk lamaran ${newApplication.id}; lamaran tetap tersimpan tanpa hasil screening.`,
                    error
                );
            }
        }

        // Ambil ulang lamaran agar respons menyertakan status & hasil screening terbaru.
        const savedApplication = await db.orm.public.Application
            .where({ id: newApplication.id })
            .include('screeningResult')
            .first();

        const application = savedApplication ?? { ...newApplication, screeningResult };

        res.status(201).json({
            message: optOutScreening
                ? 'Lamaran pekerjaan berhasil dikirim! (AI screening dilewati atas permintaan pelamar)'
                : screeningResult
                    ? 'Lamaran pekerjaan berhasil dikirim dan otomatis di-screening oleh AI!'
                    : 'Lamaran pekerjaan berhasil dikirim! Screening AI akan tersedia setelah layanan pulih.',
            application,
            metadata: {
                expectedSalary: newApplication.expectedSalary ?? null,
                qualification: newApplication.qualification ?? null,
                coverLetter: newApplication.coverLetter ?? null,
                questionnaireAnswers: newApplication.questionnaireAnswers ?? null,
                screening: {
                    optedOut: optOutScreening,
                    performed: Boolean(screeningResult),
                    status: application.screeningStatus ?? (optOutScreening ? 'SKIPPED' : 'PENDING'),
                },
            },
        });
    } catch (error) {
        res.status(500).json({ message: 'Error server', error });
    }
};

export const getAllApplications = async (req: Request, res: Response): Promise<void> => {
    try {
        const { jobId, brand, status, minScore, search } = req.query;

        let query = db.orm.public.Application;

        if (jobId && typeof jobId === 'string') {
            query = query.where({ jobId });
        }

        if (status && typeof status === 'string' && ['PENDING', 'SCREENED', 'ACCEPTED', 'REJECTED'].includes(status)) {
            query = query.where({ status: status as 'PENDING' | 'SCREENED' | 'ACCEPTED' | 'REJECTED' });
        }

        let applications = await query
            .include('user')
            .include('job')
            .include('screeningResult')
            .orderBy((a) => a.createdAt.desc())
            .all();

        if (brand && typeof brand === 'string') {
            applications = applications.filter((app) =>
                app.job?.brand?.toLowerCase() === brand.toLowerCase()
            );
        }

        if (search && typeof search === 'string') {
            const s = search.toLowerCase();
            applications = applications.filter((app) =>
                app.user?.name?.toLowerCase().includes(s) ||
                app.user?.email?.toLowerCase().includes(s) ||
                app.job?.title?.toLowerCase().includes(s)
            );
        }

        if (minScore !== undefined) {
            const min = Number(minScore);
            if (!isNaN(min)) {
                applications = applications.filter((app) =>
                    app.screeningResult && app.screeningResult.aiScore >= min
                );
            }
        }

        res.status(200).json({
            message: 'Berhasil mengambil data pelamar untuk dashboard',
            total: applications.length,
            filters: { jobId, brand, status, minScore, search },
            applications,
        });
    } catch (error) {
        res.status(500).json({ message: 'Error server', error });
    }
};

export const getMyApplications = async (req: Request, res: Response): Promise<void> => {
    try {
        const userId = req.user?.id;
        if (!userId) {
            res.status(401).json({ message: 'Tidak terotentikasi' });
            return;
        }

        const applications = await db.orm.public.Application
            .where({ userId: String(userId) })
            .include('job')
            .include('screeningResult')
            .orderBy((a) => a.createdAt.desc())
            .all();

        res.status(200).json({
            message: 'Berhasil mengambil riwayat lamaran saya',
            total: applications.length,
            applications,
        });
    } catch (error) {
        res.status(500).json({ message: 'Error server', error });
    }
};

export const getApplicationsByJob = async (req: Request, res: Response): Promise<void> => {
    try {
        const jobId = Array.isArray(req.params.jobId) ? req.params.jobId[0] : req.params.jobId;

        const job = await db.orm.public.Job.where({ id: String(jobId) }).first();
        if (!job) {
            res.status(404).json({ message: 'Lowongan pekerjaan tidak ditemukan!' });
            return;
        }

        const applications = await db.orm.public.Application
            .where({ jobId: String(jobId) })
            .include('user')
            .include('job')
            .include('screeningResult')
            .orderBy((a) => a.createdAt.desc())
            .all();

        res.status(200).json({
            message: 'Berhasil mengambil daftar pelamar pada lowongan ini',
            jobTitle: job.title,
            brand: job.brand,
            total: applications.length,
            applications,
        });
    } catch (error) {
        res.status(500).json({ message: 'Error server', error });
    }
};

export const getApplicationById = async (req: Request, res: Response): Promise<void> => {
    try {
        const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
        const currentUserId = req.user?.id;
        const currentUserRole = req.user?.role;

        const application = await db.orm.public.Application
            .where({ id: String(id) })
            .include('user')
            .include('job')
            .include('screeningResult')
            .first();

        if (!application) {
            res.status(404).json({ message: 'Lamaran tidak ditemukan!' });
            return;
        }

        if (currentUserRole !== 'HR' && application.userId !== currentUserId) {
            res.status(403).json({ message: 'Akses ditolak! Anda tidak memiliki akses ke lamaran ini.' });
            return;
        }

        res.status(200).json({ application });
    } catch (error) {
        res.status(500).json({ message: 'Error server', error });
    }
};

export const updateApplicationStatus = async (req: Request, res: Response): Promise<void> => {
    try {
        const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
        const { status } = req.body;

        const allowedStatuses = ['PENDING', 'SCREENED', 'ACCEPTED', 'REJECTED'];
        if (!status || !allowedStatuses.includes(status)) {
            res.status(400).json({
                message: `Status tidak valid! Pilihan: ${allowedStatuses.join(', ')}`,
            });
            return;
        }

        const existingApplication = await db.orm.public.Application
            .where({ id: String(id) })
            .first();

        if (!existingApplication) {
            res.status(404).json({ message: 'Lamaran tidak ditemukan!' });
            return;
        }

        const updatedApplication = await db.orm.public.Application
            .where({ id: String(id) })
            .update({ status: status as 'PENDING' | 'SCREENED' | 'ACCEPTED' | 'REJECTED' });

        res.status(200).json({
            message: `Status lamaran berhasil diubah menjadi ${status}!`,
            application: updatedApplication,
        });
    } catch (error) {
        res.status(500).json({ message: 'Error server', error });
    }
};
