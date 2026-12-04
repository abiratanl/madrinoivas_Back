import { Router } from 'express';

import * as paymentController from '../controllers/paymentController';
import * as receiptController from '../controllers/receiptController';
import { protect, restrictTo } from '../middlewares/authMiddleware';
import { requireStoreScope } from '../middlewares/storeScopeMiddleware';

const router = Router();

router.use(protect);
router.use(restrictTo('admin', 'owner', 'local_manager', 'attendant'));
router.use(requireStoreScope);

// Registrar pagamento
router.post('/', paymentController.createPayment);

// Ver histórico de pagamentos de um aluguel
router.get('/rental/:rentalId', paymentController.getPaymentsByRental);

// Edit a confirmed payment (admin/owner/local_manager)
router.patch(
  '/:id',
  restrictTo('admin', 'owner', 'local_manager'),
  paymentController.updatePayment,
);

// Soft-cancel a payment (admin/owner/local_manager)
router.post(
  '/:id/cancel',
  restrictTo('admin', 'owner', 'local_manager'),
  paymentController.cancelPayment,
);

// Issue a signed receipt for a confirmed payment
router.post('/:id/receipt', receiptController.issueReceipt);

// List receipts issued for a payment
router.get('/:id/receipts', receiptController.getReceiptsByPayment);

export = router;
