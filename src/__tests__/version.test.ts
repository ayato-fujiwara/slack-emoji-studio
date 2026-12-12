import { describe, expect, it } from 'vitest';
import {
  APP_RELEASE_URL,
  APP_VERSION,
  APP_VERSION_TAG,
} from '../lib/version';

describe('application version metadata', () => {
  it('injects a valid SemVer version from package.json via Vite define', () => {
    expect(APP_VERSION).not.toBe('0.0.0');
    expect(APP_VERSION).toMatch(/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/);
    expect(APP_VERSION_TAG).toBe(`v${APP_VERSION}`);
    expect(APP_RELEASE_URL).toBe(
      `https://github.com/ayato-fujiwara/slack-emoji-studio/releases/tag/v${APP_VERSION}`,
    );
  });
});
