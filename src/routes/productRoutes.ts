import { Router } from 'express';

import * as productController from '../controllers/productController';
import * as transferController from '../controllers/transferController';
import { protect, restrictTo } from '../middlewares/authMiddleware';
// 1. Importamos os middlewares de imagem
import { optimizeAndUploadImages, uploadArray } from '../middlewares/imageMiddleware';
import { requireStoreScope } from '../middlewares/storeScopeMiddleware';

const router = Router();

// --- ÁREA PÚBLICA (Sugestão) ---
// router.get('/featured', productController.getFeaturedProducts); (Será implementada para exibição de imagens na Home)

// --- ÁREA RESTRITA (Painel Administrativo) ---
// Todas as rotas abaixo exigem token de autenticação
router.use(protect);
router.use(restrictTo('admin', 'owner', 'local_manager', 'attendant'));
router.use(requireStoreScope);

// Rotas de Leitura
router.get('/', productController.getAllProducts);
router.get('/:id', productController.getProductById);

// Rota de Criação (POST)
// Fluxo: Recebe arquivos -> Otimiza/Sobe R2 -> Controller salva no BD
router.post(
  '/',
  uploadArray, // Middleware do Multer (recebe 'photos')
  optimizeAndUploadImages, // Middleware do Sharp/R2 (gera thumbnails e full)
  productController.createProduct,
);

// Rota de Atualização (PUT)
// Também precisa aceitar imagens caso o usuário esteja adicionando fotos novas
router.put('/:id', uploadArray, optimizeAndUploadImages, productController.updateProduct);

router.delete('/:id', productController.deleteProduct);

// --- ROTAS DE TRANSFERÊNCIA (Frontend: POST /products/:id/transfer e /products/:id/receive) ---
router.post('/:productId/transfer', transferController.requestTransferFromProduct);
router.post('/:productId/receive', transferController.receiveTransferFromProduct);
router.get('/:productId/transfers', transferController.getTransfersByProduct);

export = router;
