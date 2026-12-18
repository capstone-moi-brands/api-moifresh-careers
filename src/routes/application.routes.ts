import { Router } from 'express';
import {
    applyJob,
    getAllApplications,
    getMyApplications,
    getApplicationsByJob,
    getApplicationById,
    updateApplicationStatus,
    updateApplicationNote,
    sendApplicationEmail,
} from '../controllers/application.controller';
import { authenticateToken, authorizeRoles } from '../middlewares/auth.middleware';
import { uploadApplicationFiles } from '../middlewares/upload.middleware';

const router = Router();

router.get('/', authenticateToken, authorizeRoles('HR'), getAllApplications);
router.post('/', authenticateToken, authorizeRoles('APPLICANT'), uploadApplicationFiles, applyJob);
router.get('/my', authenticateToken, authorizeRoles('APPLICANT'), getMyApplications);
router.get('/me', authenticateToken, authorizeRoles('APPLICANT'), getMyApplications);
router.get('/job/:jobId', authenticateToken, authorizeRoles('HR'), getApplicationsByJob);
router.get('/:id', authenticateToken, getApplicationById);
// Update status seleksi & pesan HRD (khusus HR). Tersedia dalam beberapa bentuk
// agar selaras dengan pemanggilan frontend: `PATCH /:id/status`, `PATCH /:id`,
// dan `PUT /:id` — semuanya menuju handler yang sama.
router.patch('/:id/status', authenticateToken, authorizeRoles('HR'), updateApplicationStatus);
// Simpan catatan HRD saja (khusus HR) tanpa mengubah status lamaran. Menerima
// field `hrdNote`/`hrMessage`/`hrNote` dari UI HRD.
router.patch('/:id/note', authenticateToken, authorizeRoles('HR'), updateApplicationNote);
// Kirim email status keputusan HRD (INTERVIEW / ACCEPTED / REJECTED) ke pelamar via Resend.
router.post('/:id/send-email', authenticateToken, authorizeRoles('HR'), sendApplicationEmail);
router.patch('/:id', authenticateToken, authorizeRoles('HR'), updateApplicationStatus);
router.put('/:id', authenticateToken, authorizeRoles('HR'), updateApplicationStatus);

export default router;
