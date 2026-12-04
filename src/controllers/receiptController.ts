import type { Request, Response } from 'express';

import { canAccessStore } from '../middlewares/storeScopeMiddleware';
import PaymentModel from '../models/PaymentModel';
import ReceiptModel from '../models/ReceiptModel';
import RentalModel from '../models/RentalModel';
import * as receiptService from '../services/receiptService';

/**
 * POST /api/payments/:id/receipt
 * Issues a signed receipt PDF for a confirmed payment. By default it is
 * delivered via WhatsApp; with { sendWhatsApp: false } the WhatsApp step is
 * skipped and the signed PDF is returned for printing.
 */
export const issueReceipt = async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const sendWhatsApp = req.body?.sendWhatsApp !== false;

    const payment = await PaymentModel.findById(id as string);
    if (!payment) {
      return res.status(404).json({ message: 'Pagamento não encontrado.' });
    }

    if (payment.status !== 'confirmed') {
      return res
        .status(422)
        .json({ message: 'Não é possível emitir recibo de um pagamento cancelado.' });
    }

    const rental = await RentalModel.findById(payment.rental_id);
    if (!rental) {
      return res.status(404).json({ message: 'Aluguel não encontrado.' });
    }
    if (!canAccessStore(req.user, rental.store_id)) {
      return res.status(403).json({ message: 'Acesso negado a recibos de outra loja.' });
    }

    const { receiptId, deliveryStatus, pdfBuffer } = await receiptService.issueReceipt(
      id as string,
      req.user!.id,
      { sendWhatsApp },
    );

    if (!sendWhatsApp) {
      res.set({
        'Content-Type': 'application/pdf',
        'Content-Disposition': `inline; filename="recibo_${receiptId}.pdf"`,
        'X-Receipt-Id': receiptId,
      });
      return res.status(201).send(pdfBuffer);
    }

    res.status(201).json({
      status: 'success',
      message: 'Recibo emitido com sucesso.',
      data: { receiptId, whatsappDeliveryStatus: deliveryStatus },
    });
  } catch (error) {
    console.error('Error issuing receipt:', error);
    res.status(500).json({ status: 'error', message: 'Erro ao emitir recibo.' });
  }
};

/**
 * GET /api/payments/:id/receipts
 * Lists all receipts issued for a payment.
 */
export const getReceiptsByPayment = async (req: Request, res: Response) => {
  try {
    const { id } = req.params;

    const payment = await PaymentModel.findById(id as string);
    if (!payment) {
      return res.status(404).json({ message: 'Pagamento não encontrado.' });
    }

    const rental = await RentalModel.findById(payment.rental_id);
    if (!rental) {
      return res.status(404).json({ message: 'Aluguel não encontrado.' });
    }
    if (!canAccessStore(req.user, rental.store_id)) {
      return res.status(403).json({ message: 'Acesso negado a recibos de outra loja.' });
    }

    const receipts = await ReceiptModel.findByPaymentId(id as string);
    res.status(200).json({ status: 'success', data: receipts });
  } catch (error) {
    console.error('Error listing receipts:', error);
    res.status(500).json({ status: 'error', message: 'Erro ao listar recibos.' });
  }
};
