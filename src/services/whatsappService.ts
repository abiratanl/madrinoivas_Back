import fs from 'fs';

import axios from 'axios';
import FormData from 'form-data';

import logger from '../utils/logger';
import { maskPhone } from '../utils/mask';

interface SendDocumentParams {
  /** Recipient phone (any format; digits are kept and the Brazilian country code '55' is prefixed when missing) */
  to: string;
  /** Absolute path of the file to send */
  filePath: string;
  /** File name shown to the recipient */
  fileName: string;
  /** Message caption sent with the document */
  caption?: string;
}

interface GatewayParams {
  phone: string;
  filePath: string;
  fileName: string;
  caption: string;
}

/**
 * Sends a document (e.g. a signed receipt PDF) to a WhatsApp number.
 *
 * Two gateway modes are supported, selected by environment variables:
 *
 * 1. Evolution API style (WHATSAPP_INSTANCE_NAME set):
 *      POST {WHATSAPP_API_URL}/message/sendMedia/{instance}
 *      Header: apikey: {WHATSAPP_API_TOKEN}
 *      JSON body with the file encoded as base64.
 *
 * 2. Generic multipart gateway (WHATSAPP_INSTANCE_NAME empty):
 *      POST {WHATSAPP_API_URL}
 *      Header: Authorization: Bearer {WHATSAPP_API_TOKEN}
 *      multipart/form-data with fields: phone, caption, document.
 *
 * Safeguards:
 * - WHATSAPP_ENABLED !== 'true' -> the call is skipped (logged) and the
 *   function returns false, so the receipt is recorded as 'failed' instead of
 *   pretending a delivery that never happened.
 * - WHATSAPP_TEST_NUMBER (only honored when NODE_ENV !== 'production')
 *   redirects every message to the given test number.
 * - Failures never throw: a WhatsApp outage must not break the receipt flow.
 *
 * @returns true on success (or when disabled), false on failure
 */
export const sendDocument = async ({
  to,
  filePath,
  fileName,
  caption = '',
}: SendDocumentParams): Promise<boolean> => {
  // Normalize phone: digits only, prefix '55' (Brazil) when missing
  let phone = String(to || '').replace(/\D/g, '');
  if (!phone) {
    logger.error('WhatsApp send skipped: empty recipient phone number.');
    return false;
  }
  if (!phone.startsWith('55')) {
    phone = `55${phone}`;
  }

  // Test redirect: outside production, force delivery to the test number
  if (process.env.NODE_ENV !== 'production' && process.env.WHATSAPP_TEST_NUMBER) {
    const testNumber = String(process.env.WHATSAPP_TEST_NUMBER).replace(/\D/g, '');
    logger.info('WhatsApp test redirect: %s -> %s', maskPhone(phone), maskPhone(testNumber));
    phone = testNumber;
  }

  if (process.env.WHATSAPP_ENABLED !== 'true') {
    logger.warn(
      "WhatsApp disabled (WHATSAPP_ENABLED != 'true'). Document NOT sent to %s. " +
        'Set WHATSAPP_ENABLED=true and configure WHATSAPP_API_URL/WHATSAPP_API_TOKEN to enable delivery.',
      maskPhone(phone),
    );
    return false;
  }

  try {
    if (process.env.WHATSAPP_INSTANCE_NAME) {
      await sendViaEvolutionApi({ phone, filePath, fileName, caption });
    } else {
      await sendViaMultipartGateway({ phone, filePath, fileName, caption });
    }

    logger.info('WhatsApp document sent to %s', maskPhone(phone));
    return true;
  } catch (error) {
    logger.error('Error sending WhatsApp document:', error instanceof Error ? error.message : error);
    return false;
  }
};

/**
 * Evolution API: POST /message/sendMedia/{instance} with base64 media.
 */
async function sendViaEvolutionApi({ phone, filePath, fileName, caption }: GatewayParams): Promise<void> {
  const baseUrl = (process.env.WHATSAPP_API_URL ?? '').replace(/\/+$/, '');
  const url = `${baseUrl}/message/sendMedia/${process.env.WHATSAPP_INSTANCE_NAME}`;
  const media = fs.readFileSync(filePath).toString('base64');

  await axios.post(
    url,
    {
      number: phone,
      mediatype: 'document',
      mimetype: 'application/pdf',
      fileName,
      caption,
      media,
    },
    {
      headers: {
        'Content-Type': 'application/json',
        apikey: process.env.WHATSAPP_API_TOKEN,
      },
      // A hanging gateway must not hold the receipt/contract flow forever
      timeout: 20000,
    },
  );
}

/**
 * Generic gateway: multipart/form-data upload with Bearer token.
 */
async function sendViaMultipartGateway({
  phone,
  filePath,
  fileName,
  caption,
}: GatewayParams): Promise<void> {
  const form = new FormData();
  form.append('phone', phone);
  form.append('caption', caption);
  form.append('document', fs.createReadStream(filePath), fileName);

  await axios.post(process.env.WHATSAPP_API_URL ?? '', form, {
    headers: {
      ...form.getHeaders(),
      Authorization: `Bearer ${process.env.WHATSAPP_API_TOKEN}`,
    },
    maxContentLength: Infinity,
    maxBodyLength: Infinity,
    timeout: 20000,
  });
}
