import { Router } from 'express';

import * as transferController from '../controllers/transferController';
import { protect, restrictTo } from '../middlewares/authMiddleware';
import { requireStoreScope } from '../middlewares/storeScopeMiddleware';

const router = Router();

router.use(protect);
router.use(restrictTo('admin', 'owner', 'local_manager', 'attendant'));
router.use(requireStoreScope);

// --- Rotas originais (Transfer-centric) ---
router.get('/', transferController.getMyTransfers);
router.post('/request', transferController.requestTransfer);
router.post('/receive', transferController.receiveTransfer);

// --- Rotas para Cancelamento ---
router.patch('/:id/cancel', transferController.cancelTransfer);

// --- Rotas para Edição ---
router.put('/:id', transferController.updateTransfer);

export = router;
