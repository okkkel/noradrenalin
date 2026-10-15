import { useEffect, useState } from 'react';
import { contentApi } from '../../features/discover/api/content';
import type { Video } from '../../core/types';
import { VideoPlayer } from '../../core/hls/VideoPlayer';

export function DiscoverPanel() {
  const [videos, setVideos] = useState<Video[]>([]);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    void contentApi.discover().then(setVideos).catch((reason: unknown) => {
      setError(reason instanceof Error ? reason.message : 'Could not load discover feed');
    });
  }, []);
  return (
    <section className="rounded-2xl border border-border-subtle bg-surface-low p-6">
      <h2 className="text-heading-md font-semibold text-text-primary">Discover</h2>
      <p className="mt-1 text-body-sm text-text-secondary">Popular ready videos from the backend.</p>
      {error && <p className="mt-5 text-body-sm text-error">{error}</p>}
      <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {videos.map((video) => (
          <article className="overflow-hidden rounded-xl border border-border-subtle bg-surface-translucent" key={video.id}>
            <VideoPlayer
              video={video}
              paused
              controls
              className="aspect-video w-full object-cover"
            />
            <div className="p-3">
              <p className="text-body-md font-semibold text-text-primary">{video.title}</p>
              <p className="text-caption-md text-text-secondary">{video.author.displayName}</p>
            </div>
          </article>
        ))}
      </div>
    </section>
  );
}
