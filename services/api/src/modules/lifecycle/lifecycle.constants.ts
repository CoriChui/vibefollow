export const TERMINAL_STAGES = ['unsubscribed', 'churned'] as const;
export const ENGAGEMENT_SCORE_BASE_CAP = 100;
export const ENGAGEMENT_SCORE_MAX = 1000;
export const ENGAGEMENT_WINDOW_DAYS = 30;
// Used by the at-risk sweeper task (task-04 of feature 04 — referenced now for cohesion):
export const AT_RISK_INACTIVE_DAYS = 3;
export const AT_RISK_CRON_SCHEDULE = '0 3 * * *'; // 3am UTC daily

/**
 * Days a user must remain at lifecycle=cancelled before the sweeper promotes
 * them to `churned`. Without this transition, the `churned_reactivation`
 * trigger rule is structurally unreachable.
 */
export const CHURN_AFTER_CANCEL_DAYS = 30;
