const prisma = require('../config/prisma');

class ProductModel {
  static async findAll(filters = {}) {
    const where = {};

    if (filters.store_id) where.store_id = filters.store_id;
    if (filters.category_id && filters.category_id !== '') where.category_id = filters.category_id;
    if (filters.collection_id && filters.collection_id !== '') {
      where.collection_id = filters.collection_id;
    }
    if (filters.status && filters.status !== '') where.status = filters.status;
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

  static async findById(id) {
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

  static async getImagesByProductId(productId) {
    return prisma.productImage.findMany({
      where: { product_id: productId },
      orderBy: [{ is_main: 'desc' }, { created_at: 'asc' }],
    });
  }

  static async deleteImages(productId, imageIdsToKeep = []) {
    const currentImages = await this.getImagesByProductId(productId);
    const idsToKeepSet = new Set(imageIdsToKeep);

    const toDelete = currentImages.filter((img) => !idsToKeepSet.has(img.id));

    if (toDelete.length === 0) return;

    const { S3Client, DeleteObjectCommand } = require('@aws-sdk/client-s3');
    const r2Client = new S3Client({
      region: 'auto',
      endpoint: process.env.AWS_ENDPOINT,
      credentials: {
        accessKeyId: process.env.AWS_ACCESS_KEY_ID,
        secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY,
      },
    });

    const baseUrl = process.env.AWS_URL.replace(/\/$/, '');
    const bucket = process.env.AWS_BUCKET;

    const extractKey = (url) => {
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
    if (deletedMain && imageIdsToKeep.length > 0) {
      await prisma.productImage.updateMany({
        where: { id: imageIdsToKeep[0] },
        data: { is_main: true },
      });
    }
  }

  static async resetMainImage(productId) {
    await prisma.productImage.updateMany({
      where: { product_id: productId },
      data: { is_main: false },
    });
  }

  static async setMainImage(productId, imageId) {
    await this.resetMainImage(productId);
    await prisma.productImage.updateMany({
      where: { id: imageId, product_id: productId },
      data: { is_main: true },
    });
  }

  static async addImages(productId, imagesArray) {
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

  static async create(data) {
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
        status: status || 'available',
        is_featured: Boolean(is_featured),
      },
    });

    return created.id;
  }

  static async update(id, data, tx = null) {
    const client = tx || prisma;
    const fields = {};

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
    ];

    for (const field of allowedFields) {
      if (data[field] !== undefined) {
        fields[field] = field === 'is_featured' ? Boolean(data[field]) : data[field];
      }
    }

    if (Object.keys(fields).length === 0) return false;

    const result = await client.product.updateMany({ where: { id }, data: fields });
    return result.count > 0;
  }

  static async delete(id) {
    const result = await prisma.product.deleteMany({ where: { id } });
    return result.count > 0;
  }
}

module.exports = ProductModel;
