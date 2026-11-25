import { Router } from 'express';

import upload from '../config/multer';
import UserController from '../controllers/userController';
import { protect, restrictTo } from '../middlewares/authMiddleware';

const router = Router();

// All routes below are protected
router.use(protect);

router.patch('/avatar', upload.single('avatar'), UserController.updateAvatar);

// --- Current User Routes ---
router.get('/me', UserController.getMe);
router.put('/me', UserController.updateMe);

// --- Admin / Generic Routes ---
router.get('/', restrictTo('admin'), UserController.getAllUsers);
router.get('/:id', UserController.getUserById);

// A ROTA QUE ESTAMOS TESTANDO:
router.post('/', restrictTo('admin'), UserController.createUser);

router.put('/:id', restrictTo('admin'), UserController.updateUser);
router.delete('/:id', restrictTo('admin'), UserController.deleteUser);

export = router;
