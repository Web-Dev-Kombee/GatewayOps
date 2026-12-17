/**
 * Every event_type a failed login has been recorded under. Older producers write
 * 'failed_login', newer ones 'login_failure'; both are the same event and must be
 * counted together. Add any new spelling here, never in an individual query.
 */
export const LOGIN_FAILURE_EVENT_TYPES = ['login_failure', 'failed_login'] as const;
