import { useCallback, useEffect, useRef, useState } from 'react';

import type { CropRect } from '../../../core/ui/imageCrop';
import type { ProfileData } from '../api/profileService';
import { uploadAvatarFromFile, uploadBannerFromFile } from '../utils/mediaUpload';

/** Which pipeline a hook instance drives. */
export type MediaKind = 'avatar' | 'banner';

export interface UseMediaUploadResult {
  /** File waiting in the crop dialog (`null` = dialog closed). */
  pendingFile: File | null;
  /** Upload in progress (crop confirmed, pipeline running). */
  busy: boolean;
  /** Last pipeline error (preparation code or thrown service error). */
  error: unknown;
  /** Opens the crop dialog for a picked file. */
  request(file: File): void;
  /** Closes the crop dialog without uploading. */
  cancel(): void;
  /** Runs crop → compress → presign → PUT → PATCH for the pending file. */
  confirm(crop: CropRect): Promise<void>;
  dismissError(): void;
}

/**
 * Crop-and-upload state for one media kind.
 *
 * The crop dialog closes as soon as the user confirms; the (already
 * compressed) upload runs in the background and reports through `busy` /
 * `error`. `onUploaded` receives the fresh server profile — callers update
 * the page state and call `AuthContext.refreshCurrentUser` there.
 */
export function useMediaUpload(
  kind: MediaKind,
  onUploaded: (profile: ProfileData) => void,
): UseMediaUploadResult {
  const [pendingFile, setPendingFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  // Latest callback through a ref so the exposed handlers stay stable.
  const onUploadedRef = useRef(onUploaded);
  useEffect(() => {
    onUploadedRef.current = onUploaded;
  }, [onUploaded]);

  const request = useCallback((file: File) => {
    setError(null);
    setPendingFile(file);
  }, []);

  const cancel = useCallback(() => {
    setPendingFile(null);
  }, []);

  const dismissError = useCallback(() => {
    setError(null);
  }, []);

  const confirm = useCallback(
    async (crop: CropRect) => {
      const file = pendingFile;
      if (!file) return;
      setPendingFile(null);
      setBusy(true);
      setError(null);
      try {
        const updated =
          kind === 'avatar'
            ? await uploadAvatarFromFile(file, crop)
            : await uploadBannerFromFile(file, crop);
        onUploadedRef.current(updated);
      } catch (caught) {
        setError(caught);
      } finally {
        setBusy(false);
      }
    },
    [kind, pendingFile],
  );

  return { pendingFile, busy, error, request, cancel, confirm, dismissError };
}
