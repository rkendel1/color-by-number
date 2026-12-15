/**
 * The legal pages the App Store asks for, linked quietly from the About screen (iOS), the welcome and sign-up text, and
 * the foot of the web app.
 */
export const PRIVACY_URL = "https://www.stacklive.dev/privacy";
export const TERMS_URL = "https://www.stacklive.dev/terms";
export const USER_PRIVACY_URL = "https://www.stacklive.dev/user-privacy";

export const LEGAL_LINKS = [
  { label: "Privacy policy", url: PRIVACY_URL },
  { label: "Terms of service", url: TERMS_URL },
  { label: "User privacy", url: USER_PRIVACY_URL },
] as const;

/** Asked before an account is deleted, on the web and in the app. */
export const DELETE_ACCOUNT_WARNING = "Your games, their history and your sign-in are erased from the server. Friends' links stop working. Pictures on this device stay. This can't be undone.";

/** Where people write for help: on the website, in the web app's footer and in the iOS app's About screen. */
export const SUPPORT_EMAIL = "randy@stacklive.dev";
