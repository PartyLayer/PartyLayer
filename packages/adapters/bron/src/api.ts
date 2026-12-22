/**
 * Bron API Client
 * 
 * Typed client for Bron enterprise wallet API endpoints.
 * 
 * References:
 * - Bron developer portal: https://developer.bron.org/
 */

import type { PartyId } from '@partylayer/core';
import { toPartyId } from '@partylayer/core';

/**
 * Bron API configuration
 */
export interface BronApiConfig {
  /** Base API URL */
  baseUrl: string;
  /** Access token getter */
  getAccessToken: () => Promise<string | null>;
}

/**
 * Session/Party mapping
 */
export interface BronSession {
  sessionId: string;
  partyId: PartyId;
  expiresAt?: number;
}

/**
 * Signature request
 */
export interface BronSignRequest {
  message?: string;
  transaction?: unknown;
  sessionId: string;
}

/**
 * Signature response
 */
export interface BronSignResponse {
  requestId: string;
  status: 'pending' | 'approved' | 'denied';
  signature?: string;
  transactionHash?: string;
}

/**
 * Request status
 */
export interface BronRequestStatus {
  requestId: string;
  status: 'pending' | 'approved' | 'denied' | 'expired';
  signature?: string;
  transactionHash?: string;
  error?: {
    code: string;
    message: string;
  };
}

/** A non-ok answer from the status endpoint, with its HTTP status. */
class BronStatusHttpError extends Error {
  constructor(message: string, readonly status: number, readonly retryAfterMs?: number) {
    super(message);
    this.name = 'BronStatusHttpError';
  }
}

/** The status request was never answered: fetch itself rejected (offline, DNS, CORS). */
class BronStatusNetworkError extends Error {
  constructor(cause: unknown) {
    super(`Failed to get request status: ${cause instanceof Error ? cause.message : String(cause)}`, { cause });
    this.name = 'BronStatusNetworkError';
  }
}

/**
 * A status read worth repeating: a rate limit (429), a server error (5xx) or
 * a request that never got an answer. Any other 4xx, and any other error (a
 * failing token getter, a bug), is final.
 */
function transientStatusError(error: unknown): boolean {
  if (error instanceof BronStatusHttpError) return error.status === 429 || error.status >= 500;
  return error instanceof BronStatusNetworkError;
}

/**
 * Bron API client
 */
export class BronApiClient {
  private config: BronApiConfig;

  constructor(config: BronApiConfig) {
    this.config = config;
  }

  /**
   * Create authenticated request headers
   */
  private async getHeaders(): Promise<HeadersInit> {
    const token = await this.config.getAccessToken();
    if (!token) {
      throw new Error('No access token available');
    }

    return {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json',
    };
  }

  /**
   * Create session / get party mapping
   */
  async createSession(): Promise<BronSession> {
    const headers = await this.getHeaders();
    const response = await fetch(`${this.config.baseUrl}/sessions`, {
      method: 'POST',
      headers,
    });

    if (!response.ok) {
      const error = await response.text();
      throw new Error(`Failed to create session: ${error}`);
    }

    const data = (await response.json()) as {
      sessionId: string;
      partyId: string;
      expiresAt?: number;
    };

    return {
      sessionId: data.sessionId,
      partyId: toPartyId(data.partyId),
      expiresAt: data.expiresAt,
    };
  }

  /**
   * Request signature
   */
  async requestSignature(request: BronSignRequest): Promise<BronSignResponse> {
    const headers = await this.getHeaders();
    const response = await fetch(`${this.config.baseUrl}/signatures`, {
      method: 'POST',
      headers,
      body: JSON.stringify(request),
    });

    if (!response.ok) {
      const error = await response.text();
      throw new Error(`Failed to request signature: ${error}`);
    }

    const data = (await response.json()) as {
      requestId: string;
      status: string;
      signature?: string;
      transactionHash?: string;
    };

    return {
      requestId: data.requestId,
      status: data.status as 'pending' | 'approved' | 'denied',
      signature: data.signature,
      transactionHash: data.transactionHash,
    };
  }

  /**
   * Get request status
   */
  async getRequestStatus(requestId: string): Promise<BronRequestStatus> {
    const headers = await this.getHeaders();
    const url = `${this.config.baseUrl}/signatures/${requestId}`;
    let response: Response;
    try {
      response = await fetch(url, { method: 'GET', headers });
    } catch (error) {
      // Only the request itself failing is worth repeating, not a bug around it.
      throw new BronStatusNetworkError(error);
    }

    if (!response.ok) {
      const error = await response.text();
      // The status stays in the message and on the error: polling repeats a
      // 429 or a 5xx, and stops at any other refusal.
      const retryAfter = response.headers?.get('Retry-After')?.trim();
      throw new BronStatusHttpError(
        `Failed to get request status with HTTP ${response.status}: ${error}`,
        response.status,
        retryAfter && /^\d+$/.test(retryAfter) ? Number(retryAfter) * 1000 : undefined,
      );
    }

    const data = (await response.json()) as {
      requestId: string;
      status: string;
      signature?: string;
      transactionHash?: string;
      error?: {
        code: string;
        message: string;
      };
    };

    return {
      requestId: data.requestId,
      status: data.status as 'pending' | 'approved' | 'denied' | 'expired',
      signature: data.signature,
      transactionHash: data.transactionHash,
      error: data.error,
    };
  }

  /**
   * Proxy a Canton Ledger API request through the Bron remote signer.
   *
   * Bron acts as an authenticated HTTP proxy — it forwards the request
   * to the Canton Ledger API on behalf of the connected party and returns
   * the raw JSON response.
   */
  async proxyLedgerApi(request: {
    requestMethod: string;
    resource: string;
    body?: string;
    /** JSON-serialized query parameters, in the same string form as `body`. */
    query?: string;
    /** JSON-serialized path parameters, in the same string form as `body`. */
    path?: string;
    sessionId: string;
  }): Promise<{ response: string }> {
    const headers = await this.getHeaders();
    const response = await fetch(`${this.config.baseUrl}/ledger-proxy`, {
      method: 'POST',
      headers,
      body: JSON.stringify(request),
    });

    if (!response.ok) {
      const error = await response.text();
      // The status stays in the message: an HTTP 429 is the proxy rate
      // limiting reads, which the SDK reports as RATE_LIMITED.
      throw new Error(`Ledger API proxy failed with HTTP ${response.status}: ${error}`);
    }

    const data = (await response.json()) as { response: string };
    return { response: data.response };
  }

  /**
   * Poll request status until complete. A rate limited (429), failed (5xx) or
   * unanswered status read is repeated until the deadline, waiting at least
   * `intervalMs`, or the endpoint's Retry-After when longer; any other
   * refusal ends the poll at once.
   */
  async pollRequestStatus(
    requestId: string,
    timeoutMs: number = 60000,
    intervalMs: number = 2000
  ): Promise<BronRequestStatus> {
    const startTime = Date.now();

    let lastError: unknown;
    while (Date.now() - startTime < timeoutMs) {
      let waitMs = intervalMs;
      try {
        const status = await this.getRequestStatus(requestId);

        if (status.status === 'approved' || status.status === 'denied' || status.status === 'expired') {
          return status;
        }
      } catch (error) {
        if (!transientStatusError(error)) throw error;
        lastError = error;
        if (error instanceof BronStatusHttpError && error.retryAfterMs !== undefined) {
          waitMs = Math.max(intervalMs, error.retryAfterMs);
        }
      }

      // Wait before next poll, never past the deadline
      const remainingMs = timeoutMs - (Date.now() - startTime);
      if (remainingMs <= 0) break;
      await new Promise((resolve) => setTimeout(resolve, Math.min(waitMs, remainingMs)));
    }

    // The deadline passed: keep the last refusal, so a run of 429s or 5xx is not reported as plain slowness.
    throw lastError instanceof Error
      ? new Error(`Polling timeout; last status read failed: ${lastError.message}`, { cause: lastError })
      : new Error('Polling timeout');
  }
}
