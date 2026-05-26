import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const rootDir = path.resolve(path.dirname(__filename), '..');
const profileDir = path.join(rootDir, 'chatgpt-chrome-profile');

fs.mkdirSync(profileDir, { recursive: true });

function findChromePath() {
  const localAppData = process.env.LOCALAPPDATA || path.join(process.env.USERPROFILE || '', 'AppData', 'Local');
  return [
    process.env.CHROME_PATH,
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    path.join(localAppData, 'Google\\Chrome\\Application\\chrome.exe')
  ].filter(Boolean).find((candidate) => fs.existsSync(candidate));
}

const chromePath = findChromePath();
if (!chromePath) {
  throw new Error('没有找到 Google Chrome，请在 .env 里配置 CHROME_PATH');
}

spawn(chromePath, [
  `--user-data-dir=${profileDir}`,
  '--remote-debugging-port=9222',
  '--start-maximized',
  'https://chatgpt.com/'
], {
  detached: true,
  stdio: 'ignore'
}).unref();

console.log(`Opened ChatGPT automation window with profile: ${profileDir}`);
