export const APP_VERSION: string =
  typeof __APP_VERSION__ === 'string' && __APP_VERSION__.length > 0
    ? __APP_VERSION__
    : '0.0.0';

export const APP_VERSION_TAG = `v${APP_VERSION}`;

export const APP_RELEASE_URL = `https://github.com/ayato-fujiwara/slack-emoji-studio/releases/tag/${APP_VERSION_TAG}`;
