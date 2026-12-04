import fs from 'fs';
import os from 'os';
import path from 'path';

import PDFDocument from 'pdfkit';

import type { Prisma } from '@prisma/client';

import CustomerModel from '../models/CustomerModel';
import PaymentModel from '../models/PaymentModel';
import ReceiptModel from '../models/ReceiptModel';
import RentalModel from '../models/RentalModel';
import StoreModel from '../models/StoreModel';
import UserModel from '../models/UserModel';
import logger from '../utils/logger';
import signer from './signing';
import * as whatsappService from './whatsappService';

const PAYMENT_METHOD_LABELS: Record<string, string> = {
  pix: 'PIX',
  credit_card: 'Cartão de Crédito',
  debit_card: 'Cartão de Débito',
  cash: 'Dinheiro',
  bank_transfer: 'Transferência Bancária',
};

const PAYMENT_TYPE_LABELS: Record<string, string> = {
  entry: 'Entrada (Reserva)',
  installment: 'Parcela',
  spontaneous: 'Pagamento Avulso',
  pickup_balance: 'Quitação na Retirada',
};

type DeliveryStatus = 'sent' | 'failed' | 'pending';

type MoneyLike = number | string | Prisma.Decimal;

interface ContactInfo {
  type: string;
  value: string;
  is_primary?: boolean | number | null;
}

interface RentalItemInfo {
  product_id: string;
  product_name?: string | null;
  quantity: number;
  unit_price: MoneyLike;
}

interface ReceiptStore {
  name?: string | null;
  address?: string | null;
  contacts?: ContactInfo[] | null;
}

interface ReceiptCustomer {
  name?: string | null;
  cpf?: string | null;
  contacts?: ContactInfo[] | null;
}

interface ReceiptRental {
  id: string;
  customer_id: string;
  store_id: string;
  store_name?: string | null;
  customer_name?: string | null;
  start_date?: Date | string | null;
  end_date_scheduled?: Date | string | null;
  items?: RentalItemInfo[];
}

interface ReceiptPayment {
  id?: string;
  rental_id: string;
  installment_id?: string | null;
  amount: MoneyLike;
  payment_method: string;
  type: string;
  paid_at?: Date | string | null;
  notes?: string | null;
  user_name?: string | null;
}

interface ReceiptInstallment {
  number: number;
  total_installments: number;
  due_date: Date | string;
  value: MoneyLike;
  amount_paid: MoneyLike;
}

interface ReceiptPdfData {
  payment: ReceiptPayment;
  rental: ReceiptRental;
  customer: ReceiptCustomer | null;
  store: ReceiptStore | null;
  issuedBy: { name?: string } | null;
  issuedAt: Date;
  installment: ReceiptInstallment | null;
}

interface IssueReceiptResult {
  receiptId: string;
  deliveryStatus: DeliveryStatus;
  pdfBuffer?: Buffer;
}

const formatCurrency = (value: MoneyLike): string =>
  `R$ ${parseFloat(String(value))
    .toFixed(2)
    .replace('.', ',')
    .replace(/\B(?=(\d{3})+(?!\d))/g, '.')}`;

const formatDateTime = (value?: Date | string | null): string =>
  value ? new Date(value).toLocaleString('pt-BR') : '-';

const formatDate = (value?: Date | string | null): string =>
  value ? new Date(value).toLocaleDateString('pt-BR') : '-';

// Pick the store's main phone-like contact (primary first)
const getStorePhone = (store: ReceiptStore | null | undefined): string | null => {
  const contact = (store?.contacts || [])
    .filter((c) => ['whatsapp', 'mobile', 'landline'].includes(c.type))
    .sort((a, b) => Number(b.is_primary || 0) - Number(a.is_primary || 0))[0];
  return contact?.value || null;
};

/**
 * Renders the receipt PDF with PT-BR labels.
 */
function generateReceiptPdf(outputPath: string, data: ReceiptPdfData): Promise<void> {
  const { payment, rental, customer, store, issuedBy, issuedAt, installment } = data;

  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 50 });
    const stream = fs.createWriteStream(outputPath);
    doc.pipe(stream);

    doc.fontSize(18).text('RECIBO DE PAGAMENTO', { align: 'center' });
    doc.moveDown(0.5);
    doc.fontSize(10).text(`Emitido em: ${formatDateTime(issuedAt)}`, { align: 'center' });
    doc.moveDown(1.5);

    // Store / company info
    doc.fontSize(12).text('Loja', { underline: true });
    doc.fontSize(10);
    doc.text(`Nome: ${store?.name || rental.store_name || '-'}`);
    if (store?.address) doc.text(`Endereço: ${store.address}`);
    const storePhone = getStorePhone(store);
    if (storePhone) doc.text(`Telefone: ${storePhone}`);
    doc.moveDown();

    // Customer info
    doc.fontSize(12).text('Cliente', { underline: true });
    doc.fontSize(10);
    doc.text(`Nome: ${customer?.name || rental.customer_name || '-'}`);
    if (customer?.cpf) doc.text(`CPF: ${customer.cpf}`);
    doc.moveDown();

    // Rental items
    doc.fontSize(12).text('Itens do Aluguel', { underline: true });
    doc.fontSize(10);
    doc.text(`Aluguel: #${rental.id}`);
    doc.text(
      `Período: ${formatDate(rental.start_date)} a ${formatDate(rental.end_date_scheduled)}`,
    );
    for (const item of rental.items || []) {
      doc.text(
        `- ${item.product_name || item.product_id} (x${item.quantity}) — ${formatCurrency(item.unit_price)}`,
      );
    }
    doc.moveDown();

    // Installment info (when the payment is linked to one)
    if (installment) {
      doc.fontSize(12).text('Parcela', { underline: true });
      doc.fontSize(10);
      doc.text(`Parcela: ${installment.number} de ${installment.total_installments}`);
      doc.text(`Vencimento: ${formatDate(installment.due_date)}`);
      doc.text(`Valor da Parcela: ${formatCurrency(installment.value)}`);
      doc.text(`Valor Pago da Parcela: ${formatCurrency(installment.amount_paid)}`);
      doc.moveDown();
    }

    // Payment info
    doc.fontSize(12).text('Pagamento', { underline: true });
    doc.fontSize(10);
    doc.text(`Valor Pago: ${formatCurrency(payment.amount)}`);
    doc.text(
      `Forma de Pagamento: ${PAYMENT_METHOD_LABELS[payment.payment_method] || payment.payment_method}`,
    );
    doc.text(`Tipo: ${PAYMENT_TYPE_LABELS[payment.type] || payment.type}`);
    doc.text(`Data do Pagamento: ${formatDateTime(payment.paid_at)}`);
    if (payment.notes) doc.text(`Observações: ${payment.notes}`);
    doc.moveDown();

    doc.fontSize(10).text(`Emitido por: ${issuedBy?.name || payment.user_name || '-'}`);

    doc.end();
    stream.on('finish', resolve);
    stream.on('error', reject);
  });
}

async function safeUnlink(filePath: string): Promise<void> {
  try {
    await fs.promises.unlink(filePath);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      logger.error(
        'Error removing temp file %s:',
        filePath,
        error instanceof Error ? error.message : error,
      );
    }
  }
}

/**
 * Issues a signed receipt PDF for a confirmed payment, registers it in the
 * receipts table and tries to deliver it to the customer via WhatsApp.
 * When sendWhatsApp is false, the delivery is skipped and the signed PDF
 * buffer is returned so the caller can offer it for printing.
 */
export const issueReceipt = async (
  paymentId: string,
  userId: string,
  { sendWhatsApp = true }: { sendWhatsApp?: boolean } = {},
): Promise<IssueReceiptResult> => {
  const payment = (await PaymentModel.findById(paymentId)) as ReceiptPayment | null;
  if (!payment) {
    throw new Error('PAYMENT_NOT_FOUND');
  }

  const rental = (await RentalModel.findById(payment.rental_id)) as ReceiptRental;
  const customer = (await CustomerModel.findById(rental.customer_id)) as ReceiptCustomer | null;
  const store = (await StoreModel.findById(rental.store_id)) as ReceiptStore | null;
  const issuedBy = (await UserModel.findById(userId)) as { name?: string } | null;
  const installment = (
    payment.installment_id ? await PaymentModel.findInstallmentById(payment.installment_id) : null
  ) as ReceiptInstallment | null;

  const issuedAt = new Date();
  const unsignedPath = path.join(os.tmpdir(), `recibo_${paymentId}.pdf`);
  const signedPath = path.join(os.tmpdir(), `recibo_${paymentId}_signed.pdf`);

  await generateReceiptPdf(unsignedPath, {
    payment,
    rental,
    customer,
    store,
    issuedBy,
    issuedAt,
    installment,
  });

  await signer.sign(unsignedPath, signedPath, {
    paymentId,
    customerId: rental.customer_id,
    issuedBy: userId,
    issuedAt,
  });

  const receipt = (await ReceiptModel.create({
    paymentId,
    customerId: rental.customer_id,
    amount: payment.amount,
    paymentMethod: payment.payment_method,
    issuedAt,
    createdBy: userId,
  })) as { id: string };

  let deliveryStatus: DeliveryStatus = 'failed';
  let pdfBuffer: Buffer | undefined;
  try {
    if (!sendWhatsApp) {
      // Print flow: no WhatsApp delivery; the receipt keeps the default
      // 'pending' status and the signed PDF goes back to the caller
      pdfBuffer = await fs.promises.readFile(signedPath);
    } else {
      // Prefer whatsapp/mobile contacts, primary first
      const phoneContact = (customer?.contacts || [])
        .filter((c) => ['whatsapp', 'mobile'].includes(c.type))
        .sort((a, b) => Number(b.is_primary || 0) - Number(a.is_primary || 0))[0];

      if (!phoneContact) {
        logger.warn('Receipt %s: customer has no WhatsApp/mobile contact.', receipt.id);
      } else {
        const sent = await whatsappService.sendDocument({
          to: phoneContact.value,
          filePath: signedPath,
          fileName: `recibo_${paymentId}.pdf`,
          caption: `Recibo de pagamento - ${formatCurrency(payment.amount)} - ${store?.name || 'Madri Noivas'}`,
        });
        deliveryStatus = sent ? 'sent' : 'failed';
      }
      await ReceiptModel.updateDeliveryStatus(receipt.id, deliveryStatus);
    }
  } catch (error) {
    logger.error('Error delivering receipt %s via WhatsApp:', receipt.id, error);
    await ReceiptModel.updateDeliveryStatus(receipt.id, 'failed');
  } finally {
    await safeUnlink(unsignedPath);
    await safeUnlink(signedPath);
  }

  return {
    receiptId: receipt.id,
    deliveryStatus: sendWhatsApp ? deliveryStatus : 'pending',
    pdfBuffer,
  };
};
