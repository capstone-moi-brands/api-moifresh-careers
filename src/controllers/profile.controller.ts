import { Request, Response } from 'express';
import { db } from '../prisma/db';
import type { FieldInputTypes } from '../prisma/contract.d.js';

// Tipe nilai input untuk kolom JSON (jsonb) milik User. Dipakai agar payload
// pembaruan profil tetap lolos type-check `strict` tanpa memakai `any`.
type JsonFieldValue = FieldInputTypes['public']['User']['careerHistory'];

// ---------------------------------------------------------------------------
// Serializer profil.
//
// Menghasilkan objek user yang AMAN dikirim ke frontend: seluruh field profil
// disertakan, kecuali field sensitif (`password`).
// ---------------------------------------------------------------------------
interface ProfileLike {
    id: string;
    name: string;
    email: string;
    role: string;
    phone: string | null;
    location: string | null;
    avatarUrl: string | null;
    isFreshGraduate: boolean | null;
    careerHistory: unknown;
    education: unknown;
    certifications: unknown;
    skills: unknown;
    createdAt: Date;
}

export interface SerializedProfile {
    id: string;
    name: string;
    email: string;
    role: string;
    phone: string | null;
    location: string | null;
    avatarUrl: string | null;
    isFreshGraduate: boolean;
    careerHistory: unknown;
    education: unknown;
    certifications: unknown;
    skills: unknown;
    createdAt: Date;
}

/**
 * Mengubah record User dari database menjadi objek profil siap-kirim.
 * `password` sengaja TIDAK disertakan agar tidak pernah bocor ke frontend.
 */
export const serializeUser = (user: ProfileLike): SerializedProfile => ({
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    phone: user.phone ?? null,
    location: user.location ?? null,
    avatarUrl: user.avatarUrl ?? null,
    isFreshGraduate: user.isFreshGraduate ?? false,
    careerHistory: user.careerHistory ?? null,
    education: user.education ?? null,
    certifications: user.certifications ?? null,
    skills: user.skills ?? null,
    createdAt: user.createdAt,
});

// ---------------------------------------------------------------------------
// Helper normalisasi nilai dari body (mendukung application/json & multipart).
// ---------------------------------------------------------------------------

// Type guard sederhana untuk memastikan sebuah nilai benar-benar objek berkas Multer.
const isMulterFile = (value: unknown): value is Express.Multer.File =>
    typeof value === 'object' &&
    value !== null &&
    typeof (value as { filename?: unknown }).filename === 'string';

// Mengumpulkan seluruh berkas terunggah (mendukung `req.file` maupun `req.files`
// dalam bentuk array objek/`.any()`).
const collectUploadedFiles = (req: Request): Express.Multer.File[] => {
    if (req.file) return [req.file];

    const files = req.files;
    if (!files) return [];

    if (Array.isArray(files)) return files.filter(isMulterFile);

    return Object.values(files).flat().filter(isMulterFile);
};

// URL publik berkas avatar (folder statis disajikan pada `/uploads`).
const buildAvatarFileUrl = (file: Express.Multer.File): string =>
    `/uploads/avatars/${file.filename}`;

// Menormalkan field teks profil:
// - `undefined`  -> field TIDAK dikirim, jangan diubah (partial update).
// - `null`/`""`  -> dikirim kosong, kosongkan nilainya (set null).
// - string/number/boolean -> nilai teks terisi.
const normalizeTextValue = (value: unknown): string | null | undefined => {
    if (value === undefined) return undefined;
    if (value === null) return null;
    if (typeof value === 'string') {
        const trimmed = value.trim();
        return trimmed.length > 0 ? trimmed : null;
    }
    if (typeof value === 'number' || typeof value === 'boolean') return String(value);
    return undefined;
};

// Menormalkan field JSON (careerHistory/education/certifications/skills):
// - `undefined` -> tidak dikirim, jangan diubah.
// - string JSON -> di-parse menjadi objek/array (bila gagal, disimpan apa adanya).
// - objek/array/nilai JSON -> dipakai langsung.
const normalizeJsonValue = (value: unknown): unknown => {
    if (value === undefined) return undefined;
    if (value === null) return null;
    if (typeof value === 'string') {
        const trimmed = value.trim();
        if (trimmed.length === 0) return null;
        try {
            return JSON.parse(trimmed);
        } catch {
            return trimmed;
        }
    }
    return value;
};

// Mengenali penanda boolean dari body multipart ("true"/"1") maupun JSON (true/1).
const toOptionalBoolean = (value: unknown): boolean | undefined => {
    if (value === undefined || value === null || value === '') return undefined;
    if (typeof value === 'boolean') return value;
    if (typeof value === 'number') return value !== 0;
    const normalized = String(value).trim().toLowerCase();
    if (['true', '1', 'ya', 'yes', 'fresh', 'freshgraduate'].includes(normalized)) return true;
    if (['false', '0', 'tidak', 'no'].includes(normalized)) return false;
    return undefined;
};

// Bentuk payload field profil yang siap dikirim ke Prisma.
interface ProfileUpdatePayload {
    name?: string;
    phone?: string | null;
    location?: string | null;
    avatarUrl?: string | null;
    isFreshGraduate?: boolean;
    careerHistory?: JsonFieldValue;
    education?: JsonFieldValue;
    certifications?: JsonFieldValue;
    skills?: JsonFieldValue;
}

// Mengumpulkan SELURUH field profil yang dikirim frontend. Hanya field yang
// benar-benar dikirim yang disertakan agar partial update tidak menghapus data lain.
const extractProfileFields = (body: Record<string, unknown>): ProfileUpdatePayload => {
    const payload: ProfileUpdatePayload = {};

    const name = normalizeTextValue(body['name'] ?? body['fullName'] ?? body['nama']);
    if (typeof name === 'string') payload.name = name;

    const phone = normalizeTextValue(
        body['phone'] ?? body['phoneNumber'] ?? body['whatsapp'] ?? body['noHp'] ?? body['telepon']
    );
    if (phone !== undefined) payload.phone = phone;

    const location = normalizeTextValue(
        body['location'] ?? body['city'] ?? body['domisili'] ?? body['kota']
    );
    if (location !== undefined) payload.location = location;

    const avatarUrl = normalizeTextValue(
        body['avatarUrl'] ?? body['avatar'] ?? body['photoUrl'] ?? body['foto']
    );
    if (avatarUrl !== undefined) payload.avatarUrl = avatarUrl;

    const isFreshGraduate = toOptionalBoolean(
        body['isFreshGraduate'] ?? body['freshGraduate'] ?? body['fresh_graduate']
    );
    if (isFreshGraduate !== undefined) payload.isFreshGraduate = isFreshGraduate;

    const careerHistory = normalizeJsonValue(
        body['careerHistory'] ?? body['career'] ?? body['pengalamanKerja'] ?? body['experience']
    );
    if (careerHistory !== undefined) payload.careerHistory = careerHistory as JsonFieldValue;

    const education = normalizeJsonValue(
        body['education'] ?? body['pendidikan'] ?? body['educations']
    );
    if (education !== undefined) payload.education = education as JsonFieldValue;

    const certifications = normalizeJsonValue(
        body['certifications'] ?? body['sertifikasi'] ?? body['licenses'] ?? body['certificates']
    );
    if (certifications !== undefined) payload.certifications = certifications as JsonFieldValue;

    const skills = normalizeJsonValue(body['skills'] ?? body['keahlian'] ?? body['skill']);
    if (skills !== undefined) payload.skills = skills as JsonFieldValue;

    return payload;
};

/**
 * Mengambil profil user yang sedang login (tanpa field sensitif `password`).
 * Dipakai oleh `GET /api/profile`.
 */
export const getProfile = async (req: Request, res: Response): Promise<void> => {
    try {
        const userId = req.user?.id;
        if (!userId) {
            res.status(401).json({ message: 'Tidak terotentikasi. Silakan login terlebih dahulu.' });
            return;
        }

        const user = await db.orm.public.User.where({ id: String(userId) }).first();
        if (!user) {
            res.status(404).json({ message: 'User tidak ditemukan' });
            return;
        }

        res.status(200).json({ user: serializeUser(user) });
    } catch (error) {
        res.status(500).json({ message: 'Error server', error });
    }
};

/**
 * Memperbarui profil user yang sedang login (partial update, khusus pemilik akun).
 *
 * Menerima `application/json` maupun `multipart/form-data`. Bila frontend
 * mengunggah berkas foto profil (field apa pun, mis. `avatar`/`photo`/`file`),
 * lokasi berkas (`/uploads/avatars/<nama>`) dipakai sebagai `avatarUrl`.
 *
 * Seluruh field bersifat OPSIONAL: hanya field yang dikirim yang diubah, sisanya
 * dibiarkan utuh. Field JSON (`careerHistory`, `education`, `certifications`,
 * `skills`) menerima objek/array (JSON) atau string JSON (multipart).
 */
export const updateProfile = async (req: Request, res: Response): Promise<void> => {
    try {
        const userId = req.user?.id;
        if (!userId) {
            res.status(401).json({ message: 'Tidak terotentikasi. Silakan login terlebih dahulu.' });
            return;
        }

        const body = (req.body ?? {}) as Record<string, unknown>;
        const updateData = extractProfileFields(body);

        // Bila frontend mengunggah berkas foto profil, file tersebut menang
        // (menimpa avatarUrl berbasis teks).
        const avatarFile = collectUploadedFiles(req)[0];
        if (avatarFile) {
            updateData.avatarUrl = buildAvatarFileUrl(avatarFile);
        }

        if (Object.keys(updateData).length === 0) {
            res.status(400).json({ message: 'Tidak ada field profil yang dikirim untuk diperbarui!' });
            return;
        }

        const existingUser = await db.orm.public.User.where({ id: String(userId) }).first();
        if (!existingUser) {
            res.status(404).json({ message: 'User tidak ditemukan' });
            return;
        }

        // Simpan langsung ke PostgreSQL via Prisma, lalu ambil record terbaru.
        const updatedUser = await db.orm.public.User
            .where({ id: String(userId) })
            .update(updateData);

        if (!updatedUser) {
            res.status(404).json({ message: 'User tidak ditemukan' });
            return;
        }

        res.status(200).json({
            message: 'Profil berhasil diperbarui!',
            user: serializeUser(updatedUser),
        });
    } catch (error) {
        res.status(500).json({ message: 'Error server', error });
    }
};
