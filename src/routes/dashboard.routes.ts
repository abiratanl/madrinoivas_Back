import { Router } from 'express';

import * as dashboardController from '../controllers/dashboardController';
import { protect, restrictTo } from '../middlewares/authMiddleware';

const router = Router();

router.use(protect);

router.get('/general', restrictTo('owner', 'admin'), dashboardController.getGeneralDashboard);

router.get(
  '/local/:storeId',
  restrictTo('local_manager', 'admin'),
  dashboardController.getLocalDashboard,
);

export = router;
