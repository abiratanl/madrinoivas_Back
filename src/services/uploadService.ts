import crypto from 'crypto';

import {
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';

// R2 client configuration
const s3Client = new S3Client({
  region: 'auto',
  endpoint: process.env.AWS_ENDPOINT,
  credentials: {
    accessKeyId: process.env.AWS_ACCESS_KEY_ID ?? '',
    secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY ?? '',
  },
});

export const getPublicUrl = (key: string | null | undefined): string | null => {
  if (!key) return null;
  const publicUrlBase = (process.env.AWS_URL ?? '').replace(/\/$/, '');
  return `${publicUrlBase}/${key.replace(/^\/+/, '')}`;
};

// Extracts an R2 object key from either a raw key/path or a public URL.
// Returns null for legacy data URLs and external URLs.
export const extractKey = (value: unknown): string | null => {
  if (!value || typeof value !== 'string') return null;
  if (value.startsWith('data:')) return null;

  const publicUrlBase = (process.env.AWS_URL ?? '').replace(/\/$/, '');
  if (value.startsWith(`${publicUrlBase}/`)) {
    return value.slice(publicUrlBase.length + 1);
  }

  if (/^https?:\/\//i.test(value)) return null;

  return value.replace(/^\/+/, '');
};

/**
 * Uploads a buffer to Cloudflare R2 and returns the stored object key (path).
 * @param buffer - File contents
 * @param key - Object key, e.g. 'stores/signatures/file.png'
 * @param contentType - MIME type of the file
 * @returns Object key stored in the database
 */
export const uploadBuffer = async (
  buffer: Buffer,
  key: string,
  contentType = 'application/octet-stream',
): Promise<string> => {
  try {
    await s3Client.send(
      new PutObjectCommand({
        Bucket: process.env.AWS_BUCKET,
        Key: key,
        Body: buffer,
        ContentType: contentType,
      }),
    );

    return key;
  } catch (error) {
    console.error('Error in upload Service:', error);
    throw new Error('Failed to communicate with storage server.');
  }
};

/**
 * Uploads a file to Cloudflare R2
 * @param file - File object from Multer (req.file)
 * @param folder - Virtual folder for organization (e.g., 'products', 'avatars')
 * @returns Public image URL
 */
export const uploadImage = async (file: Express.Multer.File, folder = 'uploads'): Promise<string> => {
  // Generate unique name to avoid overwriting (hash + timestamp + extension)
  const fileExtension = file.originalname.split('.').pop();
  const randomName = crypto.randomBytes(16).toString('hex');
  const fileName = `${folder}/${Date.now()}-${randomName}.${fileExtension}`;

  const key = await uploadBuffer(file.buffer, fileName, file.mimetype);
  return getPublicUrl(key) as string;
};

/**
 * Downloads an object from R2 by its stored key.
 * @param key - Object key stored in the database
 */
export const downloadFile = async (key: string): Promise<Buffer> => {
  const response = await s3Client.send(
    new GetObjectCommand({
      Bucket: process.env.AWS_BUCKET,
      Key: key.replace(/^\/+/, ''),
    }),
  );

  if (!response.Body) {
    throw new Error(`Empty response body when downloading "${key}" from storage.`);
  }

  return Buffer.from(await response.Body.transformToByteArray());
};

/**
 * Deletes an object from R2 by its stored key. Ignores missing objects.
 * @param key - Object key stored in the database
 */
export const deleteFile = async (key: string | null | undefined): Promise<void> => {
  if (!key) return;

  try {
    await s3Client.send(
      new DeleteObjectCommand({
        Bucket: process.env.AWS_BUCKET,
        Key: key.replace(/^\/+/, ''),
      }),
    );
  } catch (error) {
    console.error('Error deleting file from R2:', error);
  }
};
