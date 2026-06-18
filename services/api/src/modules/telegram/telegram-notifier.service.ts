/**
 * TelegramNotifierService
 *
 * Sends founder-facing Telegram notifications:
 * - Demo events (notifyLead, notifyGenerated): domain-filtered (internal domains excluded).
 * - Registration events (notifyRegistration): no domain exclusion — every real signup notifies.
 *
 * Mirrors MetaConversionsService: completely no-op when the two env vars are not
 * configured, and swallows every error so it can never break the caller.
 */

import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '@ai-revenue-manager/shared';

const EXCLUDED_DOMAINS = [
  'kaonstudio.com',
  'vibefollow.com',
  'vibereception.com',
  'getvibeseo.com',
] as const;

export function isExcludedDemoDomain(domain: string): boolean {
  const d = domain.toLowerCase().replace(/^www\./, '');
  return EXCLUDED_DOMAINS.some((x) => d === x || d.endsWith('.' + x));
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
  private readonly chatId: string;

  constructor(private readonly config: ConfigService<Env, true>) {
    this.token = this.config.get('DEMO_TELEGRAM_BOT_TOKEN', { infer: true }) ?? '';
    this.chatId = this.config.get('DEMO_TELEGRAM_CHAT_ID', { infer: true }) ?? '';
  }

  /** True when both token and chat id are configured. */
  isConfigured(): boolean {
    return Boolean(this.token && this.chatId);
  }

  async notifyLead(input: NotifyLeadInput): Promise<void> {
    if (!this.isConfigured() || isExcludedDemoDomain(input.domain)) {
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
    if (!this.isConfigured() || isExcludedDemoDomain(input.domain)) {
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
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chat_id: this.chatId, text }),
      });
      if (!res.ok) {
        const body = await res.text().catch(() => '');
        this.logger.warn(`Telegram send failed: ${res.status} ${body}`);
      }
    } catch (err: unknown) {
      this.logger.warn(`Telegram send error: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
}
