import { Router } from 'express';

// 1. Import the Controller
import * as authController from '../controllers/authController';
// 2. Import the Protection Middleware (to validate the Token)
import { protect } from '../middlewares/authMiddleware';
// 3. Import the Rate Limiter (to protect against Brute-Force login attacks)
import { loginLimiter } from '../middlewares/rateLimitMiddleware';

const router = Router();

// --- ROTAS ---

// Login (With Rate Limit applied)
router.post('/login', loginLimiter, authController.login);

// Forgot My Password Flow (Public)
router.post('/forgot-password', authController.forgotPassword);
router.post('/reset-password/:token', authController.resetPassword);

// Change Password (Private - Requires Token)
router.post('/change-password', protect, authController.changePassword);

export = router;
