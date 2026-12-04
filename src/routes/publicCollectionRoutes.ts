import { Router, type Request, type Response } from 'express';

import Collection from '../models/CollectionModel';

const router = Router();

router.get('/', async (req: Request, res: Response) => {
  try {
    const { store_id } = req.query;

    const filters: { is_active: boolean; store_id?: string } = { is_active: true };
    if (store_id) filters.store_id = store_id as string;

    const collections = await Collection.findAll(filters);

    res.status(200).json({ status: 'success', results: collections.length, data: collections });
  } catch (error) {
    console.error('Error getting public collections:', error);
    res.status(500).json({ status: 'error', message: 'Erro ao buscar coleções.' });
  }
});

router.get('/:slug', async (req: Request, res: Response) => {
  try {
    const { slug } = req.params;
    const { store_id } = req.query;

    if (!store_id) {
      return res.status(400).json({ status: 'error', message: 'Loja não identificada.' });
    }

    const collection = await Collection.findBySlug(slug as string, store_id as string);

    if (!collection) {
      return res.status(404).json({ status: 'error', message: 'Coleção não encontrada.' });
    }

    res.status(200).json({ status: 'success', data: collection });
  } catch (error) {
    console.error('Error getting public collection by slug:', error);
    res.status(500).json({ status: 'error', message: 'Erro interno.' });
  }
});

export = router;
