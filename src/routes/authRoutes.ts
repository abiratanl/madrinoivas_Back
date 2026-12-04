import { Router } from 'express';

// 1. Import the Controller
import * as authController from '../controllers/authController';
// 2. Import the Protection Middleware (to validate the Token)
import { protectAllowingPasswordChange } from '../middlewares/authMiddleware';
// 3. Import the Rate Limiters (to protect against Brute-Force and email bombing)
import { loginLimiter, sensitiveAuthLimiter } from '../middlewares/rateLimitMiddleware';

const router = Router();

// --- ROTAS ---

// Login (With Rate Limit applied)
router.post('/login', loginLimiter, authController.login);

// Forgot My Password Flow (Public, rate-limited to prevent email bombing)
router.post('/forgot-password', sensitiveAuthLimiter, authController.forgotPassword);
router.post('/reset-password/:token', sensitiveAuthLimiter, authController.resetPassword);

// Change Password (Private - Requires Token; accepts the restricted
// 'password_change' scope token issued on forced first-login change)
router.post(
  '/change-password',
  sensitiveAuthLimiter,
  protectAllowingPasswordChange,
  authController.changePassword,
);

export = router;
