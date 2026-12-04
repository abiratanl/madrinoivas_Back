import { Router, type Request, type Response } from 'express';

import Product from '../models/ProductModel';

const router = Router();

router.get('/', async (req: Request, res: Response) => {
  try {
    const { store_id, category_id, collection_id, status, is_featured } = req.query;

    const filters: {
      store_id?: string;
      category_id?: string;
      collection_id?: string;
      status?: string;
      is_featured?: boolean;
    } = {};
    if (store_id) filters.store_id = store_id as string;
    if (category_id) filters.category_id = category_id as string;
    if (collection_id) filters.collection_id = collection_id as string;
    if (status) filters.status = status as string;
    if (is_featured !== undefined) filters.is_featured = is_featured === 'true';

    const products = await Product.findAll(filters);

    res.status(200).json({ status: 'success', results: products.length, data: products });
  } catch (error) {
    console.error('Error getting public products:', error);
    res.status(500).json({ status: 'error', message: 'Erro ao buscar produtos.' });
  }
});

export = router;
