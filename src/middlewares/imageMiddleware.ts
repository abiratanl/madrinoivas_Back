import { PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import type { NextFunction, Request, Response } from 'express';
import multer from 'multer';
import sharp from 'sharp';
import { v4 as uuidv4 } from 'uuid';

import type { ProcessedImage } from '../types/upload.types';

// R2 client configuration (uses the AWS_* variables from .env)
const r2Client = new S3Client({
  region: 'auto',
  endpoint: process.env.AWS_ENDPOINT,
  credentials: {
    accessKeyId: process.env.AWS_ACCESS_KEY_ID ?? '',
    secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY ?? '',
  },
});

// Multer stores the files in memory (RAM) temporarily
const storage = multer.memoryStorage();
const upload = multer({
  storage,
  limits: { fileSize: 10 * 1024 * 1024 }, // Limit: 10MB
});

// Helper to send a buffer to R2 and return its public URL
const uploadToR2 = async (buffer: Buffer, filename: string, folder: string): Promise<string> => {
  const key = `${folder}/${filename}`;

  await r2Client.send(
    new PutObjectCommand({
      Bucket: process.env.AWS_BUCKET,
      Key: key,
      Body: buffer,
      ContentType: 'image/webp',
    }),
  );

  // Remove the trailing slash, if any, to avoid duplication
  const baseUrl = (process.env.AWS_URL ?? '').replace(/\/$/, '');
  return `${baseUrl}/${key}`;
};

export const optimizeAndUploadImages = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  const files = req.files as Express.Multer.File[] | undefined;

  // Without files, pass through to the controller (registrations without photos)
  if (!files || files.length === 0) {
    next();
    return;
  }

  try {
    console.log('Iniciando processamento de imagens...');

    const uploadPromises = files.map(async (file, index): Promise<ProcessedImage> => {
      const filename = `${uuidv4()}.webp`;

      // Sharp processing: small thumbnail + optimized full image
      const [thumbBuffer, fullBuffer] = await Promise.all([
        sharp(file.buffer).resize(400, 400, { fit: 'cover' }).webp({ quality: 80 }).toBuffer(),
        sharp(file.buffer)
          .resize(1920, 1920, { fit: 'inside', withoutEnlargement: true })
          .webp({ quality: 85 })
          .toBuffer(),
      ]);

      // Upload both variants to Cloudflare R2
      const [thumbUrl, fullUrl] = await Promise.all([
        uploadToR2(thumbBuffer, `thumb_${filename}`, 'produtos'),
        uploadToR2(fullBuffer, `full_${filename}`, 'produtos'),
      ]);

      return {
        id: uuidv4(),
        url_thumb: thumbUrl,
        url_full: fullUrl,
        is_main: index === 0, // The first photo is the cover
      };
    });

    req.processedImages = await Promise.all(uploadPromises);

    console.log('Imagens processadas com sucesso:', req.processedImages.length);
    next();
  } catch (error) {
    console.error('ERRO FATAL NO UPLOAD:', error);
    res.status(500).json({
      status: 'error',
      message: 'Falha ao processar imagens no servidor.',
      debug: error instanceof Error ? error.message : 'Unknown error',
    });
  }
};

// 'photos' must match the field name sent by the frontend
export const uploadArray = upload.array('photos', 10);
