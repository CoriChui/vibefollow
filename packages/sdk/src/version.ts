// Single source of truth for the SDK version. Imported by client.ts to set
// the User-Agent header on every outbound request — lets the API alert on
// outdated clients in production logs.
export const SDK_VERSION = '1.0.3';
