const prisma = require('../config/prisma');

class PaymentModel {
  /**
   * Registers a payment and updates the linked installment (if any)
   */
  static async create(data) {
    return prisma.$transaction(async (tx) => {
      const { rental_id, installment_id, user_id, amount, payment_method, type, notes } = data;

      // 1. Insert the Payment (receipt)
      const payment = await tx.payment.create({
        data: {
          rental_id,
          installment_id: installment_id || null,
          user_id,
          amount,
          type: type || 'spontaneous',
          payment_method,
          notes: notes || null,
        },
      });

      // 2. Update the linked Installment (if any)
      if (installment_id) {
        // Fetch current installment info with a row lock to avoid race conditions
        const rows = await tx.$queryRaw`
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
  static async getTotalPaidByRentalId(rentalId) {
    const result = await prisma.payment.aggregate({
      _sum: { amount: true },
      where: { rental_id: rentalId, status: { not: 'cancelled' } },
    });
    return Number(result._sum.amount || 0);
  }

  /**
   * Find a single installment by id (used to validate payment linkage)
   */
  static async findInstallmentById(id) {
    return prisma.installment.findUnique({ where: { id } });
  }

  /**
   * Lists payments of a specific rental
   */
  static async findByRentalId(rentalId) {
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
  static async findById(id) {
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
  static async _syncInstallmentStatus(tx, installment, newAmountPaid) {
    const totalValue = Number(installment.value);

    let newStatus;
    let paidAt = null;
    if (newAmountPaid <= 0) {
      newStatus = 'pending';
    } else if (newAmountPaid >= totalValue - 0.01) {
      newStatus = 'paid';
      // Keep the original paid_at when already paid; stamp only on transition
      paidAt = installment.status === 'paid' ? installment.paid_at : new Date();
    } else {
      newStatus = 'partially_paid';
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
  static async update(id, data, oldPayment) {
    return prisma.$transaction(async (tx) => {
      const newAmount = data.amount !== undefined ? data.amount : Number(oldPayment.amount);
      const newInstallmentId =
        data.installment_id !== undefined ? data.installment_id : oldPayment.installment_id;

      // 1. Revert the effect on the old installment (row lock)
      if (oldPayment.installment_id) {
        const rows = await tx.$queryRaw`
          SELECT * FROM installments WHERE id = ${oldPayment.installment_id} FOR UPDATE
        `;
        if (rows[0]) {
          const reverted = Number(rows[0].amount_paid) - Number(oldPayment.amount);
          await this._syncInstallmentStatus(tx, rows[0], reverted);
        }
      }

      // 2. Apply the effect on the new installment (row lock)
      if (newInstallmentId) {
        const rows = await tx.$queryRaw`
          SELECT * FROM installments WHERE id = ${newInstallmentId} FOR UPDATE
        `;
        if (rows[0]) {
          const applied = Number(rows[0].amount_paid) + newAmount;
          await this._syncInstallmentStatus(tx, rows[0], applied);
        }
      }

      // 3. Update only the provided payment fields
      const fields = {};
      if (data.amount !== undefined) fields.amount = data.amount;
      if (data.type !== undefined) fields.type = data.type;
      if (data.payment_method !== undefined) fields.payment_method = data.payment_method;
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
  static async cancel(id, cancelledBy, reason) {
    return prisma.$transaction(async (tx) => {
      // 1. Lock the payment row to avoid concurrent cancels
      const rows = await tx.$queryRaw`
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
        const instRows = await tx.$queryRaw`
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

module.exports = PaymentModel;
