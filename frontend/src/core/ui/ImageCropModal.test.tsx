// @vitest-environment jsdom
/**
 * Interaction tests of the crop dialog with a stubbed image loader:
 * confirm returns the source-pixel rect (also after zooming), cancel closes,
 * a failed decode disables the confirm button. jsdom has no ResizeObserver,
 * so the dialog falls back to its seed stage size.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

import { ImageCropModal, type ImageCropModalProps } from './ImageCropModal';

afterEach(cleanup);

/** Loader stub: reports a fixed 1200×800 image, calls onload asynchronously. */
class MockImage {
  static fail = false;
  naturalWidth = 1200;
  naturalHeight = 800;
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  srcValue = '';

  set src(value: string) {
    this.srcValue = value;
    queueMicrotask(() => {
      if (MockImage.fail) {
        this.onerror?.();
      } else {
        this.onload?.();
      }
    });
  }
}

const originalCreateObjectURL = URL.createObjectURL;
const originalRevokeObjectURL = URL.revokeObjectURL;

function renderModal(overrides: Partial<ImageCropModalProps> = {}) {
  const onConfirm = vi.fn();
  const onCancel = vi.fn();
  render(
    <ImageCropModal
      open
      file={new File(['x'], 'photo.png', { type: 'image/png' })}
      aspect={1}
      title="Crop profile picture"
      confirmLabel="Apply"
      cancelLabel="Cancel"
      zoomLabel="Zoom"
      loadingLabel="Loading…"
      errorLabel="This image could not be read."
      circleGuide
      onConfirm={onConfirm}
      onCancel={onCancel}
      {...overrides}
    />,
  );
  return { onConfirm, onCancel };
}

describe('ImageCropModal', () => {
  beforeEach(() => {
    MockImage.fail = false;
    vi.stubGlobal('Image', MockImage);
    Object.defineProperty(URL, 'createObjectURL', {
      configurable: true,
      writable: true,
      value: vi.fn(() => 'blob:mock'),
    });
    Object.defineProperty(URL, 'revokeObjectURL', {
      configurable: true,
      writable: true,
      value: vi.fn(),
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    if (originalCreateObjectURL) {
      URL.createObjectURL = originalCreateObjectURL;
    } else {
      Reflect.deleteProperty(URL, 'createObjectURL');
    }
    if (originalRevokeObjectURL) {
      URL.revokeObjectURL = originalRevokeObjectURL;
    } else {
      Reflect.deleteProperty(URL, 'revokeObjectURL');
    }
  });

  it('returns the centred square of the loaded image on confirm', async () => {
    const { onConfirm } = renderModal();

    expect(screen.getByText('Crop profile picture')).toBeTruthy();
    const confirm = screen.getByRole('button', { name: 'Apply' });
    await waitFor(() => expect(confirm.hasAttribute('disabled')).toBe(false));

    fireEvent.click(confirm);

    // 1200×800 into the 360×360 seed stage: 800×800 square at x = 200.
    expect(onConfirm).toHaveBeenCalledWith({ x: 200, y: 0, width: 800, height: 800 });
  });

  it('applies the zoom slider before computing the crop rect', async () => {
    const { onConfirm } = renderModal();

    const confirm = screen.getByRole('button', { name: 'Apply' });
    await waitFor(() => expect(confirm.hasAttribute('disabled')).toBe(false));

    fireEvent.change(screen.getByRole('slider', { name: 'Zoom' }), { target: { value: '2' } });
    fireEvent.click(confirm);

    expect(onConfirm).toHaveBeenCalledWith({ x: 400, y: 200, width: 400, height: 400 });
  });

  it('renders nothing while closed', () => {
    render(
      <ImageCropModal open={false} file={null} aspect={1} onConfirm={vi.fn()} onCancel={vi.fn()} />,
    );
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('calls onCancel from the footer button', async () => {
    const { onCancel } = renderModal();

    expect(await screen.findByText('Crop profile picture')).toBeTruthy();
    // The header X shares the label ("Cancel" = closeLabel); click the footer one.
    const cancelButtons = screen.getAllByRole('button', { name: 'Cancel' });
    fireEvent.click(cancelButtons[cancelButtons.length - 1]);

    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it('shows the error label and disables confirm when decoding fails', async () => {
    MockImage.fail = true;
    renderModal();

    expect(await screen.findByText('This image could not be read.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Apply' }).hasAttribute('disabled')).toBe(true);
  });
});
