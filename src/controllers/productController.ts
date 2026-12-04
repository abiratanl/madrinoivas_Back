import type { Request, Response } from 'express';

import {
  canAccessStore,
  getUserStoreId,
  isGlobalRole,
  resolveStoreId,
} from '../middlewares/storeScopeMiddleware';
import Product from '../models/ProductModel';

// Statuses a user may set directly through the product form. Stock-affecting
// statuses (rented/reserved/transferring) are managed by the rental/transfer flows.
const SETTABLE_PRODUCT_STATUSES = ['available', 'laundry', 'maintenance', 'discarded'];

const isValidProductStatus = (value: unknown): boolean =>
  typeof value === 'string' && SETTABLE_PRODUCT_STATUSES.includes(value);

export const getAllProducts = async (req: Request, res: Response) => {
  try {
    const filters: {
      store_id?: string;
      category_id?: string;
      collection_id?: string;
      status?: string;
      is_featured?: boolean;
    } = {};

    // ============================================================
    // LÓGICA DE FILTRO DE LOJA (CORRIGIDA)
    // ============================================================

    // 1. Busca global é exclusiva de admin/owner (visão consolidada da rede).
    const requestedGlobal = req.query.global_search === 'true';
    const isGlobal = requestedGlobal && isGlobalRole(req.user);

    if (!isGlobal) {
      const storeId = resolveStoreId(req.user, req.query.store_id as string | undefined);
      if (storeId) filters.store_id = storeId;
    }

    // ============================================================
    // OTHER FILTERS
    // ============================================================

    if (req.query.category_id) filters.category_id = req.query.category_id as string;
    if (req.query.collection_id) filters.collection_id = req.query.collection_id as string;
    if (req.query.status) filters.status = req.query.status as string;

    // Home Page filter (Featured)
    if (req.query.is_featured) filters.is_featured = req.query.is_featured === 'true';

    // Search in Model (which already does JOIN with images and categories)
    const products = await Product.findAll(filters);

    res.status(200).json({ status: 'success', results: products.length, data: products });
  } catch (error) {
    console.error('Error getting products:', error);
    res.status(500).json({ status: 'error', message: 'Erro ao buscar produtos.' });
  }
};

export const getProductById = async (req: Request, res: Response) => {
  try {
    const { id } = req.params;

    // 1. Get product data
    const product = await Product.findById(id as string);

    if (!product) {
      return res.status(404).json({ status: 'error', message: 'Produto não encontrado.' });
    }

    if (!canAccessStore(req.user, product.store_id)) {
      return res.status(403).json({ status: 'error', message: 'Acesso negado a este produto.' });
    }

    // 2. Get gallery images
    const images = await Product.getImagesByProductId(id as string);

    // Return product with images array
    res.status(200).json({
      status: 'success',
      data: {
        ...product,
        images: images,
      },
    });
  } catch (error) {
    console.error('Error getting product:', error);
    res.status(500).json({ status: 'error', message: 'Erro interno.' });
  }
};

export const createProduct = async (req: Request, res: Response) => {
  try {
    const {
      category_id,
      collection_id,
      code,
      name,
      description,
      size,
      color,
      brand,
      purchase_price,
      rental_price,
      status,
      store_id,
      is_featured,
    } = req.body;

    // Basic Validations
    if (!name || !rental_price || !code) {
      return res
        .status(400)
        .json({ status: 'error', message: 'Nome, Código e Preço são obrigatórios.' });
    }

    if (status && !isValidProductStatus(status)) {
      return res.status(400).json({
        status: 'error',
        message: 'Status de produto inválido.',
      });
    }

    // --- STORE PERMISSION LOGIC (CHANGE HERE) ---
    let finalStoreId: string | null | undefined;

    if (isGlobalRole(req.user)) {
      // Admin/owner MUST send store_id via dropdown
      if (!store_id) {
        return res
          .status(400)
          .json({ status: 'error', message: 'Administradores devem selecionar a Loja.' });
      }
      finalStoreId = store_id;
    } else {
      // Scoped users (local_manager/attendant) always use their own store
      finalStoreId = getUserStoreId(req.user);
    }

    if (!finalStoreId) {
      return res.status(403).json({
        status: 'error',
        message: 'Usuário sem loja vinculada. Contate o administrador.',
      });
    }

    // 1. Create Product
    const newProductId = await Product.create({
      store_id: finalStoreId,
      category_id,
      collection_id,
      code,
      name,
      description,
      size,
      color,
      brand,
      purchase_price,
      rental_price,
      status,
      is_featured: is_featured === 'true' || is_featured === true ? 1 : 0,
    });

    // 2. Save images (if any processed by middleware)
    if (req.processedImages && req.processedImages.length > 0) {
      await Product.addImages(newProductId, req.processedImages);
    }

    res.status(201).json({
      status: 'success',
      message: 'Produto cadastrado com sucesso!',
      productId: newProductId,
    });
  } catch (error) {
    console.error('Error creating product:', error);
    res.status(500).json({ status: 'error', message: 'Erro ao criar produto.' });
  }
};

export const updateProduct = async (req: Request, res: Response) => {
  try {
    const { id } = req.params;

    // Check existence
    const existingProduct = await Product.findById(id as string);
    if (!existingProduct) return res.status(404).json({ message: 'Produto não encontrado.' });

    if (!canAccessStore(req.user, existingProduct.store_id)) {
      return res.status(403).json({ message: 'Você não tem permissão para editar este produto.' });
    }

    const data = { ...req.body };
    if (!isGlobalRole(req.user)) {
      delete data.store_id;
    }

    if (data.status !== undefined && !isValidProductStatus(data.status)) {
      return res.status(400).json({ status: 'error', message: 'Status de produto inválido.' });
    }

    // 1. Update text data
    await Product.update(id as string, data);

    // 2. Manage images: delete removed, add new
    let keepIds: string[] = [];
    if (req.body.existing_photo_ids) {
      try {
        const parsed: unknown = JSON.parse(req.body.existing_photo_ids);
        if (!Array.isArray(parsed)) throw new Error('not an array');
        keepIds = parsed as string[];
      } catch {
        return res
          .status(400)
          .json({ status: 'error', message: 'Lista de fotos existentes inválida.' });
      }
    }

    // Delete from R2 and DB images not in keep list
    await Product.deleteImages(id as string, keepIds);

    // Add new images (if any)
    if (req.processedImages && req.processedImages.length > 0) {
      // If there are new images, reset is_main for all existing images
      // to avoid duplicates in listing (multiple is_main = 1)
      await Product.resetMainImage(id as string);
      await Product.addImages(id as string, req.processedImages);
    }

    // Always apply main image selection (main_photo_index)
    // Index is global (existing + new images)
    if (
      (keepIds.length > 0 || (req.processedImages && req.processedImages.length > 0)) &&
      req.body.main_photo_index !== undefined
    ) {
      const mainIndex = parseInt(req.body.main_photo_index, 10) || 0;

      let mainImageId: string | null | undefined = null;

      if (mainIndex < keepIds.length) {
        // Main image is among kept existing images
        mainImageId = keepIds[mainIndex];
      } else if (req.processedImages && req.processedImages.length > 0) {
        // Main image is among new images
        const newImageIndex = mainIndex - keepIds.length;
        if (newImageIndex >= 0 && newImageIndex < req.processedImages.length) {
          mainImageId = req.processedImages[newImageIndex]?.id;
        }
      }

      const firstKeptId = keepIds[0];
      const firstNewImage = req.processedImages?.[0];
      if (mainImageId) {
        await Product.setMainImage(id as string, mainImageId);
      } else if (firstKeptId) {
        // Fallback: first kept image
        await Product.setMainImage(id as string, firstKeptId);
      } else if (firstNewImage) {
        // Fallback: first new image
        await Product.setMainImage(id as string, firstNewImage.id);
      }
    }

    res.status(200).json({ status: 'success', message: 'Produto atualizado com sucesso.' });
  } catch (error) {
    console.error('Error updating product:', error);
    res.status(500).json({ status: 'error', message: 'Erro ao atualizar produto.' });
  }
};

export const deleteProduct = async (req: Request, res: Response) => {
  try {
    const { id } = req.params;

    const existingProduct = await Product.findById(id as string);
    if (!existingProduct) return res.status(404).json({ message: 'Produto não encontrado.' });

    if (!canAccessStore(req.user, existingProduct.store_id)) {
      return res.status(403).json({ message: 'Você não tem permissão para excluir este produto.' });
    }

    // Product delete triggers CASCADE on images table
    await Product.delete(id as string);

    res.status(200).json({ status: 'success', message: 'Produto removido com sucesso.' });
  } catch (error) {
    console.error('Error deleting product:', error);
    res.status(500).json({ status: 'error', message: 'Erro ao deletar produto.' });
  }
};
