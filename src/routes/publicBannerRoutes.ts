import { Router, type Request, type Response } from 'express';

import Banner from '../models/BannerModel';

const router = Router();

router.get('/', async (req: Request, res: Response) => {
  try {
    const { store_id } = req.query;

    const filters: { is_active: boolean; store_id?: string } = { is_active: true };
    if (store_id) filters.store_id = store_id as string;

    const banners = await Banner.findAll(filters);

    res.status(200).json({ status: 'success', results: banners.length, data: banners });
  } catch (error) {
    console.error('Error getting public banners:', error);
    res.status(500).json({ status: 'error', message: 'Erro ao buscar banners.' });
  }
});

export = router;
