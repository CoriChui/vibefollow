/**
 * TelegramNotifierService
 *
 * Sends founder-facing Telegram notifications:
 * - Demo events (notifyLead, notifyGenerated): all domains notify.
 * - Registration events (notifyRegistration): no domain exclusion — every real signup notifies.
 *
 * Supports multiple destinations (comma-separated DEMO_TELEGRAM_CHAT_ID), each optionally
 * a forum topic encoded as `chatId:threadId`. Sends to all destinations via Promise.allSettled
 * so a single failure never blocks others.
 *
 * Mirrors MetaConversionsService: completely no-op when the two env vars are not
 * configured, and swallows every error so it can never break the caller.
 */

import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '@ai-revenue-manager/shared';

export interface TelegramDestination {
  chatId: string;
  threadId?: number;
}

/**
 * Parse a comma-separated list of Telegram destinations.
 * Each entry is either `chatId` or `chatId:threadId` (for forum topics).
 * Negative group ids like `-1001234567890` have no colon → threadId undefined.
 * `-1001234567890:791` → chatId `-1001234567890`, threadId 791.
 */
export function parseTelegramDestinations(raw: string): TelegramDestination[] {
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s.length > 0)
    .map((s) => {
      const colonIdx = s.indexOf(':');
      if (colonIdx === -1) {
        return { chatId: s };
      }
      const chatId = s.slice(0, colonIdx);
      const threadRaw = s.slice(colonIdx + 1);
      const threadId = Number(threadRaw);
      return { chatId, threadId: isNaN(threadId) ? undefined : threadId };
    });
}

export interface NotifyLeadInput {
  email?: string | null;
  domain: string;
  productName?: string;
  events?: { label: string }[];
}

export interface NotifyGeneratedInput {
  email?: string | null;
  domain: string;
  eventLabel: string;
  subject: string;
  openRatePct: number;
  ctaRatePct: number;
  sendDayCopy: string;
}

export interface NotifyRegistrationInput {
  email: string;
  name?: string | null;
  viaDemo: boolean;
  demoDomain?: string | null;
}

@Injectable()
export class TelegramNotifierService {
  private readonly logger = new Logger(TelegramNotifierService.name);
  private readonly token: string;
  private readonly destinations: TelegramDestination[];

  constructor(private readonly config: ConfigService<Env, true>) {
    this.token = this.config.get('DEMO_TELEGRAM_BOT_TOKEN', { infer: true }) ?? '';
    this.destinations = parseTelegramDestinations(
      this.config.get('DEMO_TELEGRAM_CHAT_ID', { infer: true }) ?? '',
    );
  }

  /** True when both token and at least one destination are configured. */
  isConfigured(): boolean {
    return Boolean(this.token) && this.destinations.length > 0;
  }

  async notifyLead(input: NotifyLeadInput): Promise<void> {
    if (!this.isConfigured()) {
      return;
    }

    const emailLine = input.email ?? '(no email)';
    const namePart = input.productName ? ` — ${input.productName}` : '';
    const eventLabels =
      input.events && input.events.length > 0
        ? input.events.map((e) => e.label).join(', ')
        : undefined;
    const suggestedLine = eventLabels ? `\nSuggested: ${eventLabels}` : '';

    const text = `🔔 New demo lead\n${emailLine}\n${input.domain}${namePart}${suggestedLine}`;
    await this.send(text);
  }

  async notifyGenerated(input: NotifyGeneratedInput): Promise<void> {
    if (!this.isConfigured()) {
      return;
    }

    const emailLine = input.email ?? '(no email)';
    const text =
      `✉️ Demo generated\n${emailLine} · ${input.domain}\n` +
      `Event: ${input.eventLabel}\n` +
      `Subject: ${input.subject}\n` +
      `Est. open ${input.openRatePct}% · CTA ${input.ctaRatePct}% · ${input.sendDayCopy}`;
    await this.send(text);
  }

  async notifyRegistration(input: NotifyRegistrationInput): Promise<void> {
    if (!this.isConfigured()) {
      return;
    }

    const namePart = input.name ?? '';
    const text = input.viaDemo
      ? `🎉 Demo lead registered\n${namePart} <${input.email}>\nDemoed: ${input.demoDomain ?? '?'}`
      : `🆕 New signup (no demo)\n${namePart} <${input.email}>`;
    await this.send(text);
  }

  private async send(text: string): Promise<void> {
    const url = `https://api.telegram.org/bot${this.token}/sendMessage`;
    const results = await Promise.allSettled(
      this.destinations.map(async (dest) => {
        try {
          const payload: Record<string, unknown> = { chat_id: dest.chatId, text };
          if (dest.threadId !== undefined) {
            payload['message_thread_id'] = dest.threadId;
          }
          const res = await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
          });
          if (!res.ok) {
            const body = await res.text().catch(() => '');
            this.logger.warn(`Telegram send failed for ${dest.chatId}: ${res.status} ${body}`);
          }
        } catch (err: unknown) {
          this.logger.warn(
            `Telegram send error for ${dest.chatId}: ${err instanceof Error ? err.message : String(err)}`,
          );
        }
      }),
    );
    // Promise.allSettled never rejects, but log if something unexpected settled as rejected
    for (const result of results) {
      if (result.status === 'rejected') {
        this.logger.warn(`Telegram send unexpected rejection: ${String(result.reason)}`);
      }
    }
  }
}
