import type { AuthUser, StoreScope } from './auth.types';
import type { ProcessedImage } from './upload.types';

declare global {
  namespace Express {
    interface Request {
      /** Authenticated user set by the `protect` middleware. */
      user?: AuthUser;
      /** Store filter set by the `requireStoreScope` middleware. */
      storeScope?: StoreScope;
      /** Images processed and uploaded by the image middleware. */
      processedImages?: ProcessedImage[];
    }
  }
}

export {};
