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
const ALLOWED_MIME_TYPES = [
    'application/pdf',
    'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
];

const fileFilter: multer.Options['fileFilter'] = (_req, file, cb) => {
    if (ALLOWED_MIME_TYPES.includes(file.mimetype)) {
        cb(null, true);
    } else {
        cb(new Error('Format file tidak didukung! Hanya file PDF atau dokumen (DOC/DOCX) yang diperbolehkan.'));
    }
};

// Nama field yang lazim dipakai front-end saat mengirim berkas lamaran.
// Dipakai oleh controller saat mengekstrak CV dari `req.files` bentuk objek.
export const APPLICATION_FILE_FIELDS = [
    'cv',
    'resume',
    'coverLetter',
    'suratLamaran',
    'cvFile',
    'file',
    'document',
];

// Dipertahankan untuk kompatibilitas (mis. endpoint lain yang hanya butuh satu CV).
export const uploadCV = multer({
    storage,
    limits: {
        fileSize: 5 * 1024 * 1024,
    },
    fileFilter,
});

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
