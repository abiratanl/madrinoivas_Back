import crypto from 'crypto';

import type { NextFunction, Request, Response } from 'express';
import sharp from 'sharp';

import upload from '../config/multer';
import { uploadBuffer } from '../services/uploadService';

const parseJsonArrayField = (value: unknown): unknown => {
  if (typeof value !== 'string') return value;

  try {
    const parsed: unknown = JSON.parse(value);
    return Array.isArray(parsed) ? parsed : value;
  } catch {
    return value;
  }
};

const normalizeMultipartFields = (req: Request): void => {
  if (!req.body) req.body = {};

  req.body.addresses = parseJsonArrayField(req.body.addresses);
  req.body.contacts = parseJsonArrayField(req.body.contacts);
};

/**
 * Parses the multipart payload sent by the store form.
 * JSON requests pass through untouched, so Swagger/API clients keep working.
 */
export const uploadStoreSignature = (req: Request, res: Response, next: NextFunction): void => {
  upload.single('owner_signature')(req, res, (error?: unknown) => {
    if (!error) {
      next();
      return;
    }

    const isFileSizeError = (error as { code?: string }).code === 'LIMIT_FILE_SIZE';
    res.status(400).json({
      status: 'fail',
      message: isFileSizeError
        ? 'A assinatura deve ter no máximo 5MB.'
        : 'Envie um arquivo de imagem válido para a assinatura.',
    });
  });
};

/**
 * Normalizes array fields and sends the owner signature to R2.
 * Only the object key (path) is persisted in the database.
 */
export const processStoreSignature = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  normalizeMultipartFields(req);

  if (!req.file) {
    next();
    return;
  }

  try {
    const buffer = await sharp(req.file.buffer).rotate().png().toBuffer();
    const filename = `${Date.now()}-${crypto.randomBytes(16).toString('hex')}.png`;
    const key = `stores/signatures/${filename}`;

    req.body.owner_signature = await uploadBuffer(buffer, key, 'image/png');
    next();
  } catch (error) {
    console.error('Erro ao processar assinatura da loja:', error);
    res.status(500).json({
      status: 'error',
      message: 'Falha ao enviar a assinatura para o armazenamento.',
    });
  }
};
