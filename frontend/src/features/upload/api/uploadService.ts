import { uploadVideo } from './upload';
import type { Video } from '../../../core/types';

export interface UploadMetadata {
  title: string;
  description?: string;
  hashtags: string[];
  visibility: 'public' | 'private' | 'unlisted';
  allowComments: boolean;
}

export interface UploadProgressCallbacks {
  onPreparing?: () => void;
  onPartUploaded?: (partIndex: number, totalParts: number) => void;
  onProgress?: (value: number) => void;
  onComplete?: (video: Video) => void;
  onError?: (error: Error) => void;
}

/**
 * Service for handling video uploads
 * Encapsulates upload logic and provides a clean interface for hooks
 */
export const uploadService = {
  /**
   * Upload a video file
   */
  async upload(
    file: File,
    metadata: UploadMetadata,
    callbacks: UploadProgressCallbacks = {}
  ): Promise<Video> {
    try {
      const video = await uploadVideo(file, metadata, callbacks);
      callbacks.onComplete?.(video);
      return video;
    } catch (error) {
      callbacks.onError?.(error instanceof Error ? error : new Error('Upload failed'));
      throw error;
    }
  },

  /**
   * Validate video file before upload
   */
  validateFile(file: File): { valid: boolean; error?: string } {
    const maxSize = 3 * 1024 * 1024 * 1024; // 3GB
    const allowedTypes = ['video/mp4', 'video/webm', 'video/quicktime', 'video/x-matroska'];

    if (!allowedTypes.includes(file.type)) {
      return { valid: false, error: 'Unsupported file type. Please upload MP4, WebM, MOV, or MKV.' };
    }

    if (file.size > maxSize) {
      return { valid: false, error: 'File size exceeds 3GB limit.' };
    }

    return { valid: true };
  },

  /**
   * Generate default title from filename
   */
  generateTitle(filename: string): string {
    return filename.replace(/\.[^/.]+$/, '');
  },

  /**
   * Normalize hashtags
   */
  normalizeHashtags(tags: string[]): string[] {
    return tags
      .map((tag) => tag.trim())
      .filter(Boolean)
      .map((tag) => (tag.startsWith('#') ? tag : `#${tag}`))
      .map((tag) => tag.toLowerCase());
  },
};