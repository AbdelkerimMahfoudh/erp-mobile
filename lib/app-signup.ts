/**
 * Whether this app may create a business account.
 *
 * History: App Review refused iOS 1.0 under guideline 3.1.1 (registration, then access paid outside the app), so iOS
 * build 8 only signed in (owner, 2026-11-15). With Apple In-App Purchase (docs/123, branch `apple-iap`) every paid
 * store is sold in the app, so registration returns on iOS: sign-up, verification, the 7-day trial on the first store.
 * Kept as a constant so a build can still switch it off.
 */
export const APP_SIGNUP_ENABLED: boolean = true;
