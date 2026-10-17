import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
} from 'react';

import { Button } from './Button';
import { Modal } from './Modal';
import {
  clampTransform,
  computeCropRect,
  coverScale,
  DEFAULT_TRANSFORM,
  MAX_ZOOM,
  MIN_ZOOM,
  type CropRect,
  type CropTransform,
  type CropViewport,
  type ImageSize,
} from './imageCrop';

/** Stage width seed before the real element is measured (also jsdom fallback). */
function defaultStage(aspect: number): CropViewport {
  const width = aspect >= 2 ? 600 : 360;
  return { width, height: Math.max(1, Math.round(width / aspect)) };
}

export interface ImageCropModalProps {
  /** Whether the dialog is open. */
  open: boolean;
  /** Source image; the dialog renders nothing without it. */
  file: File | null;
  /** Width/height ratio of the crop frame (1 = square avatar, 3 = wide banner). */
  aspect: number;
  title?: string;
  hint?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  zoomLabel?: string;
  loadingLabel?: string;
  errorLabel?: string;
  /** Draws an inscribed circle guide (avatar preview; the crop stays square). */
  circleGuide?: boolean;
  /** Disables the footer actions (e.g. while the upload runs). */
  busy?: boolean;
  busyLabel?: string;
  onCancel: () => void;
  /** Called with the confirmed source-pixel rectangle. */
  onConfirm: (rect: CropRect) => void;
}

/**
 * Reusable pan/zoom crop dialog (avatar & banner share it).
 *
 * Geometry lives in `imageCrop.ts` (pure, unit-tested); this file owns the
 * gestures: drag to pan (mouse/touch/pen), mouse wheel or pinch to zoom, a
 * zoom slider and arrow-key panning. The frame itself is the crop area —
 * everything outside is clipped by CSS, no canvas is involved here. State is
 * per picked file: the dialog mounts fresh whenever `open`/`file` change.
 */
export function ImageCropModal({ open, file, ...rest }: ImageCropModalProps) {
  if (!open || !file) return null;
  return <ImageCropDialog file={file} {...rest} />;
}

/** Inner dialog with a guaranteed file; fresh state per mount. */
function ImageCropDialog({
  file,
  aspect,
  title,
  hint,
  confirmLabel = 'Apply',
  cancelLabel = 'Cancel',
  zoomLabel = 'Zoom',
  loadingLabel,
  errorLabel,
  circleGuide = false,
  busy = false,
  busyLabel,
  onCancel,
  onConfirm,
}: Omit<ImageCropModalProps, 'open' | 'file'> & { file: File }) {
  // Decoded preview: url + intrinsic size arrive together from the loader.
  const [loaded, setLoaded] = useState<{ url: string; width: number; height: number } | null>(null);
  const [failed, setFailed] = useState(() => typeof URL.createObjectURL !== 'function');
  const [transform, setTransform] = useState<CropTransform>(DEFAULT_TRANSFORM);
  const [measuredStage, setMeasuredStage] = useState<CropViewport | null>(null);
  const stage = measuredStage ?? defaultStage(aspect);

  const stageRef = useRef<HTMLDivElement>(null);
  const pointersRef = useRef(new Map<number, { x: number; y: number }>());
  const pinchRef = useRef<{ distance: number; zoom: number } | null>(null);

  const image: ImageSize | null = useMemo(
    () => (loaded === null ? null : { width: loaded.width, height: loaded.height }),
    [loaded],
  );

  // Decode the picked file into a detached image (no React state per frame);
  // the object URL lives exactly as long as this dialog.
  useEffect(() => {
    if (typeof URL.createObjectURL !== 'function') return;
    const url = URL.createObjectURL(file);
    let cancelled = false;
    const element = new Image();
    element.onload = () => {
      if (!cancelled) {
        setLoaded({ url, width: element.naturalWidth, height: element.naturalHeight });
      }
    };
    element.onerror = () => {
      if (!cancelled) setFailed(true);
    };
    element.src = url;
    return () => {
      cancelled = true;
      URL.revokeObjectURL(url);
    };
  }, [file]);

  // CSS decides the stage size; ResizeObserver reports it (initial callback
  // included). Environments without ResizeObserver (jsdom) keep the seed.
  useEffect(() => {
    const element = stageRef.current;
    if (!element || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      const rect = element.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setMeasuredStage({ width: rect.width, height: rect.height });
      }
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  // Mouse-wheel zoom must be able to preventDefault → native non-passive listener.
  useEffect(() => {
    const element = stageRef.current;
    if (!element || !image) return;
    const handleWheel = (event: WheelEvent) => {
      event.preventDefault();
      setTransform((current) =>
        clampTransform(image, stage, {
          ...current,
          zoom: current.zoom * Math.exp(-event.deltaY * 0.0015),
        }),
      );
    };
    element.addEventListener('wheel', handleWheel, { passive: false });
    return () => element.removeEventListener('wheel', handleWheel);
  }, [image, stage]);

  const handlePointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (!image) return;
    event.currentTarget.setPointerCapture?.(event.pointerId);
    pointersRef.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (pointersRef.current.size === 2) pinchRef.current = null;
  };

  const handlePointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const pointers = pointersRef.current;
    const previous = pointers.get(event.pointerId);
    if (!previous || !image) return;
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });

    // Two pointers → pinch zoom (centred; the anchor does not drift the frame).
    if (pointers.size >= 2) {
      const [first, second] = [...pointers.values()];
      const distance = Math.hypot(first.x - second.x, first.y - second.y);
      if (!pinchRef.current) {
        pinchRef.current = { distance, zoom: transform.zoom };
        return;
      }
      if (pinchRef.current.distance > 0) {
        const zoom = pinchRef.current.zoom * (distance / pinchRef.current.distance);
        setTransform((current) => clampTransform(image, stage, { ...current, zoom }));
      }
      return;
    }

    const deltaX = event.clientX - previous.x;
    const deltaY = event.clientY - previous.y;
    setTransform((current) =>
      clampTransform(image, stage, {
        ...current,
        offsetX: current.offsetX + deltaX,
        offsetY: current.offsetY + deltaY,
      }),
    );
  };

  const handlePointerEnd = (event: PointerEvent<HTMLDivElement>) => {
    pointersRef.current.delete(event.pointerId);
    if (pointersRef.current.size < 2) {
      pinchRef.current = null;
    }
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!image) return;
    const step = event.shiftKey ? 32 : 8;
    const deltas: Record<string, [number, number]> = {
      ArrowLeft: [step, 0],
      ArrowRight: [-step, 0],
      ArrowUp: [0, step],
      ArrowDown: [0, -step],
    };
    const delta = deltas[event.key];
    if (!delta) return;
    event.preventDefault();
    setTransform((current) =>
      clampTransform(image, stage, {
        ...current,
        offsetX: current.offsetX + delta[0],
        offsetY: current.offsetY + delta[1],
      }),
    );
  };

  const handleZoomChange = (value: string) => {
    if (!image) return;
    setTransform((current) => clampTransform(image, stage, { ...current, zoom: Number(value) }));
  };

  const scale = image ? coverScale(image, stage) * transform.zoom : 1;
  const imageWidth = image ? image.width * scale : 0;
  const imageHeight = image ? image.height * scale : 0;
  const imageLeft = image ? (stage.width - imageWidth) / 2 + transform.offsetX : 0;
  const imageTop = image ? (stage.height - imageHeight) / 2 + transform.offsetY : 0;
  const imageStyle: CSSProperties = {
    width: `${imageWidth}px`,
    height: `${imageHeight}px`,
    transform: `translate(${imageLeft}px, ${imageTop}px)`,
  };
  const stageStyle = { '--image-crop-aspect': `${aspect} / 1` } as CSSProperties;

  const statusLabel = failed ? errorLabel : loaded ? undefined : loadingLabel;

  return (
    <Modal
      open
      onClose={onCancel}
      title={title}
      size={aspect >= 2 ? 'lg' : 'md'}
      closeLabel={cancelLabel}
    >
      <div className="image-crop">
        <div
          ref={stageRef}
          className="image-crop__stage"
          style={stageStyle}
          role="group"
          aria-label={hint ?? title}
          tabIndex={0}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerEnd}
          onPointerCancel={handlePointerEnd}
          onKeyDown={handleKeyDown}
        >
          {loaded && image && !failed && (
            <img
              className="image-crop__img"
              src={loaded.url}
              alt=""
              style={imageStyle}
              draggable={false}
            />
          )}
          {circleGuide && !failed && <span className="image-crop__circle" aria-hidden="true" />}
          {statusLabel && <span className="image-crop__status">{statusLabel}</span>}
        </div>

        <div className="image-crop__zoom">
          <span className="image-crop__zoom-label">{zoomLabel}</span>
          <input
            className="input-range"
            type="range"
            min={MIN_ZOOM}
            max={MAX_ZOOM}
            step={0.01}
            value={transform.zoom}
            disabled={!image || failed || busy}
            aria-label={zoomLabel}
            aria-describedby={hint ? 'image-crop-hint' : undefined}
            onChange={(event) => handleZoomChange(event.target.value)}
          />
        </div>

        {hint && (
          <p className="image-crop__hint" id="image-crop-hint">
            {hint}
          </p>
        )}

        <div className="flex justify-end gap-3 pt-4 border-t border-border-subtle">
          <Button variant="ghost" onClick={onCancel} disabled={busy}>
            {cancelLabel}
          </Button>
          <Button
            variant="primary"
            onClick={() => image && onConfirm(computeCropRect(image, stage, transform))}
            disabled={!image || failed || busy}
            loading={busy}
          >
            {busy && busyLabel ? busyLabel : confirmLabel}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
