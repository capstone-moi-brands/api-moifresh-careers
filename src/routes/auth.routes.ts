import { Router } from 'express';
import {
    register,
    login,
    logout,
    getUserData,
    getHrAccounts,
    createHrAccount,
} from '../controllers/auth.controller';
import { authenticateToken, authorizeRoles } from '../middlewares/auth.middleware';

const router = Router();

router.post('/register', register);
router.post('/login', login);
router.post('/logout', logout);
router.get('/user', authenticateToken, getUserData);
router.get('/hr-accounts', authenticateToken, authorizeRoles('HR'), getHrAccounts);
router.post('/hr-accounts', authenticateToken, authorizeRoles('HR'), createHrAccount);

export default router;
