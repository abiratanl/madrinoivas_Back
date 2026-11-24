const prisma = require('../config/prisma');

const DELIVERY_STATUS_COLUMNS = {
  whatsapp: 'whatsapp_delivery_status',
  email: 'email_delivery_status',
};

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
    },
    tx = null,
  ) {
    const client = tx || prisma;
    const created = await client.contract.create({
      data: {
        ...(id ? { id } : {}),
        rental_id: rentalId,
        customer_id: customerId,
        contract_number: contractNumber,
        status,
        lessee_signature: lesseeSignature,
        document_hash: documentHash,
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
  static async generateContractNumber({ prefix = 'MADRI', year, connection: tx }) {
    const client = tx || prisma;
    const contractYear = year || new Date().getFullYear();
    const numberPrefix = `${prefix}-${contractYear}-`;

    const rows = await client.$queryRaw`
      SELECT contract_number
        FROM contracts
       WHERE contract_number LIKE ${`${numberPrefix}%`}
       ORDER BY CAST(split_part(contract_number, '-', -1) AS INTEGER) DESC
       LIMIT 1
       FOR UPDATE
    `;

    let nextSequence = 1;
    if (rows[0]?.contract_number) {
      const match = /-(\d+)$/.exec(rows[0].contract_number);
      if (match) {
        nextSequence = Number.parseInt(match[1], 10) + 1;
      }
    }

    return `${numberPrefix}${String(nextSequence).padStart(4, '0')}`;
  }

  /**
   * Completes a draft contract after the PDF has been generated and uploaded.
   */
  static async updateDraft(
    id,
    { documentHash, draftPdfPath, status = 'pending_signature' },
    tx = null,
  ) {
    const client = tx || prisma;
    await client.contract.updateMany({
      where: { id },
      data: { document_hash: documentHash, draft_pdf_path: draftPdfPath, status },
    });
    return ContractModel.findById(id, client);
  }

  /**
   * Marks a draft as signed and stores the final PDF location plus the
   * signature audit metadata.
   */
  static async markSigned(
    id,
    { lesseeSignature, signedAt, signerIp, deviceUserAgent, signedPdfPath },
  ) {
    await prisma.contract.updateMany({
      where: { id },
      data: {
        status: 'signed',
        lessee_signature: lesseeSignature,
        signed_at: signedAt,
        signer_ip: signerIp || null,
        device_user_agent: deviceUserAgent || null,
        signed_pdf_path: signedPdfPath,
      },
    });
    return ContractModel.findById(id);
  }

  /**
   * Finds a contract by id.
   */
  static async findById(id, tx = null) {
    const client = tx || prisma;
    return client.contract.findUnique({ where: { id } });
  }

  /**
   * Lists all contracts issued for a rental, most recent first.
   */
  static async findByRentalId(rentalId) {
    return prisma.contract.findMany({
      where: { rental_id: rentalId },
      orderBy: { issued_at: 'desc' },
    });
  }

  /**
   * Cancels a contract and records the reason in notes. The original PDFs and
   * hash are kept as audit evidence; a new contract can then be issued.
   */
  static async cancel(id, notes) {
    await prisma.contract.updateMany({
      where: { id, status: { not: 'cancelled' } },
      data: { status: 'cancelled', notes },
    });
    return ContractModel.findById(id);
  }

  /**
   * Updates the delivery status of a contract for a given channel
   * ('whatsapp' | 'email') to 'pending' | 'sent' | 'failed'.
   */
  static async updateDeliveryStatus(id, channel, status) {
    const column = DELIVERY_STATUS_COLUMNS[channel];
    if (!column) {
      throw new Error(`Unknown delivery channel: ${channel}`);
    }
    await prisma.contract.updateMany({ where: { id }, data: { [column]: status } });
  }
}

module.exports = ContractModel;
