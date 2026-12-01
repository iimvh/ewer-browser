// The Chromium that the checks drive: EWER_BROWSER_TEST_CHROMIUM, or Playwright's download.
import {homedir} from 'node:os';
import {join} from 'node:path';

const playwright = process.platform === 'win32'
  ? join(process.env.LOCALAPPDATA ?? homedir(), 'ms-playwright', 'chromium-1248', 'chrome-win64', 'chrome.exe')
  : join(homedir(), '.cache', 'ms-playwright', 'chromium-1248', 'chrome-linux64', 'chrome');

export const chromium = process.env.EWER_BROWSER_TEST_CHROMIUM || playwright;
