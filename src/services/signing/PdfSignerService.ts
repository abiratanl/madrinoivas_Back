interface SignatureMetadata {
  receiptId?: string;
  paymentId?: string;
  customerId?: string;
  issuedBy?: string;
  issuedAt?: Date;
  [key: string]: unknown;
}

/**
 * Strategy pattern for PDF signing.
 *
 * All signers extend this base class and implement the same contract:
 *   sign(inputPath, outputPath, metadata) -> Promise<void>
 * which reads the unsigned PDF from inputPath and writes the signed PDF to
 * outputPath. `metadata` carries contextual data (receiptId, paymentId,
 * issuedBy, ...) that implementations may embed in the signature.
 *
 * Implementations:
 * - MockPdfSignerService: development/testing only. Leaves the PDF
 *   unchanged. No cryptographic validity.
 * - A1PdfSignerService (future): real ICP-Brasil A1 certificate signing.
 *   Implement it with node-signpdf + a PKCS#12 (.pfx) certificate loaded
 *   from env vars (e.g. A1_CERT_PATH / A1_CERT_PASSWORD). It must keep this
 *   exact same interface.
 *
 * Swapping implementations is done ONLY via the PDF_SIGNER environment
 * variable, resolved by the factory in ./index.ts. Never instantiate a
 * signer directly outside this directory.
 */
class PdfSignerService {
  async sign(_inputPath: string, _outputPath: string, _metadata: SignatureMetadata = {}): Promise<void> {
    throw new Error('PdfSignerService.sign() not implemented');
  }
}

export = PdfSignerService;
