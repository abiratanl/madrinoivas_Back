import { Router } from 'express';

import * as customerController from '../controllers/customerController';
import { protect, restrictTo } from '../middlewares/authMiddleware';
import { requireStoreScope } from '../middlewares/storeScopeMiddleware';

const router = Router();

router.use(protect);
router.use(restrictTo('admin', 'owner', 'local_manager', 'attendant'));
router.use(requireStoreScope);

router.get('/', customerController.getAllCustomers);
router.get('/:id', customerController.getCustomerById);
router.post('/', customerController.createCustomer);
router.put('/:id', customerController.updateCustomer);
router.delete('/:id', customerController.deleteCustomer); // Esta chamará o softDelete no Model
router.delete(
  '/:id/hard',
  restrictTo('admin', 'owner', 'local_manager'),
  customerController.hardDeleteCustomer,
);

// Futuramente: Adicionar rotas para adicionar/remover endereços específicos
// router.post('/:id/addresses', customerController.addAddress);
// router.delete('/addresses/:addressId', customerController.removeAddress);

export = router;
