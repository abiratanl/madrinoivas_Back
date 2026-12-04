import type { Installment, InstallmentStatus, PaymentMethod, PaymentType, Prisma } from '@prisma/client';

import prisma from '../config/prisma';

type TxClient = Prisma.TransactionClient;

type MoneyLike = number | string | Prisma.Decimal;

interface PaymentInput {
  rental_id: string;
  installment_id?: string | null;
  user_id: string;
  amount: MoneyLike;
  payment_method: string;
  type?: string;
  notes?: string | null;
}

interface PaymentUpdateInput {
  amount?: MoneyLike;
  type?: string;
  payment_method?: string;
  installment_id?: string | null;
  notes?: string | null;
}

interface PaymentRow {
  id: string;
  rental_id: string;
  amount: MoneyLike;
  installment_id?: string | null;
  [key: string]: unknown;
}

interface RentalBalanceRow {
  id: string;
  total_amount: MoneyLike;
}

/**
 * Locks the rental row and recomputes the remaining balance inside the
 * transaction. Prevents the TOCTOU race where two concurrent payments both
 * pass the controller-side pre-check and overpay the rental.
 * Throws Error('RENTAL_NOT_FOUND') or Error('BALANCE_EXCEEDED:<remaining>').
 */
async function assertBalanceCovers(
  tx: TxClient,
  rentalId: string,
  amount: number,
  excludePaymentId?: string,
): Promise<void> {
  const rentalRows = await tx.$queryRaw<RentalBalanceRow[]>`
    SELECT id, total_amount FROM rentals WHERE id = ${rentalId} FOR UPDATE
  `;
  const rental = rentalRows[0];
  if (!rental) throw new Error('RENTAL_NOT_FOUND');

  const paidResult = await tx.payment.aggregate({
    _sum: { amount: true },
    where: {
      rental_id: rentalId,
      status: { not: 'cancelled' },
      ...(excludePaymentId ? { id: { not: excludePaymentId } } : {}),
    },
  });

  const remaining = Number(rental.total_amount) - Number(paidResult._sum.amount || 0);
  if (amount > remaining + 0.01) {
    throw new Error(`BALANCE_EXCEEDED:${remaining.toFixed(2)}`);
  }
}

class PaymentModel {
  /**
   * Registers a payment and updates the linked installment (if any)
   */
  static async create(data: PaymentInput) {
    return prisma.$transaction(async (tx) => {
      const { rental_id, installment_id, user_id, amount, payment_method, type, notes } = data;

      // 1. Enforce the remaining-balance rule with the rental row locked
      await assertBalanceCovers(tx, rental_id, Number(amount));

      // 2. Insert the Payment (receipt)
      const payment = await tx.payment.create({
        data: {
          rental_id,
          installment_id: installment_id || null,
          user_id,
          amount,
          type: (type || 'spontaneous') as PaymentType,
          payment_method: payment_method as PaymentMethod,
          notes: notes || null,
        },
      });

      // 2. Update the linked Installment (if any)
      if (installment_id) {
        // Fetch current installment info with a row lock to avoid race conditions
        const rows = await tx.$queryRaw<Installment[]>`
          SELECT * FROM installments WHERE id = ${installment_id} FOR UPDATE
        `;
        const installment = rows[0];

        if (installment) {
          const newPaidAmount = Number(installment.amount_paid) + Number(amount);
          const totalValue = Number(installment.value);

          // Status: 'paid' when fully covered (small float margin), otherwise 'partially_paid'
          const isFullyPaid = newPaidAmount >= totalValue - 0.01;
          const newStatus = isFullyPaid ? 'paid' : 'partially_paid';

          // paid_at is only stamped when the installment becomes fully paid
          await tx.installment.update({
            where: { id: installment_id },
            data: {
              amount_paid: newPaidAmount,
              status: newStatus,
              paid_at: isFullyPaid ? new Date() : null,
            },
          });
        }
      }

      return { id: payment.id, ...data };
    });
  }

  /**
   * Sum of confirmed payments already registered for a rental
   */
  static async getTotalPaidByRentalId(rentalId: string): Promise<number> {
    const result = await prisma.payment.aggregate({
      _sum: { amount: true },
      where: { rental_id: rentalId, status: { not: 'cancelled' } },
    });
    return Number(result._sum.amount || 0);
  }

  /**
   * Find a single installment by id (used to validate payment linkage)
   */
  static async findInstallmentById(id: string): Promise<Installment | null> {
    return prisma.installment.findUnique({ where: { id } });
  }

  /**
   * Lists payments of a specific rental
   */
  static async findByRentalId(rentalId: string) {
    const rows = await prisma.payment.findMany({
      where: { rental_id: rentalId },
      include: {
        user: { select: { name: true } },
        cancelled_user: { select: { name: true } },
      },
      orderBy: { paid_at: 'desc' },
    });

    return rows.map(({ user, cancelled_user, ...row }) => ({
      ...row,
      user_name: user.name,
      cancelled_by_name: cancelled_user ? cancelled_user.name : null,
    }));
  }

  /**
   * Find a single payment by id (with the name of the user who registered it)
   */
  static async findById(id: string) {
    const row = await prisma.payment.findUnique({
      where: { id },
      include: { user: { select: { name: true } } },
    });
    if (!row) return null;

    const { user, ...payment } = row;
    return { ...payment, user_name: user.name };
  }

  /**
   * Recomputes an installment status after its amount_paid changes.
   * paid_at is stamped only on the transition to 'paid'.
   */
  static async _syncInstallmentStatus(
    tx: TxClient,
    installment: Installment,
    newAmountPaid: number,
  ): Promise<void> {
    const totalValue = Number(installment.value);

    let newStatus: InstallmentStatus;
    let paidAt: Date | null = null;
    if (newAmountPaid <= 0) {
      newStatus = 'pending' as InstallmentStatus;
    } else if (newAmountPaid >= totalValue - 0.01) {
      newStatus = 'paid' as InstallmentStatus;
      // Keep the original paid_at when already paid; stamp only on transition
      paidAt = installment.status === 'paid' ? installment.paid_at : new Date();
    } else {
      newStatus = 'partially_paid' as InstallmentStatus;
    }

    await tx.installment.update({
      where: { id: installment.id },
      data: { amount_paid: Math.max(newAmountPaid, 0), status: newStatus, paid_at: paidAt },
    });
  }

  /**
   * Updates a payment, reverting its effect on the previously linked
   * installment and applying the new amount/link.
   */
  static async update(id: string, data: PaymentUpdateInput, oldPayment: PaymentRow) {
    return prisma.$transaction(async (tx) => {
      const newAmount = data.amount !== undefined ? data.amount : Number(oldPayment.amount);
      const newInstallmentId =
        data.installment_id !== undefined ? data.installment_id : oldPayment.installment_id;

      // 0. Enforce the remaining-balance rule with the rental row locked,
      // excluding the payment being edited from the total already paid
      await assertBalanceCovers(tx, oldPayment.rental_id, Number(newAmount), id);

      // 1. Revert the effect on the old installment (row lock)
      if (oldPayment.installment_id) {
        const rows = await tx.$queryRaw<Installment[]>`
          SELECT * FROM installments WHERE id = ${oldPayment.installment_id} FOR UPDATE
        `;
        if (rows[0]) {
          const reverted = Number(rows[0].amount_paid) - Number(oldPayment.amount);
          await this._syncInstallmentStatus(tx, rows[0], reverted);
        }
      }

      // 2. Apply the effect on the new installment (row lock)
      if (newInstallmentId) {
        const rows = await tx.$queryRaw<Installment[]>`
          SELECT * FROM installments WHERE id = ${newInstallmentId} FOR UPDATE
        `;
        if (rows[0]) {
          const applied = Number(rows[0].amount_paid) + Number(newAmount);
          await this._syncInstallmentStatus(tx, rows[0], applied);
        }
      }

      // 3. Update only the provided payment fields
      const fields: Prisma.PaymentUncheckedUpdateManyInput = {};
      if (data.amount !== undefined) fields.amount = data.amount;
      if (data.type !== undefined) fields.type = data.type as PaymentType;
      if (data.payment_method !== undefined) fields.payment_method = data.payment_method as PaymentMethod;
      if (data.installment_id !== undefined) fields.installment_id = data.installment_id;
      if (data.notes !== undefined) fields.notes = data.notes;

      if (Object.keys(fields).length > 0) {
        await tx.payment.updateMany({ where: { id }, data: fields });
      }

      return { ...oldPayment, ...data };
    });
  }

  /**
   * Soft-cancels a payment and reverts its effect on the linked installment.
   * Throws an Error('PAYMENT_ALREADY_CANCELLED') when already cancelled.
   */
  static async cancel(
    id: string,
    cancelledBy: string,
    reason: string | null,
  ): Promise<boolean | null> {
    return prisma.$transaction(async (tx) => {
      // 1. Lock the payment row to avoid concurrent cancels
      const rows = await tx.$queryRaw<PaymentRow[]>`
        SELECT * FROM payments WHERE id = ${id} FOR UPDATE
      `;
      const payment = rows[0];
      if (!payment) {
        return null;
      }
      if (payment.status === 'cancelled') {
        throw new Error('PAYMENT_ALREADY_CANCELLED');
      }

      // 2. Revert the effect on the linked installment (row lock)
      if (payment.installment_id) {
        const instRows = await tx.$queryRaw<Installment[]>`
          SELECT * FROM installments WHERE id = ${payment.installment_id} FOR UPDATE
        `;
        if (instRows[0]) {
          const reverted = Number(instRows[0].amount_paid) - Number(payment.amount);
          await this._syncInstallmentStatus(tx, instRows[0], reverted);
        }
      }

      // 3. Mark the payment as cancelled
      await tx.payment.updateMany({
        where: { id },
        data: {
          status: 'cancelled',
          cancelled_at: new Date(),
          cancelled_by: cancelledBy,
          cancellation_reason: reason,
        },
      });

      return true;
    });
  }
}

export = PaymentModel;
