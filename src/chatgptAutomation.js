import fs from 'node:fs/promises';
import path from 'node:path';
import { chromium } from 'playwright';

let contextPromise;
let activePage;
let submitQueue = Promise.resolve();
const captureJobs = new Map();
let queueTail = Promise.resolve();

async function tryConnectOverCdp() {
  const endpoint = process.env.CHATGPT_CDP_ENDPOINT || 'http://127.0.0.1:9222';
  try {
    const browser = await chromium.connectOverCDP(endpoint, { timeout: 3000 });
    const context = browser.contexts()[0] || await browser.newContext();
    return context;
  } catch {
    return null;
  }
}

async function ensureContext({ rootDir, chromePath }) {
  if (!contextPromise) {
    contextPromise = (async () => {
      const cdpContext = await tryConnectOverCdp();
      if (cdpContext) return cdpContext;

      const userDataDir = path.join(rootDir, 'chatgpt-chrome-profile');
      await fs.mkdir(userDataDir, { recursive: true });

      return chromium.launchPersistentContext(userDataDir, {
        channel: chromePath ? undefined : 'chrome',
        executablePath: chromePath || undefined,
        headless: false,
        viewport: null,
        args: ['--start-maximized', '--remote-debugging-port=9222']
      });
    })();
  }

  return contextPromise;
}

async function ensurePage({ rootDir, chromePath, targetUrl }) {
  const context = await ensureContext({ rootDir, chromePath });
  const pages = context.pages();

  activePage = activePage && !activePage.isClosed()
    ? activePage
    : pages.find((page) => page.url().includes('chatgpt.com')) || pages[0] || await context.newPage();

  if (!activePage.url().includes('chatgpt.com')) {
    await activePage.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 60000 });
  } else {
    await activePage.bringToFront();
  }

  await activePage.waitForLoadState('domcontentloaded', { timeout: 30000 }).catch(() => {});
  await activePage.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {});
  return activePage;
}

async function findComposer(page) {
  const candidates = [
    page.locator('#prompt-textarea').first(),
    page.locator('textarea').first(),
    page.locator('[contenteditable="true"]').last()
  ];

  for (const candidate of candidates) {
    if ((await candidate.count()) && (await candidate.isVisible().catch(() => false))) {
      return candidate;
    }
  }

  throw new Error('ChatGPT input box was not found. Please log in and open a normal chat page, then try again.');
}

async function waitForComposer(page) {
  await page.waitForTimeout(1500);
  for (let i = 0; i < 60; i += 1) {
    try {
      return await findComposer(page);
    } catch {
      await page.waitForTimeout(1000);
    }
  }
  throw new Error('ChatGPT input box is still unavailable. Please check whether the page is logged in.');
}

async function setFiles(page, uploadedPaths) {
  const directInput = page.locator('input[type="file"]').first();
  if (await directInput.count()) {
    await directInput.setInputFiles(uploadedPaths);
    return;
  }

  const attachSelectors = [
    '[data-testid="composer-plus-btn"]',
    'button[aria-label*="Attach"]',
    'button[aria-label*="Upload"]',
    'button[aria-label*="Add"]',
    'button[aria-label*="上传"]',
    'button[aria-label*="添加"]'
  ];

  for (const selector of attachSelectors) {
    const button = page.locator(selector).first();
    if ((await button.count()) && (await button.isVisible().catch(() => false))) {
      const chooserPromise = page.waitForEvent('filechooser', { timeout: 10000 });
      await button.click();
      const chooser = await chooserPromise;
      await chooser.setFiles(uploadedPaths);
      return;
    }
  }

  throw new Error('ChatGPT upload control was not found. Please make sure ChatGPT is logged in and the composer is visible.');
}

async function waitForUploadReady(page, uploadedPaths) {
  const expectedCount = uploadedPaths.length;
  const deadline = Date.now() + 5 * 60 * 1000;
  let stableReadyCount = 0;

  while (Date.now() < deadline) {
    const state = await page.evaluate(() => {
      const bodyText = document.body?.innerText || '';
      const disabledSend = Boolean(
        document.querySelector('[data-testid="send-button"][disabled], button[aria-label*="Send"][disabled], button[aria-label*="发送"][disabled]')
      );
      const fileLikeImages = Array.from(document.querySelectorAll('img')).filter((image) => {
        const rect = image.getBoundingClientRect();
        return rect.width >= 32 && rect.height >= 32;
      }).length;
      const uploading = /uploading|上传中|正在上传|attaching|processing/i.test(bodyText);
      return { disabledSend, fileLikeImages, uploading };
    }).catch(() => ({ disabledSend: true, fileLikeImages: 0, uploading: true }));

    if (!state.uploading && !state.disabledSend && state.fileLikeImages >= expectedCount) {
      stableReadyCount += 1;
      if (stableReadyCount >= 2) return;
      await page.waitForTimeout(500);
      continue;
    }

    if (!state.uploading && !state.disabledSend) {
      stableReadyCount += 1;
      if (stableReadyCount >= 2) return;
      await page.waitForTimeout(500);
      continue;
    }

    stableReadyCount = 0;
    await page.waitForTimeout(500);
  }

  throw new Error('参考图上传等待超时，请检查网络或 ChatGPT 上传状态。');
}

async function fillPrompt(page, prompt) {
  const composer = await waitForComposer(page);
  await composer.click();

  const tagName = await composer.evaluate((element) => element.tagName.toLowerCase()).catch(() => '');
  if (tagName === 'textarea') {
    await composer.fill(prompt);
    return;
  }

  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+A' : 'Control+A').catch(() => {});
  await page.keyboard.insertText(prompt);
}

async function clickSend(page) {
  const candidates = [
    page.locator('[data-testid="send-button"]').first(),
    page.locator('button[aria-label*="Send"]').first(),
    page.locator('button[aria-label*="发送"]').first()
  ];

  for (const candidate of candidates) {
    if ((await candidate.count()) && (await candidate.isVisible().catch(() => false)) && (await candidate.isEnabled().catch(() => false))) {
      await candidate.click();
      return;
    }
  }

  await page.keyboard.press('Enter');
}

async function waitForChatGPTIdle(page) {
  await page.waitForTimeout(8000);

  const stopSelectors = [
    '[data-testid="stop-button"]',
    'button[aria-label*="Stop"]',
    'button[aria-label*="停止"]'
  ];

  const deadline = Date.now() + 12 * 60 * 1000;
  while (Date.now() < deadline) {
    let stopVisible = false;
    for (const selector of stopSelectors) {
      const stop = page.locator(selector).first();
      if ((await stop.count()) && (await stop.isVisible().catch(() => false))) {
        stopVisible = true;
        break;
      }
    }

    try {
      const composer = await findComposer(page);
      if (!stopVisible && await composer.isVisible().catch(() => false)) {
        return;
      }
    } catch {
      // Keep waiting while ChatGPT is rendering or navigating.
    }

    await page.waitForTimeout(5000);
  }
}

async function resetConversation(page, targetUrl) {
  await page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 60000 }).catch(() => {});
  await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {});
  await waitForComposer(page).catch(() => {});
}

async function collectImageKeys(page) {
  return page.locator('img').evaluateAll((images) => images
    .map((image) => image.currentSrc || image.src)
    .filter(Boolean));
}

async function captureGeneratedImages(page, beforeImageKeys, outputDir) {
  await fs.mkdir(outputDir, { recursive: true });
  const before = new Set(beforeImageKeys);
  const candidates = page.locator('img');
  const count = await candidates.count();
  const candidatesToSave = [];

  for (let index = Math.max(0, count - 12); index < count; index += 1) {
    const image = candidates.nth(index);
    const info = await image.evaluate((element) => {
      const rect = element.getBoundingClientRect();
      return {
        src: element.currentSrc || element.src || '',
        width: rect.width,
        height: rect.height,
        naturalWidth: element.naturalWidth,
        naturalHeight: element.naturalHeight
      };
    }).catch(() => null);

    if (!info?.src || before.has(info.src)) continue;
    if (info.width < 180 || info.height < 180 || info.naturalWidth < 180 || info.naturalHeight < 180) continue;
    if (candidatesToSave.some((candidate) => candidate.src === info.src)) continue;

    candidatesToSave.push({ image, src: info.src, area: info.width * info.height });
  }

  if (!candidatesToSave.length) return [];

  const best = candidatesToSave
    .sort((a, b) => b.area - a.area)
    .at(0);
  const src = await best.image.evaluate((element) => element.currentSrc || element.src || '').catch(() => '');
  let savedOriginal = false;
  let fileName = `${Date.now()}-chatgpt.png`;
  let filePath = path.join(outputDir, fileName);

  if (src) {
    try {
      const response = await page.request.get(src, { timeout: 60000 });
      if (response.ok()) {
        const body = await response.body();
        if (body.length > 50 * 1024) {
          const contentType = response.headers()['content-type'] || '';
          const ext = contentType.includes('webp') ? 'webp' : contentType.includes('jpeg') || contentType.includes('jpg') ? 'jpg' : contentType.includes('png') ? 'png' : 'png';
          fileName = `${Date.now()}-chatgpt.${ext}`;
          filePath = path.join(outputDir, fileName);
          await fs.writeFile(filePath, body);
          savedOriginal = true;
        }
      }
    } catch {
      savedOriginal = false;
    }
  }

  if (!savedOriginal) {
    await best.image.screenshot({ path: filePath });
  }

  return [{ fileName, filePath }];
}

async function submitNow({ rootDir, chromePath, targetUrl, uploadedPaths, prompt }) {
  const page = await ensurePage({ rootDir, chromePath, targetUrl });

  await waitForComposer(page);
  await setFiles(page, uploadedPaths);
  await waitForUploadReady(page, uploadedPaths);
  const beforeImageKeys = await collectImageKeys(page).catch(() => []);
  await fillPrompt(page, prompt);
  await clickSend(page);
  const jobId = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  captureJobs.set(jobId, {
    beforeImageKeys,
    createdAt: Date.now(),
    generatedImages: [],
    historyWritten: false,
    page,
    rootDir,
    targetUrl,
    status: 'pending'
  });

  return {
    captureJobId: jobId,
    submitted: true,
    message: 'Submitted to ChatGPT. Capture job is polling every 30 seconds.'
  };
}

export async function submitToChatGPT(args) {
  const job = queueTail.then(async () => {
    try {
      return await submitNow(args);
    } catch (error) {
      throw error;
    }
  });
  queueTail = job.catch(() => {});
  submitQueue = queueTail;
  return job;
}

export async function resetChatGPTConversation({ rootDir, chromePath, targetUrl }) {
  const page = await ensurePage({ rootDir, chromePath, targetUrl });
  await resetConversation(page, targetUrl);
  return { ok: true };
}

export async function pollChatGPTCapture(jobId) {
  const job = captureJobs.get(jobId);
  if (!job) {
    return { status: 'missing', generatedImages: [] };
  }

  if (job.status === 'completed') {
    return { status: 'completed', generatedImages: job.generatedImages, shouldWriteHistory: false };
  }

  if (Date.now() - job.createdAt > 20 * 60 * 1000) {
    job.status = 'timeout';
    return { status: 'timeout', generatedImages: [] };
  }

  await waitForChatGPTIdle(job.page).catch(() => {});
  const generatedImages = await captureGeneratedImages(job.page, job.beforeImageKeys, path.join(job.rootDir, 'generated')).catch(() => []);

  if (generatedImages.length) {
    job.status = 'completed';
    job.generatedImages = generatedImages;
    const shouldWriteHistory = !job.historyWritten;
    job.historyWritten = true;
    return { status: 'completed', generatedImages, shouldWriteHistory };
  }

  return { status: 'pending', generatedImages: [] };
}
