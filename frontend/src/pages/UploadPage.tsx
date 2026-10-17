import { useState, type ChangeEvent, type DragEvent, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { Button, Input, Textarea, Chip, Modal } from '../core/ui';
import { UploadStatusPanel } from '../features/upload/components/UploadStatusPanel';
import {
  defaultTitleFromFilename,
  normalizeHashtags,
  validateVideoFile,
} from '../features/upload/fileUtils';
import { useUpload } from '../features/upload/useUpload';
import { isSubmitDisabled } from '../features/upload/uploadStatus';
import { useTranslation } from '../core/i18n';
import { formatFileSize } from '../core/utils/format';

/** Category chips; the backend does not receive a category yet. */
const CATEGORIES = [
  { value: 'pets', labelKey: 'upload.category.pets' },
  { value: 'tech', labelKey: 'upload.category.tech' },
  { value: 'food', labelKey: 'upload.category.food' },
  { value: 'skate', labelKey: 'upload.category.skate' },
  { value: 'music', labelKey: 'upload.category.music' },
  { value: 'diy', labelKey: 'upload.category.diy' },
  { value: 'style', labelKey: 'upload.category.style' },
  { value: 'travel', labelKey: 'upload.category.travel' },
  { value: 'comedy', labelKey: 'upload.category.comedy' },
  { value: 'gaming', labelKey: 'upload.category.gaming' },
] as const;

const VISIBILITY_OPTIONS = [
  { labelKey: 'upload.privacy.public', value: 'public' as const },
  { labelKey: 'upload.privacy.unlisted', value: 'unlisted' as const },
  { labelKey: 'upload.privacy.private', value: 'private' as const },
] as const;

type VisibilityValue = typeof VISIBILITY_OPTIONS[number]['value'];

function TagInput({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const { t } = useTranslation();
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
          placeholder={t('upload.field.tags_placeholder')}
          onChange={(e) => handleTagChange(e.target.value)}
          onKeyDown={handleKeyDown}
          className="flex-1 min-w-tag-input px-3 py-2 text-body-sm text-text-primary bg-surface-high border border-border-default rounded-xl focus:outline-none focus:ring-2 focus:ring-primary focus:border-transparent placeholder:text-text-secondary"
          aria-label={t('upload.field.tags')}
        />
      </div>
      <p className="text-caption-sm text-text-secondary">
        {t('upload.field.tags_hint', { count: tags.length })}
      </p>
    </div>
  );
}

export function UploadPage() {
  const navigate = useNavigate();
  const { t } = useTranslation();
  const [file, setFile] = useState<File | null>(null);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [tags, setTags] = useState('');
  const [visibility, setVisibility] = useState<VisibilityValue>(VISIBILITY_OPTIONS[0].value);
  const [category, setCategory] = useState<string>(CATEGORIES[0].value);
  const [showCloseConfirm, setShowCloseConfirm] = useState(false);
  const [fileError, setFileError] = useState<string | null>(null);

  const {
    phase,
    progress,
    uploadedPart,
    totalParts,
    errorMessage,
    isBusy,
    startUpload,
    retry,
    cancel,
    reset,
  } = useUpload();

  function chooseFile(nextFile: File | undefined) {
    if (!nextFile) return;
    const validation = validateVideoFile(nextFile);
    if (!validation.valid) {
      setFileError(t(validation.errorKey ?? 'upload.error.invalid_file'));
      return;
    }
    setFileError(null);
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
      setFileError(t('upload.error.no_file'));
      return;
    }

    const finalTitle = title.trim() || defaultTitleFromFilename(file.name);
    const hashtags = normalizeHashtags(tags.split(',').map((t) => t.trim()).filter(Boolean));

    try {
      await startUpload(file, {
        title: finalTitle,
        description: description.trim() || undefined,
        hashtags,
        visibility,
        allowComments: true,
      });
    } catch {
      // Failures are surfaced through the hook state.
    }
  }

  const handleClose = () => {
    if (isBusy) {
      setShowCloseConfirm(true);
    } else {
      navigate('/for-you');
    }
  };

  const handleConfirmClose = () => {
    cancel();
    setShowCloseConfirm(false);
    navigate('/for-you');
  };

  const submitDisabled = isSubmitDisabled(phase);
  const canRetry = (phase === 'rejected' || phase === 'failed' || phase === 'error') && file !== null;

  const submitLabel =
    phase === 'preparing'
      ? t('upload.submit.preparing')
      : phase === 'uploading'
        ? t('upload.status.uploading')
        : phase === 'queued' || phase === 'processing'
          ? t('upload.submit.processing')
          : phase === 'ready'
            ? t('upload.submit.published')
            : t('upload.submit.publish');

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
              <h1 className="text-heading-md text-text-primary font-semibold">{t('nav.upload')}</h1>
              <button
                type="button"
                onClick={handleClose}
                className="p-2 rounded-lg text-text-secondary hover:text-text-primary hover:bg-surface-hover transition-colors"
                aria-label={t('upload.a11y.close')}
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
                {file ? file.name : (
                  <>
                    {t('upload.drop.before')}
                    <em className="underline decoration-primary">{t('upload.drop.browse')}</em>
                  </>
                )}
              </span>
              <span className="text-caption-sm text-text-secondary">{t('upload.drop.formats')}</span>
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
                    aria-label={t('upload.a11y.remove_file')}
                  >
                    <span className="material-symbols-outlined">close</span>
                  </button>
                </div>
              )}
            </label>

            {fileError && (
              <p className="mt-2 text-body-sm text-error" role="alert">
                {fileError}
              </p>
            )}

            {/* Title */}
            <Input
              label={t('upload.field.title')}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={t('upload.field.title_placeholder')}
              maxLength={100}
              hint={`${title.length} / 100`}
              className="mb-4"
            />

            {/* Description */}
            <Textarea
              label={t('upload.field.description')}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder={t('upload.field.description_placeholder')}
              rows={4}
              maxLength={2200}
              hint={`${description.length} / 2200`}
              className="mb-4"
            />

            {/* Tags */}
            <div className="mb-4">
              <label className="block text-caption-lg text-text-secondary mb-1.5 font-medium">
                {t('upload.field.tags')}
              </label>
              <TagInput value={tags} onChange={setTags} />
            </div>

            {/* Privacy */}
            <div className="mb-4">
              <label className="block text-caption-lg text-text-secondary mb-3 font-medium">
                {t('upload.field.privacy')}
              </label>
              <div className="grid grid-cols-3 gap-2">
                {VISIBILITY_OPTIONS.map((item) => (
                  <button
                    key={item.value}
                    type="button"
                    onClick={() => setVisibility(item.value)}
                    className={`px-3 py-2.5 text-body-sm font-medium rounded-xl transition-colors ${
                      visibility === item.value
                        ? 'bg-primary text-text-inverse border-primary'
                        : 'bg-surface-high text-text-secondary border border-border-default hover:border-border-strong hover:text-text-primary'
                    }`}
                  >
                    {t(item.labelKey)}
                  </button>
                ))}
              </div>
            </div>

            {/* Category */}
            <div className="mb-6">
              <label className="block text-caption-lg text-text-secondary mb-3 font-medium">
                {t('upload.field.category')}
              </label>
              <div className="flex flex-wrap gap-2">
                {CATEGORIES.map((item) => (
                  <Chip
                    key={item.value}
                    variant={category === item.value ? 'primary' : 'outline'}
                    size="sm"
                    onClick={() => setCategory(item.value)}
                  >
                    {t(item.labelKey)}
                  </Chip>
                ))}
              </div>
            </div>

            {/* Live job status (SSE) */}
            <UploadStatusPanel
              phase={phase}
              progress={progress}
              uploadedPart={uploadedPart}
              totalParts={totalParts}
              errorMessage={errorMessage}
              canRetry={canRetry}
              onRetry={() => { void retry(); }}
            />

            <div className="flex gap-3 pt-4 border-t border-border-subtle">
              <Button
                type="button"
                variant="ghost"
                onClick={() => reset()}
                disabled={isBusy || phase === 'ready'}
                className="flex-1"
              >
                {t('upload.save_draft')}
              </Button>
              <Button
                type="submit"
                variant="primary"
                loading={submitDisabled && phase !== 'ready' && phase !== 'rejected' && phase !== 'failed'}
                disabled={submitDisabled}
                className="flex-1"
              >
                {phase === 'ready' && <span className="material-symbols-outlined">done</span>}
                {submitLabel}
              </Button>
            </div>
          </div>
        </form>
      </div>

      {/* Close Confirmation Modal */}
      <Modal
        open={showCloseConfirm}
        onClose={() => setShowCloseConfirm(false)}
        title={t('upload.cancel.title')}
        size="sm"
      >
        <p className="text-body-md text-text-secondary mb-6">{t('upload.cancel.body')}</p>
        <div className="flex justify-end gap-3">
          <Button variant="ghost" onClick={() => setShowCloseConfirm(false)}>
            {t('upload.cancel.stay')}
          </Button>
          <Button variant="danger" onClick={handleConfirmClose}>
            {t('upload.cancel.leave')}
          </Button>
        </div>
      </Modal>
    </div>
  );
}
