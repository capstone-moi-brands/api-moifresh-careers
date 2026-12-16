import { Request, Response } from 'express';
import { db } from '../prisma/db';

// ---------------------------------------------------------------------------
// Helper pemetaan field lowongan dari modal "Edit Lowongan" HRD.
// ---------------------------------------------------------------------------

// Menormalkan nilai teks lowongan. Menerima string (termasuk multiline dengan
// "\n") maupun array string (mis. daftar tanggung jawab/kualifikasi yang dikirim
// frontend) lalu menyimpannya sebagai satu string multiline sehingga tidak gagal
// validasi maupun terabaikan.
const normalizeTextValue = (value: unknown): string | undefined => {
    if (value === undefined || value === null) return undefined;

    if (Array.isArray(value)) {
        return value
            .map((item) => {
                if (item === undefined || item === null) return '';
                return typeof item === 'string' ? item : String(item);
            })
            .map((item) => item.trim())
            .filter((item) => item.length > 0)
            .join('\n');
    }

    if (typeof value === 'string') return value;
    if (typeof value === 'number' || typeof value === 'boolean') return String(value);
    return undefined;
};

// Memilih nilai pertama yang terisi dari beberapa alias field (mis.
// `description`/`responsibilities`, `requirements`/`qualifications`). String
// kosong/whitespace dianggap tidak dikirim agar alias lain tetap dipakai.
const firstFilled = (...values: unknown[]): unknown =>
    values.find(
        (value) =>
            value !== undefined &&
            value !== null &&
            !(typeof value === 'string' && value.trim().length === 0)
    );

// Mengubah nilai menjadi bilangan bulat (menerima angka maupun string angka).
const toOptionalInt = (value: unknown): number | undefined => {
    if (value === undefined || value === null || value === '') return undefined;
    const num = typeof value === 'number' ? value : Number(String(value).trim());
    return Number.isFinite(num) ? Math.trunc(num) : undefined;
};

// Mengubah nilai menjadi Date (menerima objek Date maupun string ISO dari form).
const toOptionalDate = (value: unknown): Date | undefined => {
    if (value === undefined || value === null || value === '') return undefined;
    if (value instanceof Date) return Number.isNaN(value.getTime()) ? undefined : value;
    const date = new Date(String(value));
    return Number.isNaN(date.getTime()) ? undefined : date;
};

// Mengenali nilai boolean dari form (true/false, "true"/"false", 1/0, dsb.).
const toOptionalBoolean = (value: unknown): boolean | undefined => {
    if (value === undefined || value === null || value === '') return undefined;
    if (typeof value === 'boolean') return value;
    if (typeof value === 'number') return value !== 0;
    const normalized = String(value).trim().toLowerCase();
    if (['true', '1', 'ya', 'yes', 'open', 'buka'].includes(normalized)) return true;
    if (['false', '0', 'tidak', 'no', 'closed', 'tutup'].includes(normalized)) return false;
    return undefined;
};


// Bentuk payload field lowongan yang siap dikirim ke Prisma.
interface JobFieldPayload {
    title?: string;
    description?: string;
    requirements?: string;
    brand?: string;
    department?: string;
    quota?: number;
    filledQuota?: number;
    openDate?: Date;
    closeDate?: Date;
    priority?: string;
    jobType?: string;
    location?: string;
    isOpen?: boolean;
    status?: 'OPEN' | 'CLOSED';
}

// Mengumpulkan SELURUH field lowongan dari body modal "Edit Lowongan", termasuk
// alias yang dipakai frontend: `brand`/`unit`, `description`/`responsibilities`,
// dan `requirements`/`qualifications`. Hanya field yang benar-benar dikirim yang
// disertakan agar pembaruan parsial tidak menghapus data lain.
const extractJobFields = (body: Record<string, unknown>): JobFieldPayload => {
    const payload: JobFieldPayload = {};

    const title = normalizeTextValue(body['title']);
    if (title !== undefined) payload.title = title;

    const description = normalizeTextValue(firstFilled(body['description'], body['responsibilities']));
    if (description !== undefined) payload.description = description;

    const requirements = normalizeTextValue(firstFilled(body['requirements'], body['qualifications']));
    if (requirements !== undefined) payload.requirements = requirements;

    const brand = normalizeTextValue(firstFilled(body['brand'], body['unit']));
    if (brand !== undefined) payload.brand = brand;

    const department = normalizeTextValue(body['department']);
    if (department !== undefined) payload.department = department;

    const quota = toOptionalInt(body['quota']);
    if (quota !== undefined) payload.quota = quota;

    const filledQuota = toOptionalInt(firstFilled(body['filledQuota'], body['filled']));
    if (filledQuota !== undefined) payload.filledQuota = filledQuota;

    const openDate = toOptionalDate(firstFilled(body['openDate'], body['startDate']));
    if (openDate !== undefined) payload.openDate = openDate;

    const closeDate = toOptionalDate(firstFilled(body['closeDate'], body['endDate']));
    if (closeDate !== undefined) payload.closeDate = closeDate;

    const priority = normalizeTextValue(body['priority']);
    if (priority !== undefined) payload.priority = priority;

    const jobType = normalizeTextValue(firstFilled(body['jobType'], body['type']));
    if (jobType !== undefined) payload.jobType = jobType;

    const location = normalizeTextValue(body['location']);
    if (location !== undefined) payload.location = location;

    const status = body['status'];
    if (status === 'OPEN' || status === 'CLOSED') payload.status = status;

    const isOpen = toOptionalBoolean(firstFilled(body['isOpen'], body['open']));
    if (isOpen !== undefined) {
        payload.isOpen = isOpen;
        // Sinkronkan `status` dengan `isOpen` bila status tidak dikirim eksplisit,
        // agar lowongan yang ditutup lewat toggle tidak tetap bisa dilamar
        // (endpoint pelamaran memakai `status`).
        if (payload.status === undefined) payload.status = isOpen ? 'OPEN' : 'CLOSED';
    }

    return payload;
};

export const getAllJobs = async (req: Request, res: Response): Promise<void> => {
    try {
        const { brand, status, search } = req.query;

        // Sengaja TANPA `.select(...)` yang mempersempit: default fetch Prisma 8
        // mengembalikan SELURUH kolom scalar model Job (id, title, description,
        // requirements, brand, department, quota, filledQuota, openDate, closeDate,
        // priority, jobType, location, isOpen, status, createdAt). Jangan
        // menambahkan `.select(...)` parsial di sini agar respons tidak terpotong.
        let query = db.orm.public.Job;

        if (status && (status === 'OPEN' || status === 'CLOSED')) {
            query = query.where({ status: status as 'OPEN' | 'CLOSED' });
        }

        if (brand && typeof brand === 'string') {
            query = query.where({ brand: brand as string });
        }

        if (search && typeof search === 'string') {
            query = query.where((j) => j.title.ilike(`%${search}%`));
        }

        const jobs = await query.orderBy((j) => j.createdAt.desc()).all();

        res.status(200).json({
            message: 'Berhasil mengambil daftar lowongan',
            total: jobs.length,
            jobs,
        });
    } catch (error) {
        res.status(500).json({ message: 'Error server', error });
    }
};

export const getJobById = async (req: Request, res: Response): Promise<void> => {
    try {
        const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;

        // Tanpa `.select(...)` yang mempersempit agar `.first()` mengembalikan
        // seluruh kolom scalar model Job (default fetch Prisma 8 = semua scalar),
        // termasuk department, quota, filledQuota, openDate, closeDate, priority,
        // jobType, location, dan isOpen — sehingga detail lowongan tidak terpotong.
        const job = await db.orm.public.Job.where({ id: id as string }).first();
        if (!job) {
            res.status(404).json({ message: 'Lowongan pekerjaan tidak ditemukan!' });
            return;
        }

        res.status(200).json({ job });
    } catch (error) {
        res.status(500).json({ message: 'Error server', error });
    }
};

export const createJob = async (req: Request, res: Response): Promise<void> => {
    try {
        // Dukung juga alias `unit`, `responsibilities`, dan `qualifications`.
        const fields = extractJobFields((req.body ?? {}) as Record<string, unknown>);
        const { title, description, requirements, brand } = fields;

        if (!title || !description || !requirements || !brand) {
            res.status(400).json({ message: 'Field title, description, requirements, dan brand wajib diisi!' });
            return;
        }

        const newJob = await db.orm.public.Job.create({
            ...fields,
            title,
            description,
            requirements,
            brand,
            status: fields.status ?? 'OPEN',
        });

        res.status(201).json({
            message: 'Lowongan pekerjaan berhasil dibuat!',
            job: newJob,
        });
    } catch (error) {
        res.status(500).json({ message: 'Error server', error });
    }
};

export const updateJob = async (req: Request, res: Response): Promise<void> => {
    try {
        const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;

        const existingJob = await db.orm.public.Job.where({ id: id as string }).first();
        if (!existingJob) {
            res.status(404).json({ message: 'Lowongan pekerjaan tidak ditemukan!' });
            return;
        }

        // Petakan SELURUH field yang dikirim modal "Edit Lowongan" (termasuk alias
        // `unit`, `responsibilities`, dan `qualifications`) menjadi payload Prisma.
        const updateData = extractJobFields((req.body ?? {}) as Record<string, unknown>);

        if (Object.keys(updateData).length === 0) {
            res.status(400).json({ message: 'Tidak ada field lowongan yang dikirim untuk diperbarui!' });
            return;
        }

        const updatedJob = await db.orm.public.Job.where({ id: id as string }).update(updateData);

        res.status(200).json({
            message: 'Lowongan pekerjaan berhasil diperbarui!',
            job: updatedJob,
        });
    } catch (error) {
        res.status(500).json({ message: 'Error server', error });
    }
};

export const updateJobStatus = async (req: Request, res: Response): Promise<void> => {
    try {
        const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
        const { status } = req.body;

        if (!status || (status !== 'OPEN' && status !== 'CLOSED')) {
            res.status(400).json({ message: 'Status harus bernilai OPEN atau CLOSED!' });
            return;
        }

        const existingJob = await db.orm.public.Job.where({ id: id as string }).first();
        if (!existingJob) {
            res.status(404).json({ message: 'Lowongan pekerjaan tidak ditemukan!' });
            return;
        }

        const updatedJob = await db.orm.public.Job.where({ id: id as string }).update({ status });

        res.status(200).json({
            message: `Status lowongan berhasil diubah menjadi ${status}!`,
            job: updatedJob,
        });
    } catch (error) {
        res.status(500).json({ message: 'Error server', error });
    }
};

export const deleteJob = async (req: Request, res: Response): Promise<void> => {
    try {
        const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
        const jobId = String(id);

        // Hapus lowongan beserta seluruh data lamaran (Application) dan hasil
        // screening (ScreeningResult) terkait secara atomik dalam satu transaksi.
        // Urutan penting: record anak dihapus lebih dahulu agar tidak melempar
        // Foreign Key Constraint Error saat menghapus record Job.
        const jobExisted = await db.transaction(async (tx) => {
            const existingJob = await tx.orm.public.Job.where({ id: jobId }).first();
            if (!existingJob) {
                return false;
            }

            const applications = await tx.orm.public.Application
                .where({ jobId })
                .select('id')
                .all();

            const applicationIds = applications.map((application) => application.id);

            if (applicationIds.length > 0) {
                await tx.orm.public.ScreeningResult
                    .where((screeningResult) => screeningResult.applicationId.in(applicationIds))
                    .deleteAll();
            }

            await tx.orm.public.Application.where({ jobId }).deleteAll();

            await tx.orm.public.Job.where({ id: jobId }).delete();

            return true;
        });

        if (!jobExisted) {
            res.status(404).json({ message: 'Lowongan tidak ditemukan' });
            return;
        }

        res.status(200).json({
            message: 'Lowongan dan seluruh data lamaran terkait berhasil dihapus',
        });
    } catch (error) {
        res.status(500).json({ message: 'Error server', error });
    }
};
