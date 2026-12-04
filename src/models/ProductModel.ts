import { DeleteObjectCommand, S3Client } from '@aws-sdk/client-s3';
import type { Prisma, ProductImage, ProductStatus } from '@prisma/client';

import prisma from '../config/prisma';

type TxClient = Prisma.TransactionClient;

interface ProductFilters {
  store_id?: string;
  category_id?: string;
  collection_id?: string;
  status?: string;
  is_featured?: boolean | number | string;
}

interface ProductImageInput {
  id: string;
  url_thumb: string;
  url_full: string;
  is_main?: boolean | number | null;
}

interface ProductInput {
  store_id: string;
  category_id?: string | null;
  collection_id?: string | null;
  code: string;
  name: string;
  description?: string | null;
  size?: string | null;
  color?: string | null;
  brand?: string | null;
  purchase_price?: number | string;
  rental_price?: number | string;
  status?: string;
  is_featured?: boolean | number;
}

type ProductUpdateInput = Partial<ProductInput>;

class ProductModel {
  static async findAll(filters: ProductFilters = {}) {
    const where: Prisma.ProductWhereInput = {};

    if (filters.store_id) where.store_id = filters.store_id;
    if (filters.category_id && filters.category_id !== '') where.category_id = filters.category_id;
    if (filters.collection_id && filters.collection_id !== '') {
      where.collection_id = filters.collection_id;
    }
    if (filters.status && filters.status !== '') where.status = filters.status as ProductStatus;
    if (filters.is_featured !== undefined) where.is_featured = Boolean(filters.is_featured);

    const rows = await prisma.product.findMany({
      where,
      include: {
        images: { where: { is_main: true }, take: 1 },
        category: { select: { name: true } },
        collection: { select: { name: true, slug: true } },
      },
      orderBy: { created_at: 'desc' },
    });

    return rows.map(({ images, category, collection, ...row }) => ({
      ...row,
      image_url: images[0] ? images[0].url_thumb : null,
      category_name: category ? category.name : null,
      collection_name: collection ? collection.name : null,
      collection_slug: collection ? collection.slug : null,
    }));
  }

  static async findById(id: string) {
    const row = await prisma.product.findUnique({
      where: { id },
      include: {
        category: { select: { name: true } },
        collection: { select: { name: true, slug: true } },
        store: { select: { name: true } },
      },
    });
    if (!row) return null;

    const { category, collection, store, ...product } = row;
    return {
      ...product,
      category_name: category ? category.name : null,
      collection_name: collection ? collection.name : null,
      collection_slug: collection ? collection.slug : null,
      store_name: store.name,
    };
  }

  static async getImagesByProductId(productId: string): Promise<ProductImage[]> {
    return prisma.productImage.findMany({
      where: { product_id: productId },
      orderBy: [{ is_main: 'desc' }, { created_at: 'asc' }],
    });
  }

  static async deleteImages(productId: string, imageIdsToKeep: string[] = []): Promise<void> {
    const currentImages = await this.getImagesByProductId(productId);
    const idsToKeepSet = new Set(imageIdsToKeep);

    const toDelete = currentImages.filter((img) => !idsToKeepSet.has(img.id));

    if (toDelete.length === 0) return;

    const r2Client = new S3Client({
      region: 'auto',
      endpoint: process.env.AWS_ENDPOINT,
      credentials: {
        accessKeyId: process.env.AWS_ACCESS_KEY_ID as string,
        secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY as string,
      },
    });

    const baseUrl = (process.env.AWS_URL as string).replace(/\/$/, '');
    const bucket = process.env.AWS_BUCKET;

    const extractKey = (url: string): string | null => {
      const prefix = `${baseUrl}/`;
      return url.startsWith(prefix) ? url.slice(prefix.length) : null;
    };

    for (const img of toDelete) {
      const fullKey = extractKey(img.url_full);
      const thumbKey = extractKey(img.url_thumb);

      if (fullKey) {
        await r2Client.send(new DeleteObjectCommand({ Bucket: bucket, Key: fullKey }));
      }
      if (thumbKey) {
        await r2Client.send(new DeleteObjectCommand({ Bucket: bucket, Key: thumbKey }));
      }
    }

    await prisma.productImage.deleteMany({
      where: { id: { in: toDelete.map((img) => img.id) } },
    });

    const deletedMain = toDelete.some((img) => img.is_main);
    const firstKeptId = imageIdsToKeep[0];
    if (deletedMain && firstKeptId) {
      await prisma.productImage.updateMany({
        where: { id: firstKeptId },
        data: { is_main: true },
      });
    }
  }

  static async resetMainImage(productId: string): Promise<void> {
    await prisma.productImage.updateMany({
      where: { product_id: productId },
      data: { is_main: false },
    });
  }

  static async setMainImage(productId: string, imageId: string): Promise<void> {
    await this.resetMainImage(productId);
    await prisma.productImage.updateMany({
      where: { id: imageId, product_id: productId },
      data: { is_main: true },
    });
  }

  static async addImages(productId: string, imagesArray: ProductImageInput[]): Promise<void> {
    if (!imagesArray || imagesArray.length === 0) return;

    await prisma.productImage.createMany({
      data: imagesArray.map((img) => ({
        id: img.id,
        product_id: productId,
        url_thumb: img.url_thumb,
        url_full: img.url_full,
        is_main: Boolean(img.is_main),
      })),
    });
  }

  static async create(data: ProductInput): Promise<string> {
    const {
      store_id,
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
      is_featured,
    } = data;

    const created = await prisma.product.create({
      data: {
        store_id,
        category_id: category_id || null,
        collection_id: collection_id || null,
        code,
        name,
        description: description || null,
        size: size || null,
        color: color || null,
        brand: brand || null,
        purchase_price: purchase_price || 0,
        rental_price: rental_price || 0,
        status: (status || 'available') as ProductStatus,
        is_featured: Boolean(is_featured),
      },
    });

    return created.id;
  }

  static async update(
    id: string,
    data: ProductUpdateInput,
    tx: TxClient | null = null,
  ): Promise<boolean> {
    const client = tx || prisma;
    const fields: Prisma.ProductUncheckedUpdateManyInput = {};

    const allowedFields = [
      'category_id',
      'collection_id',
      'code',
      'name',
      'description',
      'size',
      'color',
      'brand',
      'purchase_price',
      'rental_price',
      'status',
      'store_id',
      'is_featured',
    ] as const;

    for (const field of allowedFields) {
      const value = data[field];
      if (value !== undefined) {
        fields[field] = field === 'is_featured' ? Boolean(value) : (value as never);
      }
    }

    if (Object.keys(fields).length === 0) return false;

    const result = await client.product.updateMany({ where: { id }, data: fields });
    return result.count > 0;
  }

  static async delete(id: string): Promise<boolean> {
    const result = await prisma.product.deleteMany({ where: { id } });
    return result.count > 0;
  }
}

export = ProductModel;
