import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash, randomUUID } from 'crypto';
import type { Env } from '@ai-revenue-manager/shared';

/**
 * Meta Conversions API client for VibeFollow funnel events.
 *
 * Ported from the proven VibeReception/StartClaw implementation. Sends
 * server-side conversion events (registration + onboarding funnel) to Meta with
 * SHA-256-hashed identifiers. The whole service is a no-op when
 * META_PIXEL_ID / META_ACCESS_TOKEN are not configured, so it is safe to wire
 * into auth/onboarding before the pixel + token exist in the environment.
 *
 * Pass a stable `metaEventId` for funnel milestones so Meta deduplicates
 * retries (e.g. a re-fired onboarding-start) — see callers for the
 * deterministic ids used.
 */

/** Identity + optional context for a Meta CAPI event. */
export interface MetaEventParams {
  email: string;
  /** Stable internal id (founderId) — hashed into external_id. */
  userId: string;
  firstName?: string;
  lastName?: string;
  /** Deterministic event id for dedup; a random UUID is used when omitted. */
  metaEventId?: string;
  eventSourceUrl?: string;
}

@Injectable()
export class MetaConversionsService {
  private readonly logger = new Logger(MetaConversionsService.name);
  private readonly pixelId: string;
  private readonly accessToken: string;
  private readonly testEventCode: string;
  private readonly appUrl = 'https://app.vibefollow.com';

  constructor(private readonly config: ConfigService<Env, true>) {
    this.pixelId = this.config.get('META_PIXEL_ID', { infer: true }) ?? '';
    this.accessToken = this.config.get('META_ACCESS_TOKEN', { infer: true }) ?? '';
    this.testEventCode =
      this.config.get('NODE_ENV', { infer: true }) === 'production'
        ? ''
        : (this.config.get('META_TEST_EVENT_CODE', { infer: true }) ?? '');
  }

  /** True when a pixel id + access token are configured. */
  isConfigured(): boolean {
    return Boolean(this.pixelId && this.accessToken);
  }

  /** Send a CompleteRegistration conversion event (founder signup). */
  async sendCompleteRegistrationEvent(params: MetaEventParams): Promise<string | null> {
    return this.send(
      'CompleteRegistration',
      params,
      params.eventSourceUrl ?? `${this.appUrl}/signup`,
    );
  }

  /**
   * Send an arbitrary custom funnel event (e.g. OnboardingStart,
   * CompleteOnboarding). `customData` is merged into the event verbatim.
   */
  async sendCustomEvent(
    eventName: string,
    params: MetaEventParams,
    customData?: Record<string, unknown>,
  ): Promise<string | null> {
    return this.send(
      eventName,
      params,
      params.eventSourceUrl ?? `${this.appUrl}/onboarding`,
      customData,
    );
  }

  private async send(
    eventName: string,
    params: MetaEventParams,
    eventSourceUrl: string,
    customData?: Record<string, unknown>,
  ): Promise<string | null> {
    if (!this.isConfigured()) {
      return null;
    }

    const eventId = params.metaEventId ?? randomUUID();

    const userData: Record<string, unknown> = {
      em: [this.sha256(params.email.toLowerCase().trim())],
      external_id: [this.sha256(params.userId)],
    };
    if (params.firstName) userData.fn = [this.sha256(params.firstName.toLowerCase().trim())];
    if (params.lastName) userData.ln = [this.sha256(params.lastName.toLowerCase().trim())];

    const payload: Record<string, unknown> = {
      data: [
        {
          event_name: eventName,
          event_time: Math.floor(Date.now() / 1000),
          event_id: eventId,
          action_source: 'website',
          event_source_url: eventSourceUrl,
          user_data: userData,
          ...(customData && Object.keys(customData).length > 0 ? { custom_data: customData } : {}),
        },
      ],
    };
    if (this.testEventCode) {
      payload.test_event_code = this.testEventCode;
    }

    try {
      const url = `https://graph.facebook.com/v22.0/${this.pixelId}/events`;
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${this.accessToken}`,
        },
        body: JSON.stringify(payload),
      });
      const body = await response.text();
      if (!response.ok) {
        throw new Error(`Meta CAPI error ${response.status}: ${body}`);
      }
      this.logger.log(`Meta CAPI ${eventName} sent (event_id=${eventId})`);
      return eventId;
    } catch (error) {
      this.logger.error(
        `Meta CAPI ${eventName} failed: ${error instanceof Error ? error.message : String(error)}`,
      );
      return null;
    }
  }

  private sha256(value: string): string {
    return createHash('sha256').update(value).digest('hex');
  }
}
