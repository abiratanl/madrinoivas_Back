import type { Contract, ContractStatus, Prisma } from '@prisma/client';

import prisma from '../config/prisma';

type TxClient = Prisma.TransactionClient;

const DELIVERY_STATUS_COLUMNS: Record<string, 'whatsapp_delivery_status' | 'email_delivery_status'> = {
  whatsapp: 'whatsapp_delivery_status',
  email: 'email_delivery_status',
};

type ContractDeliveryChannel = 'whatsapp' | 'email';

interface ContractCreateInput {
  id?: string;
  rentalId: string;
  customerId: string;
  contractNumber?: string | null;
  lesseeSignature?: string | null;
  issuedAt: Date;
  createdBy?: string | null;
  status?: string;
  documentHash?: string | null;
  signedAt?: Date | null;
  signerIp?: string | null;
  deviceUserAgent?: string | null;
  draftPdfPath?: string | null;
  signedPdfPath?: string | null;
}

interface GenerateContractNumberInput {
  prefix?: string;
  year?: number;
  connection?: TxClient | null;
}

interface ContractDraftUpdateInput {
  documentHash: string;
  draftPdfPath: string;
  status?: string;
}

interface ContractSignInput {
  lesseeSignature: string;
  signedAt: Date;
  signerIp: string | null;
  deviceUserAgent: string | null;
  signedPdfPath: string;
}

class ContractModel {
  /**
   * Registers a rental contract. Drafts are created without a signature and
   * carry the hash/R2 key of the original PDF; signing fills the audit fields
   * and the R2 key of the final PDF.
   */
  static async create(
    {
      id,
      rentalId,
      customerId,
      contractNumber = null,
      lesseeSignature = null,
      issuedAt,
      createdBy,
      status = 'draft',
      documentHash = null,
      signedAt = null,
      signerIp = null,
      deviceUserAgent = null,
      draftPdfPath = null,
      signedPdfPath = null,
    }: ContractCreateInput,
    tx: TxClient | null = null,
  ): Promise<Contract | null> {
    const client = tx || prisma;
    const created = await client.contract.create({
      data: {
        ...(id ? { id } : {}),
        rental_id: rentalId,
        customer_id: customerId,
        contract_number: contractNumber,
        status: status as ContractStatus,
        lessee_signature: lesseeSignature,
        document_hash: documentHash as string,
        signed_at: signedAt,
        signer_ip: signerIp,
        device_user_agent: deviceUserAgent,
        draft_pdf_path: draftPdfPath,
        signed_pdf_path: signedPdfPath,
        issued_at: issuedAt,
        created_by: createdBy || null,
      },
    });
    return ContractModel.findById(created.id, client);
  }

  /**
   * Reserves the next sequential contract number for the given prefix/year.
   * MUST be called inside an active transaction: the SELECT ... FOR UPDATE
   * locks the current last row and the unique index on contract_number is the
   * final guard against concurrent inserts.
   */
  static async generateContractNumber({
    prefix = 'MADRI',
    year,
    connection: tx,
  }: GenerateContractNumberInput): Promise<string> {
    const client = tx || prisma;
    const contractYear = year || new Date().getFullYear();
    const numberPrefix = `${prefix}-${contractYear}-`;

    const rows = await client.$queryRaw<Array<{ contract_number: string }>>`
      SELECT contract_number
        FROM contracts
       WHERE contract_number LIKE ${`${numberPrefix}%`}
       ORDER BY CAST(split_part(contract_number, '-', -1) AS INTEGER) DESC
       LIMIT 1
       FOR UPDATE
    `;

    let nextSequence = 1;
    const lastNumber = rows[0]?.contract_number;
    if (lastNumber) {
      const match = /-(\d+)$/.exec(lastNumber);
      if (match?.[1]) {
        nextSequence = Number.parseInt(match[1], 10) + 1;
      }
    }

    return `${numberPrefix}${String(nextSequence).padStart(4, '0')}`;
  }

  /**
   * Completes a draft contract after the PDF has been generated and uploaded.
   */
  static async updateDraft(
    id: string,
    { documentHash, draftPdfPath, status = 'pending_signature' }: ContractDraftUpdateInput,
    tx: TxClient | null = null,
  ): Promise<Contract | null> {
    const client = tx || prisma;
    await client.contract.updateMany({
      where: { id },
      data: { document_hash: documentHash, draft_pdf_path: draftPdfPath, status: status as ContractStatus },
    });
    return ContractModel.findById(id, client);
  }

  /**
   * Marks a draft as signed and stores the final PDF location plus the
   * signature audit metadata. The conditional WHERE makes signing idempotent:
   * a concurrent second signature attempt matches no row and throws
   * CONTRACT_ALREADY_SIGNED instead of overwriting the signed PDF.
   */
  static async markSigned(
    id: string,
    { lesseeSignature, signedAt, signerIp, deviceUserAgent, signedPdfPath }: ContractSignInput,
  ): Promise<Contract | null> {
    const result = await prisma.contract.updateMany({
      where: { id, status: { notIn: ['signed', 'cancelled'] }, signed_pdf_path: null },
      data: {
        status: 'signed',
        lessee_signature: lesseeSignature,
        signed_at: signedAt,
        signer_ip: signerIp || null,
        device_user_agent: deviceUserAgent || null,
        signed_pdf_path: signedPdfPath,
      },
    });
    if (result.count === 0) {
      throw new Error('CONTRACT_ALREADY_SIGNED');
    }
    return ContractModel.findById(id);
  }

  /**
   * Finds a contract by id.
   */
  static async findById(id: string, tx: TxClient | null = null): Promise<Contract | null> {
    const client = tx || prisma;
    return client.contract.findUnique({ where: { id } });
  }

  /**
   * Lists all contracts issued for a rental, most recent first.
   */
  static async findByRentalId(rentalId: string): Promise<Contract[]> {
    return prisma.contract.findMany({
      where: { rental_id: rentalId },
      orderBy: { issued_at: 'desc' },
    });
  }

  /**
   * Cancels a contract and records the reason in notes. The original PDFs and
   * hash are kept as audit evidence; a new contract can then be issued.
   */
  static async cancel(id: string, notes?: string): Promise<Contract | null> {
    await prisma.contract.updateMany({
      where: { id, status: { not: 'cancelled' } },
      data: { status: 'cancelled', notes: notes ?? null },
    });
    return ContractModel.findById(id);
  }

  /**
   * Updates the delivery status of a contract for a given channel
   * ('whatsapp' | 'email') to 'pending' | 'sent' | 'failed'.
   */
  static async updateDeliveryStatus(
    id: string,
    channel: ContractDeliveryChannel,
    status: string,
  ): Promise<void> {
    const column = DELIVERY_STATUS_COLUMNS[channel];
    if (!column) {
      throw new Error(`Unknown delivery channel: ${channel}`);
    }
    await prisma.contract.updateMany({ where: { id }, data: { [column]: status } });
  }
}

export = ContractModel;
