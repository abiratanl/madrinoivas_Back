import { Router } from 'express';

import * as contractController from '../controllers/contractController';
import { protect, restrictTo } from '../middlewares/authMiddleware';
import { requireStoreScope } from '../middlewares/storeScopeMiddleware';

const router = Router();

router.use(protect);
router.use(restrictTo('admin', 'owner', 'local_manager', 'attendant'));
router.use(requireStoreScope);

// Dual PDF persistence flow: generate the draft, then sign it.
router.post('/generate', contractController.generateContractDraft);
router.post('/:id/sign', contractController.signContract);
router.post(
  '/:id/cancel',
  restrictTo('admin', 'owner', 'local_manager'),
  contractController.cancelContract,
);

router.get('/:id/pdf', contractController.getContractPdf);
router.post('/:id/send-email', contractController.sendContractEmail);
router.post('/:id/send-whatsapp', contractController.sendContractWhatsApp);

export = router;
