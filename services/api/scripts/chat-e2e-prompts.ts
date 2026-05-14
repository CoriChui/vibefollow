/**
 * Test prompts for chat agent tool-selection e2e harness.
 *
 * Two natural-language prompts per registered tool. The harness asserts that
 * the LLM picks the expected tool when given the prompt.
 *
 * Real entity IDs from the StartClaw project (founder konstantin@crm.deal).
 */

export const DRAFT_ID = '09e8bed8-bf14-4916-80b7-28c180b745e6';
export const TRACKED_USER_ID = '828e67f7-c2a6-42ef-9ee9-930b566e44a2';
export const TRACKED_USER_EMAIL = 'kaonstudio@gmail.com';
export const REPLY_ID = '2cc78d75-516c-409c-be72-ec966283c1d5';
export const TRIGGER_RULE_ID = '024484f4-1285-4af3-8e9e-9ddb8eabfecb';
export const SEQUENCE_ID = '13b7f28f-1b52-4463-908e-639a4d2eb409';
export const AUDIENCE_ID = '5e5afcb3-61f1-49c1-b1af-710c5b4a0aaa';
export const API_KEY_ID = 'ae0ac92d-888a-4a7d-9626-478e37a05e0b';
export const TEMPLATE_ID = '0c8fa162-8d58-495f-86ed-5b8143b33119';

export interface PromptCase {
  tool: string;
  prompt: string;
  kind: 'read' | 'write';
}

export const PROMPTS: PromptCase[] = [
  // ─── READ: get_* ─────────────────────────────────────────────────────────────
  { tool: 'af_get_brand_profile', kind: 'read', prompt: 'Show me my brand profile.' },
  {
    tool: 'af_get_brand_profile',
    kind: 'read',
    prompt: 'What does my brand voice and tone look like right now?',
  },

  { tool: 'af_get_email_domain', kind: 'read', prompt: 'Is my sending domain DKIM-verified?' },
  {
    tool: 'af_get_email_domain',
    kind: 'read',
    prompt: 'Show me my email domain configuration and DNS records.',
  },

  {
    tool: 'af_get_metrics',
    kind: 'read',
    prompt: 'Give me email metrics for the date range 2026-04-01 to 2026-04-30.',
  },
  {
    tool: 'af_get_metrics',
    kind: 'read',
    prompt: 'Aggregate open and bounce rates from 2026-04-21 to 2026-04-27.',
  },

  {
    tool: 'af_get_reply_thread',
    kind: 'read',
    prompt: `Show me the full conversation history for reply ${REPLY_ID}.`,
  },
  {
    tool: 'af_get_reply_thread',
    kind: 'read',
    prompt: `Open reply ${REPLY_ID} — I want to see the whole thread plus any draft we composed.`,
  },

  {
    tool: 'af_get_settings',
    kind: 'read',
    prompt: 'What is my current autopilot deadline setting?',
  },
  {
    tool: 'af_get_settings',
    kind: 'read',
    prompt: 'Show me my project settings — quiet hours, from-address, autosend.',
  },

  {
    tool: 'af_get_user_profile',
    kind: 'read',
    prompt: `Show me the profile and event history for tracked user ${TRACKED_USER_ID}.`,
  },
  {
    tool: 'af_get_user_profile',
    kind: 'read',
    prompt: `Pull up the user with email ${TRACKED_USER_EMAIL} — I want their event timeline.`,
  },

  // ─── READ: list_* ────────────────────────────────────────────────────────────
  {
    tool: 'af_list_agent_actions',
    kind: 'read',
    prompt: 'Show me what the AI has done recently — last 10 agent actions.',
  },
  {
    tool: 'af_list_agent_actions',
    kind: 'read',
    prompt: 'Audit log please: list the most recent autonomous actions the agent took.',
  },

  { tool: 'af_list_api_keys', kind: 'read', prompt: 'List my API keys.' },
  {
    tool: 'af_list_api_keys',
    kind: 'read',
    prompt: 'What API keys are currently active on this project?',
  },

  { tool: 'af_list_audiences', kind: 'read', prompt: 'List all my audiences.' },
  { tool: 'af_list_audiences', kind: 'read', prompt: 'Show me every saved segment I have.' },

  {
    tool: 'af_list_components',
    kind: 'read',
    prompt: 'What email components do I have available?',
  },
  { tool: 'af_list_components', kind: 'read', prompt: 'List my reusable email building blocks.' },

  { tool: 'af_list_drafts', kind: 'read', prompt: 'How many pending drafts do I have right now?' },
  {
    tool: 'af_list_drafts',
    kind: 'read',
    prompt: 'Show me the drafts that have failed to send in the last 24 hours.',
  },

  {
    tool: 'af_list_events',
    kind: 'read',
    prompt: 'List the latest events that came in over the last 24 hours.',
  },
  { tool: 'af_list_events', kind: 'read', prompt: 'Show me recent raw signup events.' },

  { tool: 'af_list_insights', kind: 'read', prompt: 'What insights are available right now?' },
  {
    tool: 'af_list_insights',
    kind: 'read',
    prompt: 'List the latest insights the system has surfaced for this project.',
  },

  { tool: 'af_list_key_actions', kind: 'read', prompt: 'List my key actions.' },
  {
    tool: 'af_list_key_actions',
    kind: 'read',
    prompt: 'What custom key actions are configured on this project?',
  },

  { tool: 'af_list_metrics', kind: 'read', prompt: 'What metrics and dimensions can I query?' },
  {
    tool: 'af_list_metrics',
    kind: 'read',
    prompt: 'Show me the analytics catalogue — which metrics are exposed?',
  },

  {
    tool: 'af_query_metric',
    kind: 'read',
    prompt: 'Show me total sends grouped by trigger rule for the last 30 days.',
  },
  {
    tool: 'af_query_metric',
    kind: 'read',
    prompt: 'How much have I spent on AI cost this month, broken down by model?',
  },

  { tool: 'af_list_projects', kind: 'read', prompt: 'What projects do I have?' },
  { tool: 'af_list_projects', kind: 'read', prompt: 'List every project I own.' },

  { tool: 'af_list_replies', kind: 'read', prompt: 'Show me recent replies from users.' },
  {
    tool: 'af_list_replies',
    kind: 'read',
    prompt: 'Find replies with a negative tone — search the last week.',
  },

  { tool: 'af_list_sequences', kind: 'read', prompt: 'List all my sequences.' },
  {
    tool: 'af_list_sequences',
    kind: 'read',
    prompt: 'What multi-step sequences do I have configured?',
  },

  { tool: 'af_list_templates', kind: 'read', prompt: 'List the email templates I have set up.' },
  {
    tool: 'af_list_templates',
    kind: 'read',
    prompt: 'Show me every email template available on this project.',
  },

  { tool: 'af_list_trigger_rules', kind: 'read', prompt: 'What trigger rules do I have enabled?' },
  {
    tool: 'af_list_trigger_rules',
    kind: 'read',
    prompt: 'Show me all my trigger rule configs and their predicates.',
  },

  { tool: 'af_list_users', kind: 'read', prompt: 'List all my tracked users.' },
  {
    tool: 'af_list_users',
    kind: 'read',
    prompt: 'Show users currently in the trial lifecycle stage.',
  },

  // ─── READ: misc ──────────────────────────────────────────────────────────────
  {
    tool: 'af_search_kb',
    kind: 'read',
    prompt: 'Search the knowledge base for our refund policy.',
  },
  {
    tool: 'af_search_kb',
    kind: 'read',
    prompt: 'What does the KB say about onboarding new customers?',
  },

  {
    tool: 'af_summarize_replies',
    kind: 'read',
    prompt: 'Summarise the recurring themes in replies this week.',
  },
  {
    tool: 'af_summarize_replies',
    kind: 'read',
    prompt: 'Give me a thematic summary of recent reply content — what are users actually saying?',
  },

  // ─── READ: preview/* (non-destructive but pre-bind a confirm token) ─────────
  {
    tool: 'af_preview_add_component',
    kind: 'read',
    prompt: `Preview adding a testimonial component to template ${TEMPLATE_ID}.`,
  },
  {
    tool: 'af_preview_add_component',
    kind: 'read',
    prompt: `Show me what template ${TEMPLATE_ID} would look like if I added a footer block.`,
  },

  {
    tool: 'af_preview_remove_component',
    kind: 'read',
    prompt: `Preview removing the testimonial component from template ${TEMPLATE_ID}.`,
  },
  {
    tool: 'af_preview_remove_component',
    kind: 'read',
    prompt: `What would template ${TEMPLATE_ID} look like with the second component deleted?`,
  },

  {
    tool: 'af_preview_set_component_slot',
    kind: 'read',
    prompt: `Preview changing the headline text in the first component of template ${TEMPLATE_ID}.`,
  },
  {
    tool: 'af_preview_set_component_slot',
    kind: 'read',
    prompt: `In template ${TEMPLATE_ID}, preview swapping out the body copy slot of the hero component.`,
  },

  {
    tool: 'af_preview_set_component_style',
    kind: 'read',
    prompt: `Preview making the CTA button blue in template ${TEMPLATE_ID}.`,
  },
  {
    tool: 'af_preview_set_component_style',
    kind: 'read',
    prompt: `In template ${TEMPLATE_ID}, preview changing the background colour of the first component to white.`,
  },

  // ─── WRITE: drafts ───────────────────────────────────────────────────────────
  { tool: 'af_approve_draft', kind: 'write', prompt: `Approve draft ${DRAFT_ID}.` },
  { tool: 'af_approve_draft', kind: 'write', prompt: `Send draft ${DRAFT_ID} now — looks good.` },

  {
    tool: 'af_edit_draft',
    kind: 'write',
    prompt: `Edit draft ${DRAFT_ID} — change the subject to "Quick question about your StartClaw setup".`,
  },
  {
    tool: 'af_edit_draft',
    kind: 'write',
    prompt: `In draft ${DRAFT_ID}, rewrite the opening paragraph to be more casual.`,
  },

  {
    tool: 'af_skip_draft',
    kind: 'write',
    prompt: `Skip draft ${DRAFT_ID} — we don't need to send it.`,
  },
  { tool: 'af_skip_draft', kind: 'write', prompt: `Discard draft ${DRAFT_ID}.` },

  { tool: 'af_postpone_draft', kind: 'write', prompt: `Postpone draft ${DRAFT_ID} by 2 hours.` },
  {
    tool: 'af_postpone_draft',
    kind: 'write',
    prompt: `Push the deadline on draft ${DRAFT_ID} back by 4 hours.`,
  },

  // ─── WRITE: users ────────────────────────────────────────────────────────────
  {
    tool: 'af_pause_user',
    kind: 'write',
    prompt: `Pause all sends to tracked user ${TRACKED_USER_ID}.`,
  },
  {
    tool: 'af_pause_user',
    kind: 'write',
    prompt: `Stop emailing the user with email ${TRACKED_USER_EMAIL} — they asked us to back off.`,
  },

  {
    tool: 'af_resume_user',
    kind: 'write',
    prompt: `Resume sends to tracked user ${TRACKED_USER_ID}.`,
  },
  {
    tool: 'af_resume_user',
    kind: 'write',
    prompt: `Unpause emails for user ${TRACKED_USER_EMAIL}.`,
  },

  // ─── WRITE: project-level ────────────────────────────────────────────────────
  {
    tool: 'af_pause_project',
    kind: 'write',
    prompt: 'Pause the entire project — no more sends until I resume.',
  },
  {
    tool: 'af_pause_project',
    kind: 'write',
    prompt: 'Halt all email sending across the project right now.',
  },

  { tool: 'af_resume_project', kind: 'write', prompt: 'Resume the project — start sending again.' },
  { tool: 'af_resume_project', kind: 'write', prompt: 'Unpause the project; the freeze is over.' },

  { tool: 'af_change_settings', kind: 'write', prompt: 'Change my autopilot deadline to 4 hours.' },
  { tool: 'af_change_settings', kind: 'write', prompt: 'Update quiet hours to 23:00–07:00.' },

  // ─── WRITE: testing/comms ────────────────────────────────────────────────────
  {
    tool: 'af_send_test_email',
    kind: 'write',
    prompt: `Send a test email of draft ${DRAFT_ID} to my own address.`,
  },
  {
    tool: 'af_send_test_email',
    kind: 'write',
    prompt: `Fire off a test send of draft ${DRAFT_ID} so I can preview it in my inbox.`,
  },

  // ─── WRITE: api keys ─────────────────────────────────────────────────────────
  { tool: 'af_revoke_api_key', kind: 'write', prompt: `Revoke API key ${API_KEY_ID}.` },
  {
    tool: 'af_revoke_api_key',
    kind: 'write',
    prompt: `Disable the API key with ID ${API_KEY_ID} — it leaked.`,
  },

  // ─── WRITE: trigger rules ────────────────────────────────────────────────────
  {
    tool: 'af_toggle_trigger_rule',
    kind: 'write',
    prompt: `Disable trigger rule ${TRIGGER_RULE_ID}.`,
  },
  {
    tool: 'af_toggle_trigger_rule',
    kind: 'write',
    prompt: `Turn off the welcome trigger (rule ID ${TRIGGER_RULE_ID}).`,
  },

  {
    tool: 'af_clone_trigger_rule',
    kind: 'write',
    prompt: `Clone trigger rule ${TRIGGER_RULE_ID} so I can experiment with a variant.`,
  },
  {
    tool: 'af_clone_trigger_rule',
    kind: 'write',
    prompt: `Duplicate the welcome trigger ${TRIGGER_RULE_ID} — I want a B test.`,
  },

  {
    tool: 'af_compose_trigger_rule',
    kind: 'write',
    prompt: 'Create a new trigger rule that fires when a user has not logged in for 7 days.',
  },
  {
    tool: 'af_compose_trigger_rule',
    kind: 'write',
    prompt: 'Compose a re-engagement trigger for users who signed up but never imported any data.',
  },

  {
    tool: 'af_delete_trigger_rule',
    kind: 'write',
    prompt: `Delete trigger rule ${TRIGGER_RULE_ID}.`,
  },
  {
    tool: 'af_delete_trigger_rule',
    kind: 'write',
    prompt: `Remove the trigger rule with ID ${TRIGGER_RULE_ID} permanently.`,
  },

  // ─── WRITE: reply copilot ────────────────────────────────────────────────────
  {
    tool: 'af_compose_reply_draft',
    kind: 'write',
    prompt: `Compose a reply to reply ${REPLY_ID} — be friendly but brief.`,
  },
  {
    tool: 'af_compose_reply_draft',
    kind: 'write',
    prompt: `Draft a response to reply thread ${REPLY_ID}.`,
  },

  // ─── WRITE: audiences ────────────────────────────────────────────────────────
  {
    tool: 'af_save_audience',
    kind: 'write',
    prompt: 'Save a new audience called "Power users" matching users with more than 50 events.',
  },
  {
    tool: 'af_save_audience',
    kind: 'write',
    prompt:
      'Create an audience segment for users who upgraded in the last 30 days; name it "Recent upgraders".',
  },

  {
    tool: 'af_pause_audience',
    kind: 'write',
    prompt: `Pause audience ${AUDIENCE_ID} — stop targeting them for now.`,
  },
  {
    tool: 'af_pause_audience',
    kind: 'write',
    prompt: `Disable the "Activated users" audience (ID ${AUDIENCE_ID}).`,
  },

  // ─── WRITE: sequences ────────────────────────────────────────────────────────
  {
    tool: 'af_create_sequence',
    kind: 'write',
    prompt: 'Create a new 3-email onboarding sequence for new signups.',
  },
  {
    tool: 'af_create_sequence',
    kind: 'write',
    prompt: 'Set up a multi-step nurture sequence: welcome, day 3 tip, day 7 case study.',
  },

  {
    tool: 'af_enroll_user_in_sequence',
    kind: 'write',
    prompt: `Enroll user ${TRACKED_USER_ID} in sequence ${SEQUENCE_ID}.`,
  },
  {
    tool: 'af_enroll_user_in_sequence',
    kind: 'write',
    prompt: `Put the user with email ${TRACKED_USER_EMAIL} into the "activation nudge sequence" (${SEQUENCE_ID}).`,
  },

  { tool: 'af_pause_sequence', kind: 'write', prompt: `Pause sequence ${SEQUENCE_ID}.` },
  {
    tool: 'af_pause_sequence',
    kind: 'write',
    prompt: `Stop the "activation nudge sequence" (${SEQUENCE_ID}) for now.`,
  },

  { tool: 'af_resume_sequence', kind: 'write', prompt: `Resume sequence ${SEQUENCE_ID}.` },
  {
    tool: 'af_resume_sequence',
    kind: 'write',
    prompt: `Restart the "activation nudge sequence" (${SEQUENCE_ID}).`,
  },

  // ─── WRITE: component apply ──────────────────────────────────────────────────
  {
    tool: 'af_apply_component_change',
    kind: 'write',
    prompt: `Apply the previewed component change to template ${TEMPLATE_ID} — go ahead and commit it.`,
  },
  {
    tool: 'af_apply_component_change',
    kind: 'write',
    prompt: `Save the staged component edits to template ${TEMPLATE_ID}.`,
  },
];
