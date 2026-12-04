import { Router } from 'express';

import * as categoryController from '../controllers/categoryController';
import { protect, restrictTo } from '../middlewares/authMiddleware';

const router = Router();

// Public Routes (or protected routes, depending on the rule. We'll leave public reading for the catalog)
router.get('/', categoryController.getAllCategories);
router.get('/:id', categoryController.getCategoryById);

// Protected Routes (Only logged-in users can create/edit)
const WRITE_ROLES = ['admin', 'owner', 'local_manager'] as const;

router.post('/', protect, restrictTo(...WRITE_ROLES), categoryController.createCategory);
router.put('/:id', protect, restrictTo(...WRITE_ROLES), categoryController.updateCategory);
router.delete('/:id', protect, restrictTo(...WRITE_ROLES), categoryController.deleteCategory);

export = router;
