import { useState, type FormEvent } from 'react';
import { uploadVideo } from '../../features/upload/api/upload';
import { logger } from '../../core/logger';

export function UploadPanel({ onUploaded }: { onUploaded: () => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [hashtags, setHashtags] = useState('');
  const [progress, setProgress] = useState(0);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!file) return setError('Choose a video first.');
    setError(null);
    setStatus('Preparing…');
    setProgress(0);
    try {
      logger.upload('Starting upload', { fileName: file.name, fileSize: file.size, title: title.trim() });
      await uploadVideo(file, {
        title: title.trim(),
        description: description.trim() || undefined,
        hashtags: hashtags.split(/[,\s]+/).filter(Boolean),
        visibility: 'public',
        allow_comments: true,
      }, {
        onPreparing: () => {
          setStatus('Preparing…');
          logger.upload('Preparing upload');
        },
        onPartUploaded: (partIndex, totalParts) => {
          const pct = Math.round((partIndex / totalParts) * 100);
          setStatus(`Uploading part ${partIndex} of ${totalParts} · ${pct}%`);
          logger.upload('Part uploaded', { partIndex, totalParts, progress: pct });
        },
        onProgress: (pct) => {
          setProgress(pct);
          if (pct % 25 === 0) {
            logger.debug('Upload progress', { progress: pct });
          }
        },
      });
      logger.upload('Upload complete, processing started');
      setStatus('Upload complete. Processing has started.');
      setFile(null);
      setTitle('');
      setDescription('');
      setHashtags('');
      onUploaded();
    } catch (uploadError) {
      logger.error('Upload', 'Upload failed', uploadError);
      setError(uploadError instanceof Error ? uploadError.message : 'Upload failed');
      setStatus(null);
    }
  }

  return (
    <section className="rounded-2xl border border-border-subtle bg-surface-low p-6">
      <h2 className="text-heading-md font-semibold text-text-primary">Create a video</h2>
      <p className="mt-1 text-body-sm text-text-secondary">Uploads are sent in multipart chunks and processed in the background.</p>
      <form className="mt-6 grid gap-4" onSubmit={submit}>
        <input
          accept="video/*"
          className="w-full rounded-xl border border-dashed border-border-default bg-surface-high px-3 py-2.5 text-body-sm text-text-secondary file:mr-3 file:rounded-lg file:border-0 file:bg-primary file:px-3 file:py-1.5 file:text-caption-lg file:font-semibold file:text-text-inverse"
          onChange={(event) => setFile(event.target.files?.[0] ?? null)}
          type="file"
        />
        <input
          className="w-full rounded-xl border border-border-default bg-surface-high px-3 py-2.5 text-body-sm text-text-primary placeholder:text-text-secondary focus:border-transparent focus:outline-none focus:ring-2 focus:ring-primary"
          placeholder="Title"
          required
          value={title}
          onChange={(event) => setTitle(event.target.value)}
        />
        <textarea
          className="min-h-28 w-full rounded-xl border border-border-default bg-surface-high px-3 py-2.5 text-body-sm text-text-primary placeholder:text-text-secondary focus:border-transparent focus:outline-none focus:ring-2 focus:ring-primary"
          placeholder="Description"
          value={description}
          onChange={(event) => setDescription(event.target.value)}
        />
        <input
          className="w-full rounded-xl border border-border-default bg-surface-high px-3 py-2.5 text-body-sm text-text-primary placeholder:text-text-secondary focus:border-transparent focus:outline-none focus:ring-2 focus:ring-primary"
          placeholder="hashtags, separated by spaces"
          value={hashtags}
          onChange={(event) => setHashtags(event.target.value)}
        />
        {progress > 0 && <progress className="w-full accent-primary" max="100" value={progress} />}
        {status && <p className="text-body-sm text-success">{status}</p>}
        {error && <p className="text-body-sm text-error">{error}</p>}
        <button
          className="rounded-xl bg-primary px-4 py-2.5 text-body-sm font-semibold text-text-inverse transition-colors hover:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-50"
          disabled={!file || Boolean(status?.startsWith('Uploading'))}
          type="submit"
        >
          {status?.startsWith('Uploading') ? `${progress}% uploading` : 'Upload video'}
        </button>
      </form>
    </section>
  );
}
