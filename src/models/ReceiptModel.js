const prisma = require('../config/prisma');

class ReceiptModel {
  /**
   * Registers an issued receipt for a payment.
   */
  static async create({ paymentId, customerId, amount, paymentMethod, issuedAt, createdBy }) {
    const created = await prisma.receipt.create({
      data: {
        payment_id: paymentId,
        customer_id: customerId,
        amount,
        payment_method: paymentMethod,
        issued_at: issuedAt,
        created_by: createdBy || null,
      },
    });
    return { id: created.id, paymentId, customerId, amount, paymentMethod, issuedAt, createdBy };
  }

  /**
   * Updates the WhatsApp delivery status of a receipt
   * ('pending' | 'sent' | 'failed').
   */
  static async updateDeliveryStatus(id, status) {
    await prisma.receipt.updateMany({
      where: { id },
      data: { whatsapp_delivery_status: status },
    });
  }

  /**
   * Lists all receipts issued for a payment.
   */
  static async findByPaymentId(paymentId) {
    return prisma.receipt.findMany({
      where: { payment_id: paymentId },
      orderBy: { issued_at: 'desc' },
    });
  }
}

module.exports = ReceiptModel;
