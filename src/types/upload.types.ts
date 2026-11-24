/** Image processed and uploaded to R2 by the image middleware. */
export interface ProcessedImage {
  id: string;
  url_thumb: string;
  url_full: string;
  is_main: boolean;
}
