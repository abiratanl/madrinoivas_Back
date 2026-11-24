const prisma = require('../config/prisma');

class CollectionModel {
  static async findAll(filters = {}) {
    const now = new Date();

    const where = {
      AND: [
        { OR: [{ start_at: null }, { start_at: { lte: now } }] },
        { OR: [{ end_at: null }, { end_at: { gte: now } }] },
      ],
    };

    if (filters.store_id) where.store_id = filters.store_id;
    if (filters.is_active !== undefined) where.is_active = Boolean(filters.is_active);
    if (filters.slug) where.slug = filters.slug;

    const rows = await prisma.collection.findMany({
      where,
      include: {
        _count: { select: { products: { where: { status: 'available' } } } },
      },
      orderBy: [{ position: 'asc' }, { created_at: 'desc' }],
    });

    return rows.map(({ _count, ...row }) => ({
      ...row,
      products_count: _count.products,
    }));
  }

  static async findById(id) {
    const row = await prisma.collection.findUnique({
      where: { id },
      include: { store: { select: { name: true } } },
    });
    if (!row) return null;

    const { store, ...collection } = row;
    return { ...collection, store_name: store.name };
  }

  static async findBySlug(slug, storeId) {
    const now = new Date();

    const row = await prisma.collection.findFirst({
      where: {
        slug,
        store_id: storeId,
        AND: [
          { OR: [{ start_at: null }, { start_at: { lte: now } }] },
          { OR: [{ end_at: null }, { end_at: { gte: now } }] },
        ],
      },
      include: {
        _count: { select: { products: { where: { status: 'available' } } } },
      },
    });
    if (!row) return null;

    const { _count, ...collection } = row;
    return { ...collection, products_count: _count.products };
  }

  static async create(data) {
    const {
      store_id,
      name,
      slug,
      description,
      cover_image_url,
      position,
      is_active,
      start_at,
      end_at,
    } = data;

    const created = await prisma.collection.create({
      data: {
        store_id,
        name,
        slug,
        description: description || null,
        cover_image_url: cover_image_url || null,
        position: position || 0,
        is_active: is_active !== undefined ? Boolean(is_active) : true,
        start_at: start_at || null,
        end_at: end_at || null,
      },
    });

    return created.id;
  }

  static async update(id, data) {
    const fields = {};

    const allowedFields = [
      'name',
      'slug',
      'description',
      'cover_image_url',
      'position',
      'is_active',
      'start_at',
      'end_at',
    ];

    for (const field of allowedFields) {
      if (data[field] !== undefined) {
        fields[field] = field === 'is_active' ? Boolean(data[field]) : data[field];
      }
    }

    if (Object.keys(fields).length === 0) return false;

    const result = await prisma.collection.updateMany({ where: { id }, data: fields });
    return result.count > 0;
  }

  static async delete(id) {
    const result = await prisma.collection.deleteMany({ where: { id } });
    return result.count > 0;
  }

  static async slugExists(slug, storeId, excludeId = null) {
    const count = await prisma.collection.count({
      where: {
        slug,
        store_id: storeId,
        ...(excludeId ? { id: { not: excludeId } } : {}),
      },
    });
    return count > 0;
  }
}

module.exports = CollectionModel;
