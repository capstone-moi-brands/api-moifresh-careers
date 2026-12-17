import { Router } from 'express';
import { getProfile, updateProfile } from '../controllers/profile.controller';
import { authenticateToken } from '../middlewares/auth.middleware';
import { uploadAvatar } from '../middlewares/upload.middleware';

const router = Router();

// Ambil profil user yang sedang login (tanpa field sensitif).
router.get('/', authenticateToken, getProfile);

// Perbarui profil. Mendukung `application/json` maupun `multipart/form-data`
// (untuk unggah berkas foto profil). `uploadAvatar` hanya memproses request
// multipart; request JSON dilewatkan apa adanya. Tersedia sebagai PUT & PATCH.
router.put('/', authenticateToken, uploadAvatar, updateProfile);
router.patch('/', authenticateToken, uploadAvatar, updateProfile);

export default router;
