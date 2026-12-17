import multer from 'multer';
import path from 'path';
import fs from 'fs';

const uploadDir = path.join(process.cwd(), 'uploads', 'cvs');
if (!fs.existsSync(uploadDir)) {
    fs.mkdirSync(uploadDir, { recursive: true });
}

const storage = multer.diskStorage({
    destination: (_req, _file, cb) => {
        cb(null, uploadDir);
    },
    filename: (_req, file, cb) => {
        const uniqueSuffix = `${Date.now()}-${Math.round(Math.random() * 1e9)}`;
        const ext = path.extname(file.originalname);
        const baseName = path.basename(file.originalname, ext).replace(/[^a-zA-Z0-9]/g, '_');
        cb(null, `${baseName}-${uniqueSuffix}${ext}`);
    },
});

// Hanya berkas dokumen yang diizinkan (PDF serta Word DOC/DOCX). Filter ini
// dipakai bersama oleh `uploadCV` maupun `uploadApplicationFiles` agar CV dan
// dokumen pendukung lain tidak bisa disamarkan sebagai gambar/arsip/executable.
const PDF_MIME_TYPE = 'application/pdf';

const ALLOWED_MIME_TYPES = [
    PDF_MIME_TYPE,
    'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
];

// Nama field berkas CV/Resumé. Berkas pada field ini WAJIB berupa PDF.
export const CV_FILE_FIELDS = ['cv', 'resume', 'cvFile', 'curriculumVitae'];

// Nama field berkas surat lamaran. Boleh PDF/DOC/DOCX karena bukan CV.
export const COVER_LETTER_FILE_FIELDS = ['coverLetter', 'suratLamaran', 'motivationLetter', 'lamaran'];

// Nama field berkas umum (tanpa penanda jenis). Dipakai controller sebagai fallback
// untuk CV saat front-end tidak memakai satu pun nama field khusus CV di atas.
export const GENERIC_FILE_FIELDS = ['file', 'document', 'berkas', 'upload'];

// Daftar lengkap nama field berkas lamaran yang dikenal (referensi/kompatibilitas).
export const APPLICATION_FILE_FIELDS = [
    ...CV_FILE_FIELDS,
    ...COVER_LETTER_FILE_FIELDS,
    ...GENERIC_FILE_FIELDS,
];

// Menyeragamkan nama field agar pencocokan tidak sensitif huruf besar/kecil & pemisah
// (mis. `coverLetter`, `cover_letter`, dan `surat-lamaran` dianggap sama).
const normalizeFieldName = (name: string): string => name.replace(/[\s._-]/g, '').toLowerCase();

const isCvField = (fieldname: string): boolean => {
    const normalized = normalizeFieldName(fieldname);
    return CV_FILE_FIELDS.some((field) => normalizeFieldName(field) === normalized);
};

// Error dengan `name = 'MulterError'` agar ditangani handler global di `src/index.ts`
// sebagai 400 Bad Request (bukan 500) ketika format berkas pelamar tidak valid.
const uploadValidationError = (message: string): Error => {
    const error = new Error(message);
    error.name = 'MulterError';
    return error;
};

const fileFilter: multer.Options['fileFilter'] = (_req, file, cb) => {
    if (!ALLOWED_MIME_TYPES.includes(file.mimetype)) {
        cb(
            uploadValidationError(
                'Format file tidak didukung! Hanya file PDF atau dokumen (DOC/DOCX) yang diperbolehkan.'
            )
        );
        return;
    }

    // CV/Resumé wajib PDF; dokumen Word hanya boleh untuk lampiran (mis. surat lamaran).
    if (isCvField(file.fieldname) && file.mimetype !== PDF_MIME_TYPE) {
        cb(uploadValidationError('CV/Resumé harus berupa file PDF.'));
        return;
    }

    cb(null, true);
};

// Dipertahankan untuk kompatibilitas (mis. endpoint lain yang hanya butuh satu CV).
export const uploadCV = multer({
    storage,
    limits: {
        fileSize: 5 * 1024 * 1024,
    },
    fileFilter,
});

// ---------------------------------------------------------------------------
// Upload foto profil (avatar) untuk fitur "Perbarui Profil".
// ---------------------------------------------------------------------------

const avatarUploadDir = path.join(process.cwd(), 'uploads', 'avatars');
if (!fs.existsSync(avatarUploadDir)) {
    fs.mkdirSync(avatarUploadDir, { recursive: true });
}

const avatarStorage = multer.diskStorage({
    destination: (_req, _file, cb) => {
        cb(null, avatarUploadDir);
    },
    filename: (_req, file, cb) => {
        const uniqueSuffix = `${Date.now()}-${Math.round(Math.random() * 1e9)}`;
        const ext = path.extname(file.originalname).toLowerCase() || '.jpg';
        cb(null, `avatar-${uniqueSuffix}${ext}`);
    },
});

// Hanya berkas gambar yang diizinkan sebagai foto profil.
const ALLOWED_AVATAR_MIME_TYPES = [
    'image/jpeg',
    'image/png',
    'image/webp',
    'image/gif',
];

// Nama field berkas foto profil yang dikenal (referensi/kompatibilitas frontend).
export const AVATAR_FILE_FIELDS = [
    'avatar',
    'photo',
    'foto',
    'profilePicture',
    'profilePhoto',
    'image',
    'file',
];

const avatarFileFilter: multer.Options['fileFilter'] = (_req, file, cb) => {
    if (!ALLOWED_AVATAR_MIME_TYPES.includes(file.mimetype)) {
        cb(
            uploadValidationError(
                'Format foto profil tidak didukung! Gunakan gambar JPG, PNG, WEBP, atau GIF.'
            )
        );
        return;
    }
    cb(null, true);
};

// Middleware fleksibel untuk PUT/PATCH /api/profile. Memakai `upload.any()` agar
// menerima berkas foto dari nama field apa pun (avatar, photo, foto, file, dst.)
// tanpa memicu MulterError "Unexpected file field". Untuk request non-multipart
// (application/json), Multer melewatinya begitu saja sehingga body JSON tetap
// diproses oleh express.json().
export const uploadAvatar = multer({
    storage: avatarStorage,
    limits: {
        fileSize: 3 * 1024 * 1024,
        files: 1,
    },
    fileFilter: avatarFileFilter,
}).any();

// Middleware fleksibel untuk POST /api/applications. Memakai `upload.any()`
// sehingga menerima berkas dari field apa pun (cv, resume, coverLetter,
// suratLamaran, file, dst.) dan tidak lagi memicu MulterError
// "Unexpected file field". Tipe berkas tetap dibatasi PDF/dokumen melalui
// `fileFilter`, dan jumlah serta ukuran berkas dibatasi agar tidak disalahgunakan.
export const uploadApplicationFiles = multer({
    storage,
    limits: {
        fileSize: 5 * 1024 * 1024,
        files: 5,
    },
    fileFilter,
}).any();
