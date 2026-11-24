const prisma = require('../config/prisma');
const Product = require('./ProductModel');

const TRANSFER_INCLUDE = {
  product: {
    include: {
      category: { select: { name: true } },
      images: { where: { is_main: true }, take: 1 },
    },
  },
  from_store: { select: { name: true } },
  to_store: { select: { name: true } },
  requested_user: { select: { name: true } },
  received_user: { select: { name: true } },
};

// Rebuilds the shape previously produced by the flat JOIN row
const mapTransferRow = (t) => {
  const p = t.product;
  const product = {
    id: t.product_id,
    product_id: t.product_id,
    code: p.code,
    name: p.name,
    description: p.description,
    size: p.size,
    color: p.color,
    brand: p.brand,
    purchase_price: p.purchase_price,
    rental_price: p.rental_price,
    status: p.status,
    category_id: p.category_id,
    store_id: p.store_id,
    is_featured: p.is_featured,
    created_at: p.created_at,
    updated_at: p.updated_at,
    category_name: p.category ? p.category.name : null,
    image_url: p.images[0] ? p.images[0].url_thumb : null,
    images: [],
  };

  return {
    transfer_id: t.id,
    product_id: t.product_id,
    from_store_id: t.from_store_id,
    to_store_id: t.to_store_id,
    requested_by: t.requested_by,
    received_by: t.received_by,
    transfer_status: t.status,
    notes: t.notes,
    requested_at: t.requested_at,
    received_at: t.received_at,
    product,
    from_store: t.from_store ? { id: t.from_store_id, name: t.from_store.name } : undefined,
    to_store: t.to_store ? { id: t.to_store_id, name: t.to_store.name } : undefined,
    status: t.status,
  };
};

class TransferModel {
  static async create(data) {
    const { product_id, from_store_id, to_store_id, requested_by, notes } = data;

    const created = await prisma.productTransfer.create({
      data: {
        product_id,
        from_store_id,
        to_store_id,
        requested_by,
        notes: notes || null,
        status: 'active',
      },
    });

    return { id: created.id, ...data, status: 'active' };
  }

  static async cancelTransfer(transferId, userId) {
    return prisma.$transaction(async (tx) => {
      const transfer = await tx.productTransfer.findUnique({ where: { id: transferId } });

      if (!transfer) {
        throw new Error('NOT_FOUND');
      }

      if (transfer.status !== 'active') {
        throw new Error('INVALID_STATUS');
      }

      await tx.productTransfer.update({
        where: { id: transferId },
        data: { status: 'cancelled', cancelled_by: userId, cancelled_at: new Date() },
      });

      await Product.update(transfer.product_id, { status: 'available' }, tx);

      return { productId: transfer.product_id };
    });
  }

  static async findById(id) {
    const row = await prisma.productTransfer.findUnique({
      where: { id },
      include: TRANSFER_INCLUDE,
    });
    if (!row) return null;

    return mapTransferRow(row);
  }

  /**
   * Lists transfers. Useful to show "arriving" items at the destination store.
   * Includes the full nested product object (with category_name, image_url, etc.)
   */
  static async findAll(filters = {}) {
    const where = {};

    // Filter: transfers involving a store (sent or received)
    if (filters.store_id) {
      where.OR = [{ from_store_id: filters.store_id }, { to_store_id: filters.store_id }];
    }
    if (filters.to_store_id) where.to_store_id = filters.to_store_id;
    if (filters.from_store_id) where.from_store_id = filters.from_store_id;
    if (filters.status) where.status = filters.status;
    if (filters.product_id) where.product_id = filters.product_id;

    const rows = await prisma.productTransfer.findMany({
      where,
      include: TRANSFER_INCLUDE,
      orderBy: { requested_at: 'desc' },
    });

    return rows.map(mapTransferRow);
  }

  static async updateStatus(id, status, receivedAt = null, receivedBy = null) {
    const data = { status };
    if (receivedAt) data.received_at = receivedAt;
    if (receivedBy) data.received_by = receivedBy;

    const result = await prisma.productTransfer.updateMany({ where: { id }, data });
    return result.count > 0;
  }

  static async update(id, data) {
    const fields = {};

    const allowedFields = ['to_store_id', 'notes'];

    for (const field of allowedFields) {
      if (data[field] !== undefined) fields[field] = data[field];
    }

    if (Object.keys(fields).length === 0) return false;

    const result = await prisma.productTransfer.updateMany({ where: { id }, data: fields });
    return result.count > 0;
  }
}

module.exports = TransferModel;
