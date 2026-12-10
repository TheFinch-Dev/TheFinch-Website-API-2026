import { blogMessages } from '../features/blog-posts/messages.ts';
export const messages = {
  originDenied:'Request origin denied.',
  imageUploadInvalid:'Choose a valid PNG, JPEG or WebP image up to 2 MB.',
  imageGalleryFull:'The local gallery is full. Contact your administrator.',
  requestFailed: "The request failed. Please try again.",
  unavailable: "The API is unavailable. Please try again.",
  validation: "Check the highlighted fields.",
  notFound: "The requested record was not found.",
  method: "Method not allowed.",
  conflict: "This record changed. Reload it before continuing.",
  duplicate: "This record already exists.",
  saved: "Saved successfully.",
  ...blogMessages,
} as const;
