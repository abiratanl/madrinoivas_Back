import type { Prisma, ProductStatus, TransferStatus } from '@prisma/client';

import prisma from '../config/prisma';
import Product from './ProductModel';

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
} satisfies Prisma.ProductTransferInclude;

type TransferRow = Prisma.ProductTransferGetPayload<{ include: typeof TRANSFER_INCLUDE }>;

// Rebuilds the shape previously produced by the flat JOIN row
const mapTransferRow = (t: TransferRow) => {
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
    images: [] as unknown[],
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

interface TransferInput {
  product_id: string;
  from_store_id: string;
  to_store_id: string;
  requested_by: string;
  notes?: string | null;
}

interface TransferLockRow {
  id: string;
  product_id: string;
  to_store_id: string;
  status: string;
}

interface TransferFilters {
  store_id?: string;
  to_store_id?: string;
  from_store_id?: string;
  status?: string;
  product_id?: string;
}

interface TransferUpdateInput {
  to_store_id?: string;
  notes?: string | null;
}

class TransferModel {
  static async create(data: TransferInput) {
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

  /**
   * Atomically marks the product as 'transferring' and creates the transfer
   * record. The conditional status update is the concurrency guard: if the
   * product status changed since the controller read it, count === 0 and the
   * whole transaction rolls back — a product can never have two active
   * transfers or get stuck in 'transferring' without a transfer record.
   * Throws Error('PRODUCT_NOT_AVAILABLE').
   */
  static async requestTransfer(data: TransferInput, allowedStatuses: ProductStatus[]) {
    return prisma.$transaction(async (tx) => {
      const updated = await tx.product.updateMany({
        where: { id: data.product_id, status: { in: allowedStatuses } },
        data: { status: 'transferring' },
      });
      if (updated.count === 0) {
        throw new Error('PRODUCT_NOT_AVAILABLE');
      }

      const created = await tx.productTransfer.create({
        data: {
          product_id: data.product_id,
          from_store_id: data.from_store_id,
          to_store_id: data.to_store_id,
          requested_by: data.requested_by,
          notes: data.notes || null,
          status: 'active',
        },
      });

      return { id: created.id, ...data, status: 'active' };
    });
  }

  /**
   * Atomically completes a transfer: locks the transfer row, moves the product
   * to the destination store and marks the transfer as completed. A concurrent
   * receive/cancel of the same transfer fails on the status re-check.
   * Throws Error('NOT_FOUND') or Error('INVALID_STATUS').
   */
  static async completeTransfer(transferId: string, userId: string): Promise<void> {
    return prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<TransferLockRow[]>`
        SELECT id, product_id, to_store_id, status FROM product_transfers WHERE id = ${transferId} FOR UPDATE
      `;
      const transfer = rows[0];
      if (!transfer) {
        throw new Error('NOT_FOUND');
      }
      if (transfer.status !== 'active') {
        throw new Error('INVALID_STATUS');
      }

      await tx.product.updateMany({
        where: { id: transfer.product_id },
        data: { store_id: transfer.to_store_id, status: 'available' },
      });

      await tx.productTransfer.updateMany({
        where: { id: transferId },
        data: { status: 'completed', received_at: new Date(), received_by: userId },
      });
    });
  }

  static async cancelTransfer(transferId: string, userId: string) {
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

  static async findById(id: string) {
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
  static async findAll(filters: TransferFilters = {}) {
    const where: Prisma.ProductTransferWhereInput = {};

    // Filter: transfers involving a store (sent or received)
    if (filters.store_id) {
      where.OR = [{ from_store_id: filters.store_id }, { to_store_id: filters.store_id }];
    }
    if (filters.to_store_id) where.to_store_id = filters.to_store_id;
    if (filters.from_store_id) where.from_store_id = filters.from_store_id;
    if (filters.status) where.status = filters.status as TransferStatus;
    if (filters.product_id) where.product_id = filters.product_id;

    const rows = await prisma.productTransfer.findMany({
      where,
      include: TRANSFER_INCLUDE,
      orderBy: { requested_at: 'desc' },
    });

    return rows.map(mapTransferRow);
  }

  static async updateStatus(
    id: string,
    status: string,
    receivedAt: Date | null = null,
    receivedBy: string | null = null,
  ): Promise<boolean> {
    const data: Prisma.ProductTransferUncheckedUpdateManyInput = { status: status as TransferStatus };
    if (receivedAt) data.received_at = receivedAt;
    if (receivedBy) data.received_by = receivedBy;

    const result = await prisma.productTransfer.updateMany({ where: { id }, data });
    return result.count > 0;
  }

  static async update(id: string, data: TransferUpdateInput): Promise<boolean> {
    const fields: Prisma.ProductTransferUncheckedUpdateManyInput = {};

    const allowedFields = ['to_store_id', 'notes'] as const;

    for (const field of allowedFields) {
      const value = data[field];
      if (value !== undefined) fields[field] = value as never;
    }

    if (Object.keys(fields).length === 0) return false;

    const result = await prisma.productTransfer.updateMany({ where: { id }, data: fields });
    return result.count > 0;
  }
}

export = TransferModel;
