import { Router } from 'express';

import * as bannerController from '../controllers/bannerController';
import { protect, restrictTo } from '../middlewares/authMiddleware';

const router = Router();

router.use(protect);

// Leitura - todos os autenticados
router.get('/', bannerController.getAllBanners);
router.get('/:id', bannerController.getBannerById);

// Escrita - admin, owner, local_manager
router.post('/', restrictTo('admin', 'owner', 'local_manager'), bannerController.createBanner);
router.put('/:id', restrictTo('admin', 'owner', 'local_manager'), bannerController.updateBanner);
router.delete('/:id', restrictTo('admin', 'owner', 'local_manager'), bannerController.deleteBanner);

export = router;
