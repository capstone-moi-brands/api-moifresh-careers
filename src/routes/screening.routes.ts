import { Router } from 'express';
import { screenApplication, rescreenApplication, getScreeningResult } from '../controllers/screening.controller';
import { authenticateToken, authorizeRoles } from '../middlewares/auth.middleware';

const router = Router();

router.post('/:applicationId', authenticateToken, authorizeRoles('HR'), screenApplication);
// Endpoint re-screening khusus HR untuk pengujian / menjalankan ulang evaluasi AI.
router.post('/:applicationId/rescreen', authenticateToken, authorizeRoles('HR'), rescreenApplication);
router.get('/:applicationId', authenticateToken, getScreeningResult);

export default router;
