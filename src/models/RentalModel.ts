import { Prisma } from '@prisma/client';
import type { RentalDeliveryType, RentalStatus } from '@prisma/client';

import prisma from '../config/prisma';

// Guardrails for values coming from the request body
const MAX_INSTALLMENTS = 36;

type DateInput = Date | string;

// The old MySQL DATETIME columns stored the local wall-clock time the attendant
// picked (a naive 'YYYY-MM-DD HH:mm:ss'). PostgreSQL `timestamp` columns fed by
// Prisma receive UTC instants, so we rebuild the picked wall-clock as a UTC date
// to store the exact same value and avoid timezone shifts.
const toStoredDateTime = (value: DateInput): Date => {
  const d = new Date(value);
  return new Date(
    Date.UTC(
      d.getFullYear(),
      d.getMonth(),
      d.getDate(),
      d.getHours(),
      d.getMinutes(),
      d.getSeconds(),
    ),
  );
};

// Reproduces DATE_FORMAT(fitting_date, '%Y-%m-%dT%H:%i') from the MySQL queries
const formatFittingDate = (value: DateInput | null | undefined): string | null => {
  if (!value) return null;
  const d = new Date(value);
  const pad = (n: number): string => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}T${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
};

interface RentalItemInput {
  product_id: string;
  unit_price: number | string;
  quantity?: number;
}

interface InstallmentsConfig {
  count?: number;
  first_due_date?: DateInput;
}

interface RentalCreateInput {
  store_id: string;
  customer_id: string;
  user_id: string;
  start_date: DateInput;
  fitting_date?: DateInput | null;
  end_date_scheduled: DateInput;
  delivery_address_id?: string | null;
  delivery_type?: string;
  laundry_days_needed?: number;
  items: RentalItemInput[];
  installments_config?: InstallmentsConfig | null;
  notes?: string | null;
  discount?: number;
  status?: string;
  penalty_fee?: number;
}

interface RentalUpdateInput {
  discount?: number;
  notes?: string | null;
  end_date_scheduled?: DateInput;
  items?: RentalItemInput[];
  status?: string;
  penalty_fee?: number;
  start_date?: DateInput;
  fitting_date?: DateInput | null;
}

interface RentalFilters {
  store_id?: string;
  status?: string;
}

interface RentalLockRow {
  id: string;
  status: string;
  start_date?: Date;
  end_date_scheduled?: Date;
  total_amount?: Prisma.Decimal | number | string;
  discount?: Prisma.Decimal | number | string | null;
  penalty_fee?: Prisma.Decimal | number | string | null;
}

interface TotalRow {
  total: Prisma.Decimal | number | string;
}

class RentalModel {
  /**
   * Find a rental with all details (items, customer, installments and payments)
   */
  static async findById(id: string) {
    // 1. Rental + Customer + Store
    const rental = await prisma.rental.findUnique({
      where: { id },
      include: {
        customer: { select: { name: true, cpf: true } },
        store: { select: { name: true } },
      },
    });
    if (!rental) return null;

    // 2. Rental items
    const itemRows = await prisma.rentalItem.findMany({
      where: { rental_id: id },
      include: {
        product: {
          select: {
            name: true,
            code: true,
            color: true,
            size: true,
            brand: true,
            images: { where: { is_main: true }, take: 1 },
          },
        },
      },
    });

    const items = itemRows.map(({ product, ...item }) => ({
      ...item,
      product_name: product.name,
      product_code: product.code,
      color: product.color,
      size: product.size,
      brand: product.brand,
      image_url: product.images[0] ? product.images[0].url_thumb : null,
    }));

    // 3. Installments (financial)
    const installments = await prisma.installment.findMany({
      where: { rental_id: id },
      orderBy: { number: 'asc' },
    });

    const { customer, store, ...rentalFields } = rental;

    return {
      ...rentalFields,
      fitting_date: formatFittingDate(rental.fitting_date),
      customer_name: customer.name,
      customer_cpf: customer.cpf,
      store_name: store.name,
      items,
      installments,
    };
  }

  /**
   * RENTAL CREATION WITH TRANSACTION (All or Nothing)
   */
  static async createTransaction(data: RentalCreateInput) {
    return prisma.$transaction(async (tx) => {
      const {
        store_id,
        customer_id,
        user_id,
        start_date,
        fitting_date,
        end_date_scheduled,
        delivery_address_id,
        delivery_type,
        laundry_days_needed,
        items, // Array of { product_id, price }
        installments_config, // { count: 3, first_due_date: '...' }
        notes,
        discount,
        status,
        penalty_fee,
      } = data;

      // 1. Calculate totals
      let totalAmount = 0;
      items.forEach((item) => (totalAmount += parseFloat(String(item.unit_price)) * (item.quantity || 1)));

      const finalAmount = totalAmount - (discount || 0) + (penalty_fee || 0);
      if (!Number.isFinite(finalAmount) || finalAmount < 0) {
        throw new Error('O desconto não pode ser maior que o valor total dos itens');
      }

      // Lock the product rows (in a stable order to avoid deadlocks) before the
      // availability/overlap checks, so two concurrent rentals of the same
      // product cannot both pass the check-then-act sequence.
      if (status !== 'budget') {
        const productIds = [...new Set(items.map((item) => item.product_id))].sort();
        if (productIds.length > 0) {
          await tx.$queryRaw`SELECT id FROM products WHERE id IN (${Prisma.join(productIds)}) ORDER BY id FOR UPDATE`;
        }
      }

      // 2. Insert rental
      const rental = await tx.rental.create({
        data: {
          store_id,
          customer_id,
          user_id,
          delivery_address_id: delivery_address_id || null,
          delivery_type: (delivery_type || 'pickup_store') as RentalDeliveryType,
          laundry_days_needed: laundry_days_needed || 2,
          start_date: toStoredDateTime(start_date),
          fitting_date: fitting_date ? toStoredDateTime(fitting_date) : null,
          end_date_scheduled: toStoredDateTime(end_date_scheduled),
          status: (status || 'reserved') as RentalStatus,
          total_amount: finalAmount,
          discount: discount || 0,
          notes,
          penalty_fee: penalty_fee || 0,
        },
      });

      // 3. Insert items and update stock
      for (const item of items) {
        // Validate date overlap for non-budget rentals
        if (status !== 'budget') {
          const overlap = await tx.rentalItem.findFirst({
            where: {
              product_id: item.product_id,
              rental: {
                status: { in: ['reserved', 'picked_up', 'late'] },
                OR: [
                  { status: 'late' },
                  {
                    start_date: { lt: toStoredDateTime(end_date_scheduled) },
                    end_date_scheduled: { gt: toStoredDateTime(start_date) },
                  },
                ],
              },
            },
            select: {
              rental: { select: { status: true, start_date: true, end_date_scheduled: true } },
            },
          });

          if (overlap) {
            const productInfo = await tx.product.findUnique({
              where: { id: item.product_id },
              select: { name: true, code: true },
            });
            const existing = overlap.rental;
            const conflictType =
              existing.status === 'late'
                ? 'atrasado (devolução pendente)'
                : `reservado/retirado (${existing.start_date} a ${existing.end_date_scheduled})`;
            throw new Error(
              `Produto "${productInfo?.name || item.product_id}" já está ${conflictType}.`,
            );
          }
        }

        // A. Insert into the join table
        await tx.rentalItem.create({
          data: {
            rental_id: rental.id,
            product_id: item.product_id,
            unit_price: item.unit_price,
            quantity: item.quantity || 1,
          },
        });

        // B. Update product status (unless it is just a budget)
        if (status !== 'budget') {
          const newProductStatus = status === 'picked_up' ? 'rented' : 'reserved';
          await tx.product.updateMany({
            where: { id: item.product_id },
            data: { status: newProductStatus },
          });
        }
      }

      // 4. Generate installments (receivables)
      if (installments_config && status !== 'budget') {
        const count = installments_config.count || 1;
        // Defense in depth: the controller validates this too, but an unbounded
        // count here would create thousands of rows inside the transaction.
        if (!Number.isInteger(count) || count <= 0 || count > MAX_INSTALLMENTS) {
          throw new Error(`Número de parcelas deve ser um inteiro entre 1 e ${MAX_INSTALLMENTS}`);
        }
        const installmentValue = finalAmount / count;
        const firstDate = new Date(installments_config.first_due_date || new Date());

        for (let i = 1; i <= count; i++) {
          // Simple date logic: add one month per installment
          const dueDate = new Date(firstDate);
          dueDate.setMonth(dueDate.getMonth() + (i - 1));

          await tx.installment.create({
            data: {
              rental_id: rental.id,
              number: i,
              total_installments: count,
              value: installmentValue,
              due_date: new Date(
                Date.UTC(dueDate.getFullYear(), dueDate.getMonth(), dueDate.getDate()),
              ),
              status: 'pending',
            },
          });
        }
      }

      return { id: rental.id, total_amount: finalAmount, status: status || 'reserved' };
    });
  }

  // Simple listing
  static async findAll(filters: RentalFilters = {}) {
    const where: Prisma.RentalWhereInput = {};
    if (filters.store_id) where.store_id = filters.store_id;
    if (filters.status) where.status = filters.status as RentalStatus;

    const rows = await prisma.rental.findMany({
      select: {
        id: true,
        status: true,
        start_date: true,
        end_date_scheduled: true,
        total_amount: true,
        penalty_fee: true,
        fitting_date: true,
        created_at: true,
        customer: { select: { name: true } },
        store: { select: { name: true } },
      },
      where,
      orderBy: { created_at: 'desc' },
    });

    return rows.map(({ customer, store, ...row }) => ({
      ...row,
      fitting_date: formatFittingDate(row.fitting_date),
      customer_name: customer.name,
      store_name: store.name,
    }));
  }

  /**
   * CONFIRM PICKUP (the customer took the outfit)
   */
  static async pickUp(id: string): Promise<boolean> {
    return prisma.$transaction(async (tx) => {
      // 1. Update rental status
      const result = await tx.rental.updateMany({
        where: { id, status: { in: ['reserved', 'budget'] } },
        data: { status: 'picked_up' },
      });
      if (result.count === 0) {
        throw new Error('Aluguel não encontrado ou status não permite retirada');
      }

      // 2. Update products: mark as 'rented' (in use by the customer)
      const items = await tx.rentalItem.findMany({
        where: { rental_id: id },
        select: { product_id: true },
      });
      await tx.product.updateMany({
        where: { id: { in: items.map((item) => item.product_id) } },
        data: { status: 'rented' },
      });

      return true;
    });
  }

  /**
   * EDIT RENTAL (change items, dates or discounts before pickup)
   */
  static async updateRental(id: string, data: RentalUpdateInput): Promise<boolean> {
    return prisma.$transaction(async (tx) => {
      const { discount, notes, end_date_scheduled, items, status, penalty_fee, start_date } = data;
      // fitting_date uses `'fitting_date' in data` so that undefined = keep current
      // value and null = clear the column.

      // 1. Validate whether the rental can be edited. Finished/cancelled: never.
      // Picked up/late: only financial fields (penalty, discount, notes) —
      // items, dates and status stay locked so stock is not affected.
      const rentalRows = await tx.$queryRaw<RentalLockRow[]>`
        SELECT id, status, start_date, end_date_scheduled, total_amount, discount, penalty_fee
          FROM rentals WHERE id = ${id} FOR UPDATE
      `;
      if (rentalRows.length === 0) throw new Error('Aluguel não encontrado');
      const rental = rentalRows[0] as RentalLockRow;
      if (['returned', 'cancelled'].includes(rental.status)) {
        throw new Error('Não é possível editar um aluguel finalizado ou cancelado');
      }
      const isOngoing = ['picked_up', 'late'].includes(rental.status);
      if (
        isOngoing &&
        ((items && items.length > 0) ||
          start_date ||
          end_date_scheduled ||
          (status && status !== rental.status))
      ) {
        throw new Error(
          'Em um aluguel retirado ou atrasado só é possível alterar multa, desconto e observações',
        );
      }

      const newStatus = status || rental.status;
      const checkStartDate = start_date
        ? toStoredDateTime(start_date)
        : (rental.start_date as Date);
      const checkEndDate = end_date_scheduled
        ? toStoredDateTime(end_date_scheduled)
        : (rental.end_date_scheduled as Date);

      // 2. If new items were sent, replace the old ones
      if (items && items.length > 0) {
        // Lock the involved product rows (stable order avoids deadlocks) before
        // the overlap checks so concurrent rentals of the same product serialize.
        if (newStatus !== 'budget') {
          const productIds = [...new Set(items.map((item) => item.product_id))].sort();
          if (productIds.length > 0) {
            await tx.$queryRaw`SELECT id FROM products WHERE id IN (${Prisma.join(productIds)}) ORDER BY id FOR UPDATE`;
          }
        }

        // 2a. Release old products (back to 'available')
        const oldItems = await tx.rentalItem.findMany({
          where: { rental_id: id },
          select: { product_id: true },
        });
        for (const oldItem of oldItems) {
          await tx.product.updateMany({
            where: { id: oldItem.product_id, status: { in: ['reserved', 'rented'] } },
            data: { status: 'available' },
          });
        }

        // 2b. Remove old items
        await tx.rentalItem.deleteMany({ where: { rental_id: id } });

        // 2c. Validate and insert the new items updating status
        for (const item of items) {
          // Validate date overlap (except budget)
          if (newStatus !== 'budget') {
            const overlap = await tx.rentalItem.findFirst({
              where: {
                product_id: item.product_id,
                rental: {
                  id: { not: id },
                  status: { in: ['reserved', 'picked_up', 'late'] },
                  OR: [
                    { status: 'late' },
                    {
                      start_date: { lt: checkEndDate },
                      end_date_scheduled: { gt: checkStartDate },
                    },
                  ],
                },
              },
              select: {
                rental: { select: { status: true, start_date: true, end_date_scheduled: true } },
              },
            });

            if (overlap) {
              const productInfo = await tx.product.findUnique({
                where: { id: item.product_id },
                select: { name: true, code: true },
              });
              const existing = overlap.rental;
              const conflictType =
                existing.status === 'late'
                  ? 'atrasado (devolução pendente)'
                  : `reservado/retirado (${existing.start_date} a ${existing.end_date_scheduled})`;
              throw new Error(
                `Produto "${productInfo?.name || item.product_id}" já está ${conflictType}.`,
              );
            }
          }

          await tx.rentalItem.create({
            data: {
              rental_id: id,
              product_id: item.product_id,
              unit_price: item.unit_price,
              quantity: item.quantity || 1,
            },
          });

          // 2d. Update product status according to the rental status
          if (newStatus !== 'budget') {
            const productStatus = newStatus === 'picked_up' ? 'rented' : 'reserved';
            await tx.product.updateMany({
              where: { id: item.product_id, status: 'available' },
              data: { status: productStatus },
            });
          }
        }
      }

      // 3. If the status changed from/to budget but items were not sent, update existing products
      if (rental.status !== newStatus && (rental.status === 'budget' || newStatus === 'budget')) {
        const currentItems = await tx.rentalItem.findMany({
          where: { rental_id: id },
          select: { product_id: true },
        });
        if (currentItems.length > 0) {
          if (newStatus === 'budget') {
            // Back to budget - release products
            for (const item of currentItems) {
              await tx.product.updateMany({
                where: { id: item.product_id, status: { in: ['reserved', 'rented'] } },
                data: { status: 'available' },
              });
            }
          } else {
            // Leaving budget - reserve products
            const productStatus = newStatus === 'picked_up' ? 'rented' : 'reserved';
            for (const item of currentItems) {
              await tx.product.updateMany({
                where: { id: item.product_id, status: 'available' },
                data: { status: productStatus },
              });
            }
          }
        }
      }

      // 4. Recalculate total based on CURRENT items in the database (safety against tampering)
      const sumResult = await tx.$queryRaw<TotalRow[]>`
        SELECT COALESCE(SUM(unit_price * quantity), 0) AS total FROM rental_items WHERE rental_id = ${id}
      `;
      const totalAmount = Number((sumResult[0] as TotalRow).total);
      const finalAmount = totalAmount - (discount || 0) + (penalty_fee || 0);
      if (!Number.isFinite(finalAmount) || finalAmount < 0) {
        throw new Error('O desconto não pode ser maior que o valor total dos itens');
      }

      // 4. Update rental
      const rentalUpdate: Prisma.RentalUpdateInput = {
        discount: discount || 0,
        notes: notes || null,
        total_amount: finalAmount,
        penalty_fee: penalty_fee || 0,
        status: (status || rental.status) as RentalStatus,
      };
      if (end_date_scheduled) {
        rentalUpdate.end_date_scheduled = toStoredDateTime(end_date_scheduled);
      }
      if ('fitting_date' in data) {
        rentalUpdate.fitting_date = data.fitting_date ? toStoredDateTime(data.fitting_date) : null;
      }
      await tx.rental.update({ where: { id }, data: rentalUpdate });

      // 5. Recalculate pending regular installments if the total changed.
      // Penalty installments (type='penalty') are left out of the split: the
      // distributed value is the total without the penalty, and the penalty
      // installment is synced directly with penalty_fee (no duplicates).
      const pendingInst = await tx.installment.findMany({
        where: { rental_id: id, status: 'pending', type: 'installment' },
        select: { id: true, value: true },
        orderBy: { number: 'asc' },
      });
      if (pendingInst.length > 0) {
        const regularTotal = finalAmount - (penalty_fee || 0);
        const newInstallmentValue = regularTotal / pendingInst.length;
        for (const inst of pendingInst) {
          await tx.installment.update({
            where: { id: inst.id },
            data: { value: newInstallmentValue },
          });
        }
      }

      const existingPenalty = await tx.installment.findMany({
        where: { rental_id: id, type: 'penalty', status: { not: 'cancelled' } },
        select: { id: true },
      });
      const existingPenaltyId = existingPenalty[0]?.id;
      if ((penalty_fee || 0) > 0) {
        if (existingPenaltyId) {
          await tx.installment.update({
            where: { id: existingPenaltyId },
            data: { value: penalty_fee as number },
          });
        } else {
          await tx.installment.create({
            data: {
              rental_id: id,
              number: 999,
              total_installments: 999,
              value: penalty_fee as number,
              due_date: new Date(),
              status: 'pending',
              type: 'penalty',
            },
          });
        }
      } else if (existingPenaltyId) {
        await tx.installment.update({
          where: { id: existingPenaltyId },
          data: { status: 'cancelled' },
        });
      }

      return true;
    });
  }

  /**
   * EXTEND RENTAL (customer kept the items for more days)
   */
  static async extendRental(id: string, newEndDate: DateInput, extraAmount = 0): Promise<boolean> {
    return prisma.$transaction(async (tx) => {
      // Defense in depth: a negative or non-numeric extra amount would silently
      // reduce the rental total and the pending installments.
      if (!Number.isFinite(Number(extraAmount)) || Number(extraAmount) < 0) {
        throw new Error('O valor adicional da prorrogação não pode ser negativo');
      }
      // 1. Lock the rental and validate state (cannot extend returned/cancelled/budget/reserved)
      const rentalRows = await tx.$queryRaw<RentalLockRow[]>`
        SELECT id, status, start_date, end_date_scheduled, total_amount
          FROM rentals WHERE id = ${id} FOR UPDATE
      `;
      if (rentalRows.length === 0) throw new Error('Aluguel não encontrado');
      const rental = rentalRows[0] as RentalLockRow;

      const invalidStatuses = ['returned', 'cancelled', 'budget', 'reserved'];
      if (invalidStatuses.includes(rental.status)) {
        throw new Error(`Não é possível prorrogar aluguel com status "${rental.status}"`);
      }

      // 2. Validate the new date is after the current one
      const currentEnd = new Date(rental.end_date_scheduled as Date);
      const newEnd = new Date(newEndDate);
      if (newEnd <= currentEnd) {
        throw new Error('Nova data de devolução deve ser posterior à data atual');
      }

      // 3. Update rental (date + total amount)
      await tx.rental.update({
        where: { id },
        data: {
          end_date_scheduled: toStoredDateTime(newEndDate),
          total_amount: { increment: extraAmount },
        },
      });

      // 4. Recalculate pending installments (split the extra amount across them)
      const pendingInst = await tx.installment.findMany({
        where: { rental_id: id, status: 'pending', type: 'installment' },
        select: { id: true, value: true },
        orderBy: { number: 'asc' },
      });
      if (pendingInst.length > 0 && extraAmount > 0) {
        const extraPerInstallment = extraAmount / pendingInst.length;
        for (const inst of pendingInst) {
          const newValue = Number(inst.value) + extraPerInstallment;
          await tx.installment.update({ where: { id: inst.id }, data: { value: newValue } });
        }
      }

      return true;
    });
  }

  /**
   * RETURN (uses end_date_real and accepts a penalty fee)
   */
  static async returnRental(
    id: string,
    penaltyFee = 0,
    makeAvailable = false,
  ): Promise<{ penaltyFee: number }> {
    return prisma.$transaction(async (tx) => {
      // Defense in depth: a negative penalty would reduce the rental total.
      if (!Number.isFinite(Number(penaltyFee)) || Number(penaltyFee) < 0) {
        throw new Error('A multa não pode ser um valor negativo');
      }

      // 1. Lock the rental and validate state (protects against double-return)
      const rentalRows = await tx.$queryRaw<RentalLockRow[]>`
        SELECT id, status, start_date, end_date_scheduled, total_amount, discount, penalty_fee
          FROM rentals WHERE id = ${id} AND status NOT IN ('returned', 'cancelled') FOR UPDATE
      `;
      if (rentalRows.length === 0) {
        throw new Error('Aluguel não encontrado ou já finalizado/cancelado');
      }
      const rental = rentalRows[0] as RentalLockRow;

      // 2. Calculate automatic late penalty (when no value comes from the frontend)
      let finalPenaltyFee = penaltyFee;
      if (penaltyFee === 0) {
        const scheduledEnd = new Date(rental.end_date_scheduled as Date);
        const now = new Date();
        if (now > scheduledEnd) {
          const daysLate = Math.ceil(
            (now.getTime() - scheduledEnd.getTime()) / (1000 * 60 * 60 * 24),
          );
          const rentalDays = Math.max(
            1,
            Math.ceil(
              (scheduledEnd.getTime() - new Date(rental.start_date as Date).getTime()) /
                (1000 * 60 * 60 * 24),
            ),
          );
          const dailyRate = Number(rental.total_amount) / rentalDays;
          // Business rule: 10% of the daily rate per late day
          finalPenaltyFee = daysLate * dailyRate * 0.1;
        }
      }

      // 3. Update product status according to the option
      const items = await tx.rentalItem.findMany({
        where: { rental_id: id },
        select: { product_id: true },
      });
      const targetStatus = makeAvailable ? 'available' : 'maintenance';
      for (const item of items) {
        await tx.product.updateMany({
          where: { id: item.product_id },
          data: { status: targetStatus },
        });
      }

      // 4. Finish the rental with the real date and calculated penalty.
      // total_amount follows the system convention: items - discount + penalty,
      // so the penalty becomes part of the outstanding balance.
      const sumResult = await tx.$queryRaw<TotalRow[]>`
        SELECT COALESCE(SUM(unit_price * quantity), 0) AS total FROM rental_items WHERE rental_id = ${id}
      `;
      const finalTotal =
        Number((sumResult[0] as TotalRow).total) - Number(rental.discount || 0) + finalPenaltyFee;
      await tx.rental.update({
        where: { id },
        data: {
          status: 'returned',
          end_date_real: new Date(),
          penalty_fee: finalPenaltyFee,
          total_amount: finalTotal,
        },
      });

      // 5. If there is a penalty, create (or update) the extra "penalty" installment.
      // The check makes the return idempotent: a second return cannot create
      // duplicated penalty installments.
      const existingPenalty = await tx.installment.findMany({
        where: { rental_id: id, type: 'penalty', status: { not: 'cancelled' } },
        select: { id: true },
      });
      const existingPenaltyId = existingPenalty[0]?.id;
      if (finalPenaltyFee > 0) {
        if (existingPenaltyId) {
          await tx.installment.update({
            where: { id: existingPenaltyId },
            data: { value: finalPenaltyFee },
          });
        } else {
          await tx.installment.create({
            data: {
              rental_id: id,
              number: 999,
              total_installments: 999,
              value: finalPenaltyFee as number,
              due_date: new Date(),
              status: 'pending',
              type: 'penalty',
            },
          });
        }
      } else if (existingPenaltyId) {
        // Penalty removed on a re-return: cancel the leftover penalty installment
        await tx.installment.update({
          where: { id: existingPenaltyId },
          data: { status: 'cancelled' },
        });
      }

      return { penaltyFee: finalPenaltyFee };
    });
  }

  /**
   * Cancel a reservation and release the products immediately
   */
  static async cancelRental(id: string): Promise<boolean> {
    return prisma.$transaction(async (tx) => {
      // 1. Fetch items
      const items = await tx.rentalItem.findMany({
        where: { rental_id: id },
        select: { product_id: true },
      });

      // 2. Release products (back to available)
      for (const item of items) {
        await tx.product.updateMany({
          where: { id: item.product_id },
          data: { status: 'available' },
        });
      }

      // 3. Update rental status
      await tx.rental.updateMany({ where: { id }, data: { status: 'cancelled' } });

      return true;
    });
  }

  /**
   * HARD DELETE - Physical removal (admin/owner only, status must be cancelled)
   */
  static async deleteRental(id: string): Promise<boolean> {
    return prisma.$transaction(async (tx) => {
      // 1. Check existence and status
      const rentalRows = await tx.$queryRaw<RentalLockRow[]>`
        SELECT id, status FROM rentals WHERE id = ${id} FOR UPDATE
      `;
      if (rentalRows.length === 0) {
        throw new Error('Aluguel não encontrado');
      }
      const rental = rentalRows[0] as RentalLockRow;
      if (rental.status !== 'cancelled') {
        throw new Error('Apenas itens cancelados podem ser excluídos permanentemente');
      }

      // 2. Delete rental items
      await tx.rentalItem.deleteMany({ where: { rental_id: id } });

      // 3. Delete installments
      await tx.installment.deleteMany({ where: { rental_id: id } });

      // 4. Delete the rental
      await tx.rental.deleteMany({ where: { id } });

      return true;
    });
  }
}

export = RentalModel;
