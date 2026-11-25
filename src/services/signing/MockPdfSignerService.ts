import fs from 'fs';

import PdfSignerService from './PdfSignerService';

/**
 * Mock signer for development/testing.
 * Copies the unsigned PDF unchanged to the output path so generated documents
 * carry no test watermark. It has NO cryptographic validity — a real A1
 * signer must replace it in production (see PdfSignerService.ts).
 */
class MockPdfSignerService extends PdfSignerService {
  override async sign(inputPath: string, outputPath: string): Promise<void> {
    await fs.promises.copyFile(inputPath, outputPath);
  }
}

export = MockPdfSignerService;
