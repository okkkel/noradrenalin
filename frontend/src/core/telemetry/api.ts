import type { TelemetryBatch } from '../types';
import { apiClient } from '../api-client';

/** API client for telemetry endpoints. */
export const telemetryApi = {
  /**
   * Sends a buffered telemetry batch to the backend.
   *
   * The backend accepts the batch fire-and-forget style - it processes what it can
   * and returns a count of accepted events. Errors are logged server-side but
   * don't fail the request.
   *
   * @param batch - Array of telemetry events to send.
   */
  async sendBatch(batch: TelemetryBatch): Promise<void> {
    await apiClient.post('/api/telemetry/batch', batch);
  },
};
