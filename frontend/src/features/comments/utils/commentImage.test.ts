// @vitest-environment jsdom
/**
 * Comment attachment pipeline: validate → decode → compress with the comment
 * preset. The canvas-touching core functions are mocked; their real behaviour
 * is covered in `core/media/imageProcessing.test.ts`.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  decodeImageFile,
  encodeCroppedImage,
  ImageProcessingError,
} from '../../../core/media/imageProcessing';
import {
  COMMENT_IMAGE_PRESET,
  commentImageErrorMessage,
  prepareCommentImage,
} from './commentImage';

vi.mock('../../../core/media/imageProcessing', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../core/media/imageProcessing')>();
  return {
    ...actual,
    decodeImageFile: vi.fn(),
    encodeCroppedImage: vi.fn(),
  };
});

const decodeMock = vi.mocked(decodeImageFile);
const encodeMock = vi.mocked(encodeCroppedImage);

/** Tiny file with a faked byte size. */
function makeFile(type: string, size: number): File {
  const file = new File(['x'], 'photo', { type });
  Object.defineProperty(file, 'size', { value: size });
  return file;
}

describe('prepareCommentImage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    decodeMock.mockResolvedValue({ width: 4000, height: 3000 } as unknown as HTMLImageElement);
    encodeMock.mockResolvedValue(new File(['img'], 'prepared.webp', { type: 'image/webp' }));
  });

  it('decodes the whole frame and encodes it with the comment preset', async () => {
    const file = makeFile('image/png', 3 * 1024 * 1024);

    const prepared = await prepareCommentImage(file);

    expect(decodeMock).toHaveBeenCalledWith(file);
    // No crop: the full decoded frame is scaled into the preset bounds.
    expect(encodeMock).toHaveBeenCalledWith(
      expect.anything(),
      { x: 0, y: 0, width: 4000, height: 3000 },
      COMMENT_IMAGE_PRESET,
    );
    expect(prepared).toBeInstanceOf(File);
    expect(prepared.type).toBe('image/webp');
  });

  it('targets a 1600 px long edge at WebP quality 0.85', () => {
    expect(COMMENT_IMAGE_PRESET).toEqual({ maxWidth: 1600, maxHeight: 1600, quality: 0.85 });
  });

  it('rejects unsupported types before decoding', async () => {
    const error = await prepareCommentImage(makeFile('image/gif', 1024)).catch((e) => e);
    expect(error).toBeInstanceOf(ImageProcessingError);
    expect((error as ImageProcessingError).code).toBe('unsupported_type');
    expect(decodeMock).not.toHaveBeenCalled();
  });

  it('rejects empty and oversized sources before decoding', async () => {
    for (const size of [0, 9 * 1024 * 1024]) {
      const error = await prepareCommentImage(makeFile('image/jpeg', size)).catch((e) => e);
      expect((error as ImageProcessingError).code).toBe('too_large');
    }
    expect(decodeMock).not.toHaveBeenCalled();
  });

  it('propagates decode and encode failures unchanged', async () => {
    decodeMock.mockRejectedValue(new ImageProcessingError('decode_failed'));
    await expect(prepareCommentImage(makeFile('image/jpeg', 1024))).rejects.toMatchObject({
      code: 'decode_failed',
    });

    decodeMock.mockResolvedValue({ width: 100, height: 100 } as unknown as HTMLImageElement);
    encodeMock.mockRejectedValue(new ImageProcessingError('encode_failed'));
    await expect(prepareCommentImage(makeFile('image/jpeg', 1024))).rejects.toMatchObject({
      code: 'encode_failed',
    });
  });
});

describe('commentImageErrorMessage', () => {
  const t = (key: string) => key;

  it('maps preparation codes to comments i18n keys', () => {
    expect(commentImageErrorMessage(new ImageProcessingError('unsupported_type'), t)).toBe(
      'comments.error.image_type',
    );
    expect(commentImageErrorMessage(new ImageProcessingError('too_large'), t)).toBe(
      'comments.error.image_size',
    );
    expect(commentImageErrorMessage(new ImageProcessingError('decode_failed'), t)).toBe(
      'comments.error.image_process',
    );
    expect(commentImageErrorMessage(new ImageProcessingError('encode_failed'), t)).toBe(
      'comments.error.image_process',
    );
    expect(commentImageErrorMessage(new ImageProcessingError('canvas_unsupported'), t)).toBe(
      'comments.error.image_process',
    );
  });

  it('keeps transport/server messages and falls back for unknown values', () => {
    expect(commentImageErrorMessage(new Error('Upload failed'), t)).toBe('Upload failed');
    expect(commentImageErrorMessage('nope', t)).toBe('comments.error.image_upload');
    expect(commentImageErrorMessage(new Error('<html>proxy</html>'), t)).toBe(
      'comments.error.image_upload',
    );
  });
});
