/**
 * Zod schema for the Postmark Inbound webhook payload.
 *
 * Reference: https://postmarkapp.com/developer/webhooks/inbound-webhook
 *
 * Only fields commonly present and needed for reply persistence are included.
 * Optional fields use .optional() or .nullable() as appropriate.
 */

import { z } from 'zod';

const PostmarkAddressSchema = z.object({
  Email: z.string(),
  Name: z.string().optional(),
  MailboxHash: z.string().optional(),
});

const PostmarkHeaderSchema = z.object({
  Name: z.string(),
  Value: z.string(),
});

export const PostmarkInboundPayloadSchema = z.object({
  /** Postmark's unique message identifier */
  MessageID: z.string(),
  /** Sender address as a plain string (e.g. "John Doe <john@example.com>") */
  From: z.string(),
  /** Parsed sender address object */
  FromFull: PostmarkAddressSchema,
  /** Recipient address as a plain string */
  To: z.string().optional(),
  /** Subject line */
  Subject: z.string().optional(),
  /** Plain-text body */
  TextBody: z.string().optional(),
  /** HTML body */
  HtmlBody: z.string().optional(),
  /**
   * All RFC headers as an array of {Name, Value} objects.
   * Threading headers (In-Reply-To, References) live here.
   */
  Headers: z.array(PostmarkHeaderSchema).optional(),
  /** The catch-all recipient address used to forward inbound mail */
  OriginalRecipient: z.string().optional(),
  /** Optional hash component from the inbound address */
  MailboxHash: z.string().optional(),
  /** Date header from the original message (RFC 2822 format) */
  Date: z.string().optional(),
});

export type PostmarkInboundPayload = z.infer<typeof PostmarkInboundPayloadSchema>;
