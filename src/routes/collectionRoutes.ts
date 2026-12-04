import { Router } from 'express';

import * as collectionController from '../controllers/collectionController';
import { protect, restrictTo } from '../middlewares/authMiddleware';

const router = Router();

router.use(protect);

// Leitura - todos os autenticados
router.get('/', collectionController.getAllCollections);
router.get('/slug/:slug', collectionController.getCollectionBySlug);
router.get('/:id', collectionController.getCollectionById);

// Escrita - admin, owner, local_manager
router.post(
  '/',
  restrictTo('admin', 'owner', 'local_manager'),
  collectionController.createCollection,
);
router.put(
  '/:id',
  restrictTo('admin', 'owner', 'local_manager'),
  collectionController.updateCollection,
);
router.delete(
  '/:id',
  restrictTo('admin', 'owner', 'local_manager'),
  collectionController.deleteCollection,
);

export = router;
