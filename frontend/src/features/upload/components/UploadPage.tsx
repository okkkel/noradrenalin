import { useState, type ChangeEvent, type DragEvent, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { Button, Input, Textarea, Chip, Modal } from '../../../core/ui';
import { useUpload } from '../hooks/useUpload';
import { uploadService } from '../api/uploadService';
import { formatFileSize } from '../../../core/utils/format';

const CATEGORIES = ['Pets', 'Tech', 'Food', 'Skate', 'Music', 'DIY', 'Style', 'Travel', 'Comedy', 'Gaming'];

const VISIBILITY_OPTIONS = [
  { label: 'Public', value: 'public' as const },
  { label: 'Friends Only', value: 'unlisted' as const },
  { label: 'Private', value: 'private' as const },
] as const;

type VisibilityLabel = typeof VISIBILITY_OPTIONS[number]['label'];

function TagInput({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const [tags, setTags] = useState<string[]>(() =>
    value.split(',').map((t) => t.trim()).filter(Boolean)
  );

  const handleTagChange = (newValue: string) => {
    onChange(newValue);
    setTags(newValue.split(',').map((t) => t.trim()).filter(Boolean));
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' || e.key === ',') {
      e.preventDefault();
      const newTag = e.currentTarget.value.trim();
      if (newTag) {
        const currentTags = tags;
        if (!currentTags.includes(newTag)) {
          setTags([...currentTags, newTag]);
          onChange([...currentTags, newTag].join(', '));
        }
        e.currentTarget.value = '';
      }
    }
  };

  const removeTag = (tag: string) => {
    const newTags = tags.filter((t) => t !== tag);
    setTags(newTags);
    onChange(newTags.join(', '));
  };

  return (
    <div className="w-full">
      <div className="flex flex-wrap gap-2 mb-2">
        {tags.map((tag) => (
          <Chip
            key={tag}
            variant="primary"
            size="sm"
            removable
            onRemove={() => removeTag(tag)}
          >
            {tag.startsWith('#') ? tag : `#${tag}`}
          </Chip>
        ))}
        <input
          type="text"
          placeholder="Add tags (press Enter or comma)"
          onChange={(e) => handleTagChange(e.target.value)}
          onKeyDown={handleKeyDown}
          className="flex-1 min-w-tag-input px-3 py-2 text-body-sm text-text-primary bg-surface-high border border-border-default rounded-xl focus:outline-none focus:ring-2 focus:ring-primary focus:border-transparent placeholder:text-text-secondary"
          aria-label="Tags"
        />
      </div>
      <p className="text-caption-sm text-text-secondary">{tags.length}/10 tags • max 30 chars each</p>
    </div>
  );
}

export function UploadPage() {
  const navigate = useNavigate();
  const [file, setFile] = useState<File | null>(null);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [tags, setTags] = useState('');
  const [visibility, setVisibility] = useState<VisibilityLabel>(VISIBILITY_OPTIONS[0].label);
  const [category, setCategory] = useState(CATEGORIES[0]);
  const [showCloseConfirm, setShowCloseConfirm] = useState(false);

  const {
    status,
    progress,
    error,
    isUploading,
    startUpload,
    cancelUpload,
    reset,
  } = useUpload();

  function chooseFile(nextFile: File | undefined) {
    if (!nextFile) return;
    const validation = uploadService.validateFile(nextFile);
    if (!validation.valid) {
      alert(validation.error);
      return;
    }
    setFile(nextFile);
  }

  function handleFileChange(event: ChangeEvent<HTMLInputElement>) {
    chooseFile(event.target.files?.[0]);
  }

  function handleDrop(event: DragEvent<HTMLLabelElement>) {
    event.preventDefault();
    chooseFile(event.dataTransfer.files[0]);
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!file) {
      alert('Choose a video file first.');
      return;
    }

    const finalTitle = title.trim() || uploadService.generateTitle(file.name);
    const hashtags = uploadService.normalizeHashtags(tags.split(',').map((t) => t.trim()).filter(Boolean));
    const visibilityValue = VISIBILITY_OPTIONS.find((v) => v.label === visibility)?.value || 'public';

    try {
      await startUpload(file, {
        title: finalTitle,
        description: description.trim() || undefined,
        hashtags,
        visibility: visibilityValue,
        allowComments: true,
      });
    } catch {
      // Error is handled by the hook
    }
  }

  const handleClose = () => {
    if (isUploading) {
      setShowCloseConfirm(true);
    } else {
      navigate('/for-you');
    }
  };

  const handleConfirmClose = () => {
    cancelUpload();
    setShowCloseConfirm(false);
    navigate('/for-you');
  };

  const getStatusMessage = () => {
    switch (status) {
      case 'preparing':
        return 'Preparing upload session…';
      case 'uploading':
        if (progress.uploadedPart && progress.totalParts) {
          return `Uploading part ${progress.uploadedPart} of ${progress.totalParts} · ${progress.progress}%`;
        }
        return 'Uploading…';
      case 'processing':
        return 'Upload complete. Video is being processed by the server. This may take a few minutes…';
      case 'published':
        return 'Your video has been published! ✓';
      case 'error':
        return 'Upload failed.';
      default:
        return '';
    }
  };

  const isSubmitDisabled = ['preparing', 'uploading', 'processing', 'published'].includes(status);

  return (
    <div className="relative min-h-page bg-surface overflow-hidden">
      {/* Background feed preview */}
      <div className="absolute inset-0 opacity-40 blur-sm pointer-events-none" aria-hidden="true">
        <div className="grid h-full grid-cols-12 gap-6 p-6">
          <div className="col-span-8 aspect-video rounded-xl bg-surface-high" />
          <div className="col-span-4 space-y-4">
            <div className="aspect-card rounded-xl bg-surface-high" />
            <div className="aspect-card rounded-xl bg-surface-high" />
            <div className="aspect-card rounded-xl bg-surface-high" />
          </div>
        </div>
      </div>

      {/* Scrim */}
      <div className="absolute inset-0 bg-black/70 backdrop-blur-sm" />

      {/* Upload Modal */}
      <div className="relative z-10 flex min-h-page items-center justify-center p-4">
        <form className="w-full max-w-md" onSubmit={handleSubmit}>
          <div className="bg-surface-low border border-border-subtle rounded-2xl p-6 shadow-glass-lg">
            <div className="flex items-center justify-between mb-6">
              <h1 className="text-heading-md text-text-primary font-semibold">Upload</h1>
              <button
                type="button"
                onClick={handleClose}
                className="p-2 rounded-lg text-text-secondary hover:text-text-primary hover:bg-surface-hover transition-colors"
                aria-label="Close upload"
              >
                <span className="material-symbols-outlined">close</span>
              </button>
            </div>

            {/* Drop Zone */}
            <label
              className={`relative flex flex-col items-center justify-center gap-3 rounded-xl border-2 border-dashed p-8 transition-colors cursor-pointer ${
                file ? 'border-transparent bg-surface-high' : 'border-border-default hover:border-primary/50'
              }`}
              onDragEnter={(event) => { event.preventDefault(); }}
              onDragLeave={() => {}}
              onDragOver={(event) => event.preventDefault()}
              onDrop={handleDrop}
            >
              <input accept="video/mp4,video/webm,video/quicktime,video/x-matroska" onChange={handleFileChange} type="file" className="absolute inset-0 opacity-0" />
              <span className="material-symbols-outlined text-5xl text-primary">cloud_upload</span>
              <span className="text-body-md text-text-primary text-center">
                {file ? file.name : <>Drop your video here, or <em className="underline decoration-primary">browse files</em></>}
              </span>
              <span className="text-caption-sm text-text-secondary">MP4, WebM, MOV, MKV · up to 4K · 3GB max</span>
              {file && (
                <div className="w-full flex items-center justify-between gap-4 p-3 bg-surface bg-surface-high rounded-lg">
                  <div className="flex items-center gap-3 min-w-0">
                    <span className="material-symbols-outlined text-primary flex-shrink-0">video_file</span>
                    <div className="min-w-0">
                      <p className="text-body-sm text-text-primary truncate">{file.name}</p>
                      <p className="text-caption-sm text-text-secondary">{formatFileSize(file.size)}</p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setFile(null)}
                    className="p-1.5 rounded-lg text-text-secondary hover:text-error hover:bg-error/10 transition-colors flex-shrink-0"
                    aria-label="Remove file"
                  >
                    <span className="material-symbols-outlined">close</span>
                  </button>
                </div>
              )}
            </label>

            {/* Title */}
            <Input
              label="Title"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Add a title…"
              maxLength={100}
              hint={`${title.length} / 100`}
              className="mb-4"
            />

            {/* Description */}
            <Textarea
              label="Description"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Describe your video…"
              rows={4}
              maxLength={2200}
              hint={`${description.length} / 2200`}
              className="mb-4"
            />

            {/* Tags */}
            <div className="mb-4">
              <label className="block text-caption-lg text-text-secondary mb-1.5 font-medium">Tags</label>
              <TagInput value={tags} onChange={setTags} />
            </div>

            {/* Privacy */}
            <div className="mb-4">
              <label className="block text-caption-lg text-text-secondary mb-3 font-medium">Privacy</label>
              <div className="grid grid-cols-3 gap-2">
                {VISIBILITY_OPTIONS.map((item) => (
                  <button
                    key={item.label}
                    type="button"
                    onClick={() => setVisibility(item.label)}
                    className={`px-3 py-2.5 text-body-sm font-medium rounded-xl transition-colors ${
                      visibility === item.label
                        ? 'bg-primary text-text-inverse border-primary'
                        : 'bg-surface-high text-text-secondary border border-border-default hover:border-border-strong hover:text-text-primary'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Category */}
            <div className="mb-6">
              <label className="block text-caption-lg text-text-secondary mb-3 font-medium">Category</label>
              <div className="flex flex-wrap gap-2">
                {CATEGORIES.map((item) => (
                  <Chip
                    key={item}
                    variant={category === item ? 'primary' : 'outline'}
                    size="sm"
                    onClick={() => setCategory(item)}
                  >
                    {item}
                  </Chip>
                ))}
              </div>
            </div>

            {/* Status */}
            {status !== 'idle' && (
              <div className="mb-4 flex items-center gap-3 p-3 bg-surface-high rounded-xl" role="status" aria-live="polite">
                {status === 'processing' && <span className="material-symbols-outlined text-primary animate-spin">progress_activity</span>}
                <span className="text-body-sm text-text-primary">{getStatusMessage()}</span>
              </div>
            )}

            {error && <p className="mb-4 text-body-sm text-error" role="alert">{error}</p>}

            {['preparing', 'uploading'].includes(status) && (
              <progress className="w-full h-1.5 mb-4 appearance-none bg-surface-high rounded-full" value={progress.progress} max="100" aria-label="Upload progress" />
            )}

            <div className="flex gap-3 pt-4 border-t border-border-subtle">
              <Button
                type="button"
                variant="ghost"
                onClick={() => reset()}
                disabled={status === 'processing' || status === 'published'}
                className="flex-1"
              >
                Save draft
              </Button>
              <Button
                type="submit"
                variant="primary"
                loading={isSubmitDisabled}
                disabled={isSubmitDisabled}
                className="flex-1"
              >
                {status === 'preparing' && <span className="material-symbols-outlined">progress_activity</span>}
                {status === 'uploading' && <span className="material-symbols-outlined">progress_activity</span>}
                {status === 'processing' && <span className="material-symbols-outlined">progress_activity</span>}
                {status === 'published' && <span className="material-symbols-outlined">done</span>}
                {status === 'preparing' ? 'Preparing…' : status === 'uploading' ? 'Uploading…' : status === 'processing' ? 'Processing…' : status === 'published' ? 'Published' : 'Publish'}
              </Button>
            </div>
          </div>
        </form>
      </div>

      {/* Close Confirmation Modal */}
      <Modal
        open={showCloseConfirm}
        onClose={() => setShowCloseConfirm(false)}
        title="Cancel upload?"
        size="sm"
      >
        <p className="text-body-md text-text-secondary mb-6">Your upload progress will be lost. Are you sure you want to leave?</p>
        <div className="flex justify-end gap-3">
          <Button variant="ghost" onClick={() => setShowCloseConfirm(false)}>
            Stay
          </Button>
          <Button variant="danger" onClick={handleConfirmClose}>
            Leave
          </Button>
        </div>
      </Modal>
    </div>
  );
}