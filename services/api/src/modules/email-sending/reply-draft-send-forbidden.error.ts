/**
 * Thrown by SendOrchestrator.sendReplyDraft when the REQ-072 guard rejects
 * the call: no matching af_approve_reply_draft AgentAction with status=executed
 * and afterState referencing the given replyDraftId.
 *
 * This is the load-bearing trust check — AI-generated reply drafts MUST NOT
 * be sent without explicit founder approval recorded in the AgentAction log.
 */
export class ReplyDraftSendForbiddenError extends Error {
  readonly code = 'reply_draft_send_forbidden';

  constructor(message: string) {
    super(message);
    this.name = 'ReplyDraftSendForbiddenError';
    Object.setPrototypeOf(this, new.target.prototype);
  }
}
