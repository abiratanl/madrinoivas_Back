import type { Request } from 'express';
import multer from 'multer';

// Storage configuration: memoryStorage keeps the file in a RAM buffer
// accessible via req.file.buffer for the AWS SDK to consume directly.
const storage = multer.memoryStorage();

const ALLOWED_MIME_TYPES = ['image/jpeg', 'image/png', 'image/jpg', 'image/webp'];

// File filter (security): reject non-image files to prevent malicious uploads.
const fileFilter = (
  _req: Request,
  file: Express.Multer.File,
  cb: multer.FileFilterCallback,
): void => {
  if (ALLOWED_MIME_TYPES.includes(file.mimetype)) {
    cb(null, true);
  } else {
    cb(new Error('Invalid file type. Only JPEG, PNG, and WebP images are allowed.'));
  }
};

const upload = multer({
  storage,
  limits: {
    fileSize: 5 * 1024 * 1024, // Limit: 5MB
  },
  fileFilter,
});

// `export =` keeps compatibility with existing CommonJS consumers.
export = upload;
