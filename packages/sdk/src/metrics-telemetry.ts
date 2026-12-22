/**
 * Metrics Telemetry Adapter
 * 
 * A privacy-safe telemetry adapter that collects metrics for
 * ecosystem health monitoring and usage reporting.
 * 
 * Features:
 * - Opt-in by default (disabled unless explicitly enabled)
 * - Privacy-safe payloads (no PII, hashed identifiers)
 * - Batched sending to reduce network overhead
 * - Configurable sampling rate
 * - Automatic flush on interval or batch size
 * 
 * @since 0.3.0
 */

import type { TelemetryAdapter } from '@partylayer/core';
import {
  createMetricsPayload,
  hashForPrivacy,
} from '@partylayer/core';
import type { TelemetryConfig } from './config';

/** SDK Version - should match package.json */
const SDK_VERSION = '0.3.0';

/**
 * Metrics Telemetry Adapter
 * 
 * Implements TelemetryAdapter interface with metrics-specific functionality.
 */
export class MetricsTelemetryAdapter implements TelemetryAdapter {
  private config: TelemetryConfig;
  private metrics: Map<string, number> = new Map();
  /**
   * Metric changes since the last delivered flush. The payload carries the
   * totals in `metrics`, so a count is enough: memory stays constant however
   * long the endpoint refuses.
   */
  private pending = 0;
  private flushTimer: ReturnType<typeof setInterval> | null = null;
  private appIdHash: string | null = null;
  private originHash: string | null = null;
  private initialized = false;
  private initializing: Promise<void> | null = null;
  /** The flush in flight: a second flush waits for it instead of posting the same totals again. */
  private flushing: Promise<void> | null = null;
  private destroyed = false;
  
  constructor(config: TelemetryConfig) {
    this.config = {
      enabled: config.enabled ?? false,
      endpoint: config.endpoint,
      sampleRate: config.sampleRate ?? 1.0,
      appId: config.appId,
      includeOrigin: config.includeOrigin ?? false,
      batchSize: config.batchSize ?? 10,
      flushIntervalMs: config.flushIntervalMs ?? 30000,
      network: config.network,
    };
    
    // Initialize async hashing
    this.initialize();
  }
  
  /**
   * Initialize async components (hashing). Runs once: a flush during the
   * first run waits for it instead of starting a second one.
   */
  private initialize(): Promise<void> {
    this.initializing ??= this.runInitialize();
    return this.initializing;
  }

  private async runInitialize(): Promise<void> {
    if (this.config.appId) {
      this.appIdHash = await hashForPrivacy(this.config.appId);
    }
    
    if (this.config.includeOrigin && typeof window !== 'undefined') {
      this.originHash = await hashForPrivacy(window.location.origin);
    }
    
    // Start flush timer, unless the adapter was destroyed while hashing
    if (this.config.enabled && this.config.flushIntervalMs && !this.destroyed) {
      this.flushTimer = setInterval(() => {
        this.flush().catch(console.error);
      }, this.config.flushIntervalMs);
    }
    
    this.initialized = true;
  }
  
  /**
   * Check if telemetry is enabled
   */
  isEnabled(): boolean {
    return this.config.enabled;
  }
  
  /**
   * Track a named event (TelemetryAdapter interface)
   */
  track(event: string, properties?: Record<string, unknown>): void {
    if (!this.config.enabled) return;
    
    // Apply sampling (sampleRate of 0 means no events, 1 means all events)
    const sampleRate = this.config.sampleRate ?? 1.0;
    if (sampleRate < 1.0 && Math.random() >= sampleRate) {
      return;
    }
    
    // Convert event to increment - bypass the increment sampling since we already checked
    const current = this.metrics.get(`event_${event}`) ?? 0;
    this.metrics.set(`event_${event}`, current + 1);
    this.markPending();
    
    // Track any numeric properties as gauges
    if (properties) {
      for (const [key, value] of Object.entries(properties)) {
        if (typeof value === 'number') {
          this.gauge(`${event}_${key}`, value);
        }
      }
    }
  }
  
  /**
   * Track an error (TelemetryAdapter interface)
   */
  error(error: Error, properties?: Record<string, unknown>): void {
    if (!this.config.enabled) return;
    
    // Extract error code if available
    const code = (error as { code?: string }).code ?? 'UNKNOWN';
    this.increment(`error_${code}`);
    
    // Track properties
    if (properties) {
      this.track('error', properties);
    }
  }
  
  /**
   * Increment a metric counter
   */
  increment(metric: string, value: number = 1): void {
    if (!this.config.enabled) return;
    
    // Apply sampling (sampleRate of 0 means no events, 1 means all events)
    const sampleRate = this.config.sampleRate ?? 1.0;
    if (sampleRate < 1.0 && Math.random() >= sampleRate) {
      return;
    }
    
    const current = this.metrics.get(metric) ?? 0;
    this.metrics.set(metric, current + value);
    
    this.markPending();
  }
  
  /**
   * Set a gauge metric value
   */
  gauge(metric: string, value: number): void {
    if (!this.config.enabled) return;
    
    this.metrics.set(metric, value);
    
    this.markPending();
  }
  
  /**
   * Count a metric change for batched sending
   */
  private markPending(): void {
    this.pending++;
    
    // Flush once per batch: after a failed send the count stays up, and
    // each new change must not send again
    if (this.config.batchSize && this.pending % this.config.batchSize === 0) {
      this.flush().catch(console.error);
    }
  }
  
  /**
   * Flush buffered metrics to backend
   */
  flush(): Promise<void> {
    this.flushing ??= this.runFlush().finally(() => { this.flushing = null; });
    return this.flushing;
  }

  private async runFlush(): Promise<void> {
    if (!this.config.enabled) return;
    // Nothing new since the last delivered flush: do not post the same totals again
    if (this.pending === 0) return;
    if (!this.config.endpoint) {
      // No endpoint configured - just clear the count
      this.pending = 0;
      return;
    }
    
    // Wait for initialization
    if (!this.initialized) {
      await this.initialize();
    }
    
    // Changes made while the request is in flight are left for the next flush
    const sent = this.pending;
    try {
      const payload = createMetricsPayload({
        sdkVersion: SDK_VERSION,
        network: this.config.network ?? 'unknown',
        metrics: Object.fromEntries(this.metrics),
        appIdHash: this.appIdHash ?? undefined,
        originHash: this.originHash ?? undefined,
      });
      
      const response = await fetch(this.config.endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
      });
      // Refused (a 429, a 5xx): keep the count, so the next flush sends again
      if (!response.ok) {
        console.debug('[PartyLayer Telemetry] Flush failed: HTTP', response.status);
        return;
      }
      
      // Delivered: only what this request carried
      this.pending -= sent;
      // Note: We don't clear metrics - they accumulate until next flush
      // This allows calculating rates (e.g., errors per session)
    } catch (error) {
      // Silent fail - don't break the app for telemetry failures
      console.debug('[PartyLayer Telemetry] Flush failed:', error);
    }
  }
  
  /**
   * Get current metrics snapshot (for testing/debugging)
   */
  getMetrics(): Record<string, number> {
    return Object.fromEntries(this.metrics);
  }
  
  /**
   * Reset all metrics (for testing)
   */
  reset(): void {
    this.metrics.clear();
    this.pending = 0;
  }
  
  /**
   * Destroy the adapter (cleanup timers)
   */
  destroy(): void {
    this.destroyed = true;
    if (this.flushTimer) {
      clearInterval(this.flushTimer);
      this.flushTimer = null;
    }
    
    // Final flush
    this.flush().catch(console.error);
  }
}

/**
 * Check if a value is a TelemetryConfig object
 */
export function isTelemetryConfig(value: unknown): value is TelemetryConfig {
  return (
    typeof value === 'object' &&
    value !== null &&
    'enabled' in value &&
    typeof (value as TelemetryConfig).enabled === 'boolean'
  );
}

/**
 * Create a TelemetryAdapter from config
 * 
 * If config is already a TelemetryAdapter, returns it.
 * If config is a TelemetryConfig, creates a MetricsTelemetryAdapter.
 */
export function createTelemetryAdapter(
  config: TelemetryAdapter | TelemetryConfig | undefined
): TelemetryAdapter | undefined {
  if (!config) return undefined;
  
  if (isTelemetryConfig(config)) {
    return new MetricsTelemetryAdapter(config);
  }
  
  return config;
}
