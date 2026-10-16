/**
 * Video picker for chat messages: lists the user's own videos via
 * `GET /api/users/me/videos` and sends the selected one as a video message.
 */

import { useEffect, useState } from 'react';

import { useTranslation } from '../../../core/i18n';
import { Button, Modal } from '../../../core/ui';
import { fetchMyVideos } from '../api';
import type { MyVideo } from '../types';

export interface VideoPickerModalProps {
  open: boolean;
  onClose: () => void;
  onPick: (video: MyVideo) => void;
}

export function VideoPickerModal({ open, onClose, onPick }: VideoPickerModalProps) {
  const { t } = useTranslation();
  const [videos, setVideos] = useState<MyVideo[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;

    // Deferred to a microtask so the synchronous loading state update does
    // not run directly inside the effect body.
    const load = async () => {
      setLoading(true);
      setError(null);
      try {
        const result = await fetchMyVideos();
        if (!cancelled) setVideos(result);
      } catch (cause) {
        if (!cancelled) {
          setError(cause instanceof Error ? cause.message : t('chat.picker.load_error'));
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    void Promise.resolve().then(load);

    return () => {
      cancelled = true;
    };
  }, [open, t]);

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={t('chat.composer.send_video')}
      size="md"
      closeLabel={t('common.close')}
    >
      {loading && (
        <p className="py-6 text-center text-body-sm text-text-secondary" role="status">
          {t('chat.picker.loading')}
        </p>
      )}

      {!loading && error && (
        <div className="space-y-3 py-4 text-center" role="alert">
          <p className="text-body-sm text-error">{error}</p>
          <Button variant="secondary" size="sm" onClick={() => onClose()}>
            {t('common.close')}
          </Button>
        </div>
      )}

      {!loading && !error && videos.length === 0 && (
        <p className="py-6 text-center text-body-sm text-text-secondary">
          {t('chat.picker.empty')}
        </p>
      )}

      {!loading && !error && videos.length > 0 && (
        <ul className="grid max-h-96 grid-cols-2 gap-3 overflow-y-auto">
          {videos.map((video) => {
            const ready = video.status === 'ready';
            return (
              <li key={video.id}>
                <button
                  type="button"
                  disabled={!ready}
                  onClick={() => {
                    onPick(video);
                    onClose();
                  }}
                  className="w-full rounded-xl border border-border-subtle bg-surface-high p-2 text-left transition-colors hover:border-border-strong disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {video.thumbnailUrl ? (
                    <img
                      src={video.thumbnailUrl}
                      alt=""
                      className="mb-2 aspect-video w-full rounded-lg object-cover"
                    />
                  ) : (
                    <div className="mb-2 flex aspect-video w-full items-center justify-center rounded-lg bg-black/30">
                      <span className="material-symbols-outlined text-3xl text-text-secondary">
                        movie
                      </span>
                    </div>
                  )}
                  <p className="truncate text-body-sm text-text-primary">{video.title}</p>
                  <p className="text-caption-sm text-text-secondary">
                    {ready ? t('chat.picker.ready') : video.status}
                  </p>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </Modal>
  );
}
