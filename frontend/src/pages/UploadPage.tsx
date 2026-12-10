import {
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
  type FormEvent,
  type KeyboardEvent,
} from 'react';
import { useNavigate } from 'react-router-dom';
import { Button, Chip, Icon, Input, Modal, Textarea } from '../core/ui';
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

/** Category chips; values are forwarded to `POST /api/videos/upload/complete`. */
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
  { icon: 'public', labelKey: 'upload.privacy.public', value: 'public' as const },
  { icon: 'group', labelKey: 'upload.privacy.unlisted', value: 'unlisted' as const },
  { icon: 'lock', labelKey: 'upload.privacy.private', value: 'private' as const },
] as const;

const MAX_TAGS = 10;
const MAX_TAG_LENGTH = 30;

type VisibilityValue = typeof VISIBILITY_OPTIONS[number]['value'];

function TagInput({
  disabled = false,
  onChange,
  value,
}: {
  disabled?: boolean;
  value: string;
  onChange: (value: string) => void;
}) {
  const { t } = useTranslation();
  const [tags, setTags] = useState<string[]>(() =>
    value.split(',').map((tag) => tag.trim()).filter(Boolean),
  );
  const [draft, setDraft] = useState('');

  const updateTags = (nextTags: string[]) => {
    setTags(nextTags);
    onChange(nextTags.join(', '));
  };

  const commitDraft = () => {
    const candidate = draft.trim().replace(/^#+/, '').slice(0, MAX_TAG_LENGTH);
    setDraft('');
    if (!candidate || tags.length >= MAX_TAGS || tags.includes(candidate)) return;
    updateTags([...tags, candidate]);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter' || event.key === ',') {
      event.preventDefault();
      commitDraft();
    }
    if (event.key === 'Backspace' && draft === '' && tags.length > 0) {
      updateTags(tags.slice(0, -1));
    }
  };

  const removeTag = (tag: string) => {
    updateTags(tags.filter((item) => item !== tag));
  };

  return (
    <div className="flex w-full flex-col gap-2">
      <label className="field__label" htmlFor="upload-tags">
        {t('upload.field.tags')}
      </label>

      {tags.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {tags.map((tag) => (
            <Chip key={tag} onRemove={() => removeTag(tag)} removable size="sm" variant="primary">
              {tag.startsWith('#') ? tag : `#${tag}`}
            </Chip>
          ))}
        </div>
      )}

      <input
        aria-describedby="upload-tags-hint"
        className="input input--md"
        disabled={disabled || tags.length >= MAX_TAGS}
        id="upload-tags"
        maxLength={MAX_TAG_LENGTH}
        onBlur={commitDraft}
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={handleKeyDown}
        placeholder={t('upload.field.tags_placeholder')}
        type="text"
        value={draft}
      />
      <p className="text-caption-sm text-text-muted" id="upload-tags-hint">
        {t('upload.field.tags_hint', { count: tags.length })}
      </p>
    </div>
  );
}

export function UploadPage() {
  const navigate = useNavigate();
  const { t } = useTranslation();
  const replaceInputRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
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
  } = useUpload();

  useEffect(() => {
    if (!previewUrl) return;
    return () => URL.revokeObjectURL(previewUrl);
  }, [previewUrl]);

  function chooseFile(nextFile: File | undefined) {
    if (!nextFile) return;
    const validation = validateVideoFile(nextFile);
    if (!validation.valid) {
      setFileError(t(validation.errorKey ?? 'upload.error.invalid_file'));
      return;
    }
    setFileError(null);
    setPreviewUrl(URL.createObjectURL(nextFile));
    setFile(nextFile);
  }

  function removeFile() {
    setPreviewUrl(null);
    setFile(null);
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
    const hashtags = normalizeHashtags(tags.split(',').map((tag) => tag.trim()).filter(Boolean));

    try {
      await startUpload(file, {
        title: finalTitle,
        description: description.trim() || undefined,
        hashtags,
        visibility,
        allowComments: true,
        category,
        tags: tags.trim() || undefined,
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

  const submitDisabled = !file || isSubmitDisabled(phase);
  const canRetry = (phase === 'rejected' || phase === 'failed' || phase === 'error') && file !== null;
  const fieldsDisabled = isBusy || phase === 'ready';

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
    <div className="min-h-page bg-surface">
      <div className="mx-auto w-full max-w-5xl px-4 py-6 sm:px-6 lg:px-8 lg:py-10">
        <header className="mb-6 flex items-start justify-between gap-4">
          <div>
            <h1 className="font-serif text-heading-lg text-text-primary">{t('nav.upload')}</h1>
            <p className="mt-1 max-w-prose text-body-sm text-text-secondary">
              {t('upload.page.subtitle')}
            </p>
          </div>
          <button
            aria-label={t('upload.a11y.close')}
            className="icon-btn icon-btn--sm icon-btn--muted shrink-0"
            onClick={handleClose}
            type="button"
          >
            <Icon name="close" size={20} />
          </button>
        </header>

        <form
          className="grid items-start gap-6 lg:grid-cols-5"
          onSubmit={handleSubmit}
        >
          {/* Media column: drop zone or local preview. */}
          <section className="flex flex-col gap-3 lg:sticky lg:top-20 lg:col-span-2">
            {file && previewUrl ? (
              <div className="overflow-hidden rounded-xl border border-border-subtle bg-surface-container">
                <video
                  aria-label={file.name}
                  autoPlay
                  className="aspect-[3/4] w-full bg-black object-cover"
                  controls
                  loop
                  muted
                  playsInline
                  src={previewUrl}
                />
                <div className="flex items-center justify-between gap-3 border-t border-border-subtle px-4 py-3">
                  <div className="min-w-0">
                    <p className="truncate text-body-sm font-medium text-text-primary">{file.name}</p>
                    <p className="text-caption-xs text-text-muted">{formatFileSize(file.size)}</p>
                  </div>
                  <button
                    aria-label={t('upload.a11y.remove_file')}
                    className="shrink-0 rounded-md p-2 text-text-secondary transition-colors hover:bg-error/10 hover:text-error"
                    onClick={removeFile}
                    type="button"
                  >
                    <Icon name="delete" size={18} />
                  </button>
                </div>
              </div>
            ) : (
              <label
                className="group flex min-h-[340px] cursor-pointer flex-col items-center justify-center gap-5 rounded-xl border border-dashed border-border-strong/70 bg-surface-low/60 p-6 text-center transition-colors hover:border-primary/70 hover:bg-surface-low lg:min-h-[520px]"
                onDragEnter={(event) => event.preventDefault()}
                onDragLeave={() => {}}
                onDragOver={(event) => event.preventDefault()}
                onDrop={handleDrop}
              >
                <input
                  accept="video/mp4,video/webm,video/quicktime,video/x-matroska"
                  className="sr-only"
                  onChange={handleFileChange}
                  type="file"
                />
                <span className="flex h-16 w-16 items-center justify-center rounded-full bg-primary-container/80 text-primary ring-1 ring-primary/30 transition-transform group-hover:scale-105">
                  <Icon name="upload" size={30} />
                </span>
                <span className="flex flex-col gap-1.5">
                  <span className="text-title-md font-medium text-text-primary">
                    {t('upload.drop.before')}
                    <span className="text-primary underline decoration-primary/50 underline-offset-4">
                      {t('upload.drop.browse')}
                    </span>
                  </span>
                  <span className="text-caption-lg text-text-secondary">
                    {t('upload.drop.formats')}
                  </span>
                </span>
              </label>
            )}

            {file && (
              <div className="flex items-center justify-between gap-3">
                <p className="text-caption-xs text-text-muted">{t('upload.drop.formats')}</p>
                <Button
                  disabled={fieldsDisabled}
                  onClick={() => replaceInputRef.current?.click()}
                  size="sm"
                  type="button"
                  variant="secondary"
                >
                  <Icon name="swap_horiz" size={16} />
                  {t('upload.replace')}
                </Button>
                <input
                  ref={replaceInputRef}
                  accept="video/mp4,video/webm,video/quicktime,video/x-matroska"
                  className="sr-only"
                  onClick={(event) => {
                    event.currentTarget.value = '';
                  }}
                  onChange={handleFileChange}
                  type="file"
                />
              </div>
            )}

            {fileError && (
              <p className="text-body-sm text-error" role="alert">
                {fileError}
              </p>
            )}
          </section>

          {/* Metadata column. */}
          <section className="overflow-hidden rounded-xl border border-border-subtle bg-surface-low shadow-glass lg:col-span-3">
            <fieldset className="m-0 min-w-0 border-0 p-0" disabled={fieldsDisabled}>
              <div className="flex flex-col gap-6 p-5 sm:p-6">
                <div className="flex flex-col gap-4">
                  <h2 className="text-title-md font-semibold text-text-primary">
                    {t('upload.section.details')}
                  </h2>

                  <Input
                    label={t('upload.field.title')}
                    maxLength={100}
                    onChange={(event) => setTitle(event.target.value)}
                    placeholder={t('upload.field.title_placeholder')}
                    value={title}
                  />

                  <Textarea
                    label={t('upload.field.description')}
                    maxLength={2200}
                    onChange={(event) => setDescription(event.target.value)}
                    placeholder={t('upload.field.description_placeholder')}
                    rows={4}
                    value={description}
                  />

                  <TagInput onChange={setTags} value={tags} />
                </div>

                <div className="flex flex-col gap-4 border-t border-border-subtle pt-6">
                  <h2 className="text-title-md font-semibold text-text-primary">
                    {t('upload.section.discovery')}
                  </h2>

                  <div className="flex flex-col gap-2">
                    <span className="field__label">{t('upload.field.privacy')}</span>
                    <div className="grid grid-cols-3 gap-2" role="group">
                      {VISIBILITY_OPTIONS.map((item) => {
                        const selected = visibility === item.value;
                        return (
                          <button
                            aria-pressed={selected}
                            className={`flex items-center justify-center gap-2 rounded-md border px-2 py-3 text-label-md transition-colors ${
                              selected
                                ? 'border-primary/70 bg-primary/15 text-primary'
                                : 'border-border-subtle bg-surface-container text-text-secondary hover:border-border-strong hover:text-text-primary'
                            }`}
                            key={item.value}
                            onClick={() => setVisibility(item.value)}
                            type="button"
                          >
                            <Icon name={item.icon} size={18} />
                            <span>{t(item.labelKey)}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="flex flex-col gap-2">
                    <span className="field__label">{t('upload.field.category')}</span>
                    <div className="flex flex-wrap gap-2">
                      {CATEGORIES.map((item) => (
                        <Chip
                          key={item.value}
                          onClick={() => setCategory(item.value)}
                          selected={category === item.value}
                          size="sm"
                          variant="outline"
                        >
                          {t(item.labelKey)}
                        </Chip>
                      ))}
                    </div>
                  </div>
                </div>

                <UploadStatusPanel
                  canRetry={canRetry}
                  errorMessage={errorMessage}
                  onRetry={() => {
                    void retry();
                  }}
                  phase={phase}
                  progress={progress}
                  totalParts={totalParts}
                  uploadedPart={uploadedPart}
                />
              </div>
            </fieldset>

            <div className="flex items-center justify-between gap-3 border-t border-border-subtle bg-surface-container/40 px-5 py-4 sm:px-6">
              <Button onClick={handleClose} type="button" variant="ghost">
                {t('upload.cancel.discard')}
              </Button>
              <Button
                className="min-w-36"
                disabled={submitDisabled}
                loading={isBusy && phase !== 'ready'}
                type="submit"
                variant="primary"
              >
                {phase === 'ready' && <Icon name="done" size={18} />}
                {submitLabel}
              </Button>
            </div>
          </section>
        </form>
      </div>

      {/* Close Confirmation Modal */}
      <Modal
        open={showCloseConfirm}
        onClose={() => setShowCloseConfirm(false)}
        title={t('upload.cancel.title')}
        size="sm"
      >
        <p className="text-body-md text-text-secondary">{t('upload.cancel.body')}</p>
        <div className="mt-6 flex justify-end gap-3">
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
