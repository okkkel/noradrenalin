// @vitest-environment jsdom
//
// Tests the scoped view-count caller added to `core/telemetry/telemetryService.ts`
// (agent A's sole core exception). The test lives under `features/feed` because
// test files in `core/**` are outside agent A's write scope.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TelemetryService } from '../../core/telemetry/telemetryService';

vi.mock('../../core/telemetry/api', () => ({
  telemetryApi: { sendBatch: vi.fn().mockResolvedValue(undefined) },
}));

const fetchMock = vi.fn<typeof fetch>();
vi.stubGlobal('fetch', fetchMock);

/** Collects the `POST /api/videos/{id}/view` URLs of the recorded fetch calls. */
function viewCountCalls(): string[] {
  return fetchMock.mock.calls
    .map(([input]) => String(input))
    .filter((url) => url.includes('/view'));
}

function httpResponse(status: number): Response {
  return { ok: status >= 200 && status < 300, status } as unknown as Response;
}

describe('telemetry view-count flush', () => {
  beforeEach(() => {
    fetchMock.mockReset();
    fetchMock.mockResolvedValue(httpResponse(200));
    sessionStorage.clear();
    localStorage.clear();
  });

  it('posts /view once per video per session and dedupes within one flush', async () => {
    const service = new TelemetryService();
    service.track('video-1', 'view');
    service.track('video-1', 'view');
    service.track('video-2', 'view');
    service.track('video-1', 'like');

    await service.flush();

    expect(viewCountCalls()).toEqual([
      '/api/videos/video-1/view',
      '/api/videos/video-2/view',
    ]);

    // A later flush in the same session must not count video-1 again.
    service.track('video-1', 'view');
    await service.flush();

    expect(viewCountCalls()).toHaveLength(2);
  });

  it('counts new videos in later flushes', async () => {
    const service = new TelemetryService();
    service.track('video-1', 'view');
    await service.flush();

    service.track('video-2', 'view');
    await service.flush();

    expect(viewCountCalls()).toEqual([
      '/api/videos/video-1/view',
      '/api/videos/video-2/view',
    ]);
  });

  it('logs a warning and does not retry while the endpoint is pending', async () => {
    fetchMock.mockResolvedValue(httpResponse(404));
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

    const service = new TelemetryService();
    service.track('video-404', 'view');
    await service.flush();

    expect(viewCountCalls()).toHaveLength(1);
    expect(warnSpy).toHaveBeenCalled();

    // Same video again in a later flush: still exactly one attempt (no retry).
    service.track('video-404', 'view');
    await service.flush();

    expect(viewCountCalls()).toHaveLength(1);
    warnSpy.mockRestore();
  });
});
