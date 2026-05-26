const form = document.querySelector('#generateForm');
const statusText = document.querySelector('#statusText');
const modeBadge = document.querySelector('#modeBadge');
const modeTabs = document.querySelectorAll('.mode-tab');
const outputModeInput = document.querySelector('#outputModeInput');
const suiteFields = document.querySelector('#suiteFields');
const singleFields = document.querySelector('#singleFields');
const categorySelect = document.querySelector('#categorySelect');
const titleInput = document.querySelector('#titleInput');
const singlePromptInput = document.querySelector('#singlePromptInput');
const descriptionInput = document.querySelector('#descriptionInput');
const presetList = document.querySelector('#presetList');
const photoInput = document.querySelector('#photoInput');
const fileName = document.querySelector('#fileName');
const photoPreviewList = document.querySelector('#photoPreviewList');
const submitButton = document.querySelector('#submitButton');
const emptyState = document.querySelector('#emptyState');
const resultsEl = document.querySelector('#results');
const downloadAll = document.querySelector('#downloadAll');
const resetChat = document.querySelector('#resetChat');
const refreshHistory = document.querySelector('#refreshHistory');
const historyGrid = document.querySelector('#historyGrid');
const historyCount = document.querySelector('#historyCount');
const progressBox = document.querySelector('#progressBox');
const progressTitle = document.querySelector('#progressTitle');
const progressText = document.querySelector('#progressText');
const progressBar = document.querySelector('#progressBar');

let currentResults = [];
let categories = [];
let progressTimer;
let selectedFiles = [];
const captureTimers = new Map();

function escapeHtml(value) {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

function selectedCategory() {
  return categories.find((item) => item.id === categorySelect.value) || categories[0];
}

function renderPresets() {
  const category = selectedCategory();
  if (!category) return;

  descriptionInput.placeholder = category.descriptionPlaceholder || '产地、规格、包装、卖点、适用场景';
  presetList.innerHTML = category.presets.map((preset) => `
    <label class="preset">
      <input type="checkbox" name="presets" value="${escapeHtml(preset.id)}" checked />
      <span>${escapeHtml(preset.name)}</span>
    </label>
  `).join('');
}

function setMode(mode) {
  const singleMode = mode === 'single';
  outputModeInput.value = mode;
  suiteFields.classList.toggle('is-active', !singleMode);
  singleFields.classList.toggle('is-active', singleMode);
  titleInput.required = !singleMode;
  singlePromptInput.required = singleMode;
  modeTabs.forEach((tab) => tab.classList.toggle('is-active', tab.dataset.mode === mode));
  emptyState.querySelector('span').textContent = singleMode
    ? '上传 1-2 张实拍图并填写单张图片提示词后，生成结果会显示在这里。'
    : '选择品类模板，上传 1-2 张实拍图并填写标题后，生成结果会显示在这里。';
}

async function loadHealth() {
  const response = await fetch('/api/health');
  const health = await response.json();
  categories = health.categories || [];

  modeBadge.textContent = health.browserMode ? 'CHROME' : health.demoMode ? 'DEMO' : health.imageModel;
  statusText.textContent = health.browserMode
    ? `浏览器模式：生成提示词并打开 ${health.browserTargetUrl}`
    : health.demoMode
    ? '演示模式：不会调用外部接口。'
    : `已连接图像模型：${health.imageModel}`;

  categorySelect.innerHTML = categories.map((category) => `
    <option value="${escapeHtml(category.id)}">${escapeHtml(category.name)}</option>
  `).join('');
  categorySelect.value = health.defaultCategory || categories[0]?.id || '';
  renderPresets();
  loadHistory();
}

async function loadHistory() {
  const response = await fetch('/api/history');
  const payload = await response.json();
  const items = payload.items || [];
  historyCount.textContent = `${items.length} 张`;
  historyGrid.innerHTML = items.map((item) => `
    <article class="history-card">
      <a href="${escapeHtml(item.url)}" download="${escapeHtml(item.fileName)}">
        <img src="${escapeHtml(item.url)}" alt="历史生成图" />
      </a>
      <div>
        <strong>${new Date(item.createdAt).toLocaleString()}</strong>
        <a href="${escapeHtml(item.url)}" download="${escapeHtml(item.fileName)}">下载</a>
      </div>
    </article>
  `).join('');
}

function setBusy(isBusy) {
  submitButton.disabled = isBusy;
  submitButton.textContent = isBusy ? '正在提交到 ChatGPT...' : '生成提示词';
}

function showProgress(message = '正在准备上传参考图...') {
  clearInterval(progressTimer);
  progressBox.hidden = false;
  progressTitle.textContent = '正在生成提示词';
  progressText.textContent = message;
  progressBar.style.width = '12%';
  emptyState.style.display = 'none';

  let progress = 12;
  const steps = [
    '正在读取上传信息...',
    '正在套用品类模板...',
    '正在生成每张图片的提示词...',
    '正在整理结果卡片...'
  ];
  let stepIndex = 0;

  progressTimer = setInterval(() => {
    progress = Math.min(progress + Math.random() * 8, 88);
    stepIndex = Math.min(stepIndex + 1, steps.length - 1);
    progressBar.style.width = `${progress}%`;
    progressText.textContent = steps[stepIndex];
  }, 1800);
}

function finishProgress(success, message) {
  clearInterval(progressTimer);
  progressBar.style.width = success ? '100%' : '88%';
  progressTitle.textContent = success ? '已提交' : '提交未完成';
  progressText.textContent = message;
  setTimeout(() => {
    progressBox.hidden = true;
  }, success ? 1400 : 3200);
}

function renderResults(results) {
  currentResults = results;
  emptyState.style.display = results.length ? 'none' : 'grid';
  downloadAll.disabled = !results.some((item) => item.url);
  resultsEl.innerHTML = results.map((item) => item.kind === 'prompt' ? `
    <article class="result-card prompt-card" data-id="${escapeHtml(item.id)}">
      <div class="prompt-head">
        <strong>${escapeHtml(item.name)}</strong>
        <div class="prompt-actions">
          <button type="button" class="submit-prompt" data-id="${escapeHtml(item.id)}">生成这张</button>
          <button type="button" class="refresh-capture" data-id="${escapeHtml(item.id)}" hidden>刷新抓取</button>
          <button type="button" class="toggle-prompt" data-id="${escapeHtml(item.id)}">展开</button>
          <button type="button" class="copy-prompt" data-id="${escapeHtml(item.id)}">复制</button>
        </div>
      </div>
      ${item.automationStatus ? `
        <div class="automation-state ${escapeHtml(item.automationStatus)}">
          ${item.automationStatus === 'ready' ? '提示词已生成，点击“生成这张”提交到 ChatGPT' : item.automationStatus === 'submitted' ? '已提交到 ChatGPT' : item.automationStatus === 'failed' ? `自动化失败：${escapeHtml(item.automationError || '')}` : '自动化未启用'}
        </div>
      ` : ''}
      <p class="prompt-summary">${escapeHtml(item.prompt).slice(0, 160)}${item.prompt.length > 160 ? '...' : ''}</p>
      <textarea class="prompt-full" readonly rows="12" hidden>${escapeHtml(item.prompt)}</textarea>
    </article>
  ` : `
    <article class="result-card">
      <img src="${escapeHtml(item.url)}" alt="${escapeHtml(item.name)}" />
      <div class="result-meta">
        <strong>${escapeHtml(item.name)}</strong>
        <a href="${escapeHtml(item.url)}" download="${escapeHtml(item.id)}.png">下载</a>
      </div>
    </article>
  `).join('');
}

function renderCapturedImages(card, images) {
  const existing = card.querySelector('.chatgpt-images');
  if (existing) existing.remove();
  if (!images?.length) return;

  const displayImages = images.slice(0, 1);
  card.insertAdjacentHTML('beforeend', `
    <div class="chatgpt-images">
      ${displayImages.map((image, index) => `
        <a href="${escapeHtml(image.url)}" download="${escapeHtml(image.fileName)}">
          <img src="${escapeHtml(image.url)}" alt="生成图 ${index + 1}" />
          <span>下载生成图 ${index + 1}</span>
        </a>
      `).join('')}
    </div>
  `);
}

function startCapturePolling({ item, card, state, submitButton, jobId }) {
  if (!jobId || captureTimers.has(jobId)) return;

  const poll = async () => {
    await refreshCapture({ item, card, state, submitButton, jobId });
  };

  poll();
  captureTimers.set(jobId, setInterval(poll, 30000));
}

async function refreshCapture({ item, card, state, submitButton, jobId }) {
  try {
    if (state) {
      state.className = 'automation-state ready';
      state.textContent = '正在刷新抓取 ChatGPT 生成结果...';
    }
    const response = await fetch(`/api/chatgpt-capture/${encodeURIComponent(jobId)}`);
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.error || '抓取失败');

      if (payload.status === 'completed' && payload.images?.length) {
      clearInterval(captureTimers.get(jobId));
      captureTimers.delete(jobId);
      item.generatedImages = payload.images;
      item.automationStatus = 'completed';
      submitButton.textContent = '已生成';
      if (state) {
        state.className = 'automation-state submitted';
        state.textContent = '已抓回生成图片';
      }
        renderCapturedImages(card, payload.images);
        loadHistory();
      } else if (payload.status === 'timeout') {
      clearInterval(captureTimers.get(jobId));
      captureTimers.delete(jobId);
      if (state) {
        state.className = 'automation-state failed';
        state.textContent = '超过 20 分钟仍未抓到图片，请在 ChatGPT 窗口查看';
      }
      submitButton.disabled = false;
      submitButton.textContent = '重试抓取/生成';
    } else if (state) {
      state.className = 'automation-state ready';
      state.textContent = '暂未抓到图片，将继续每 30 秒扫描...';
    }
  } catch (error) {
    clearInterval(captureTimers.get(jobId));
    captureTimers.delete(jobId);
    if (state) {
      state.className = 'automation-state failed';
      state.textContent = `抓取失败：${error.message}`;
    }
    submitButton.disabled = false;
    submitButton.textContent = '重试生成';
  }
}

categorySelect.addEventListener('change', renderPresets);
modeTabs.forEach((tab) => tab.addEventListener('click', () => setMode(tab.dataset.mode)));

function syncPhotoInput() {
  const transfer = new DataTransfer();
  selectedFiles.forEach((file) => transfer.items.add(file));
  photoInput.files = transfer.files;
}

function renderPhotoPreviews() {
  fileName.textContent = selectedFiles.length
    ? `已选择 ${selectedFiles.length} 张参考图`
    : '可上传 1-2 张 JPG / PNG / WEBP，单张最大 50MB';

  photoPreviewList.innerHTML = selectedFiles.map((file, index) => `
    <div class="photo-preview">
      <img src="${escapeHtml(URL.createObjectURL(file))}" alt="参考图 ${index + 1}" />
      <div>
        <strong>参考图 ${index + 1}</strong>
        <span title="${escapeHtml(file.name)}">${escapeHtml(file.name)}</span>
      </div>
      <button type="button" class="remove-photo" data-index="${index}" aria-label="删除参考图 ${index + 1}">×</button>
    </div>
  `).join('');
}

photoInput.addEventListener('change', () => {
  const incomingFiles = Array.from(photoInput.files || []);
  const nextFiles = [...selectedFiles, ...incomingFiles];
  const overflow = nextFiles.length > 2;
  selectedFiles = nextFiles.slice(0, 2);

  if (overflow) {
    fileName.textContent = '最多只能上传 2 张参考图';
  }

  syncPhotoInput();
  renderPhotoPreviews();
});

photoPreviewList.addEventListener('click', (event) => {
  const button = event.target.closest('.remove-photo');
  if (!button) return;

  const index = Number(button.dataset.index);
  selectedFiles.splice(index, 1);
  syncPhotoInput();
  renderPhotoPreviews();
});

downloadAll.addEventListener('click', () => {
  for (const item of currentResults.filter((result) => result.url)) {
    const a = document.createElement('a');
    a.href = item.url;
    a.download = `${item.id}.png`;
    document.body.append(a);
    a.click();
    a.remove();
  }
});

refreshHistory.addEventListener('click', loadHistory);

resetChat.addEventListener('click', async () => {
  resetChat.disabled = true;
  resetChat.textContent = '正在开始...';
  statusText.textContent = '正在切换到 ChatGPT 新对话，用于下一个商品。';

  try {
    const response = await fetch('/api/chatgpt-reset', { method: 'POST' });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.error || '切换失败');
    statusText.textContent = '已手动切换到新对话。系统仍会根据参考图和任务信息自动判断是否需要新对话。';
  } catch (error) {
    statusText.textContent = error.message;
  } finally {
    resetChat.disabled = false;
    resetChat.textContent = '手动新对话';
  }
});

resultsEl.addEventListener('click', async (event) => {
  const toggle = event.target.closest('.toggle-prompt');
  if (toggle) {
    const card = toggle.closest('.prompt-card');
    const textarea = card.querySelector('.prompt-full');
    const summary = card.querySelector('.prompt-summary');
    const expanded = !textarea.hidden;
    textarea.hidden = expanded;
    summary.hidden = !expanded;
    toggle.textContent = expanded ? '展开' : '收起';
    return;
  }

  const button = event.target.closest('.copy-prompt');
  const submitButton = event.target.closest('.submit-prompt');
  const refreshButton = event.target.closest('.refresh-capture');
  if (!button && !submitButton && !refreshButton) return;

  if (refreshButton) {
    const item = currentResults.find((result) => result.id === refreshButton.dataset.id);
    if (!item?.captureJobId) return;
    const card = refreshButton.closest('.prompt-card');
    await refreshCapture({
      item,
      card,
      state: card.querySelector('.automation-state'),
      submitButton: card.querySelector('.submit-prompt'),
      jobId: item.captureJobId
    });
    return;
  }

  if (submitButton) {
    const item = currentResults.find((result) => result.id === submitButton.dataset.id);
    if (!item) return;

    submitButton.disabled = true;
    submitButton.textContent = '提交中...';
    const card = submitButton.closest('.prompt-card');
    const state = card.querySelector('.automation-state');
    if (state) {
      state.className = 'automation-state';
      state.textContent = '已进入提交队列，正在等待参考图上传完成...';
    }

    try {
      const response = await fetch('/api/submit-chatgpt', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt: item.prompt, sourcePhotos: item.sourcePhotos || [], sessionKey: item.sessionKey || '' })
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || '提交失败');

      item.automationStatus = 'submitted';
      item.generatedImages = payload.images || [];
      item.captureJobId = payload.captureJobId;
      submitButton.textContent = item.generatedImages.length ? '已生成' : '已提交';
      const refreshButton = card.querySelector('.refresh-capture');
      if (refreshButton && item.captureJobId) refreshButton.hidden = false;
      if (state) {
        state.className = `automation-state ${item.generatedImages.length ? 'submitted' : 'ready'}`;
        state.textContent = item.generatedImages.length
          ? '已抓回生成图片'
          : '已提交到 ChatGPT，正在每 30 秒扫描生成结果...';
      }
      if (item.generatedImages.length) {
        renderCapturedImages(card, item.generatedImages);
      } else {
        startCapturePolling({ item, card, state, submitButton, jobId: item.captureJobId });
      }
    } catch (error) {
      item.automationStatus = 'failed';
      submitButton.disabled = false;
      submitButton.textContent = '重试生成';
      if (state) {
        state.className = 'automation-state failed';
        state.textContent = `自动化失败：${error.message}`;
      }
    }
    return;
  }

  const item = currentResults.find((result) => result.id === button.dataset.id);
  if (!item) return;

  await navigator.clipboard.writeText(item.prompt);
  const oldText = button.textContent;
  button.textContent = '已复制';
  setTimeout(() => {
    button.textContent = oldText;
  }, 1200);
});

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  setBusy(true);
  showProgress('正在准备上传参考图...');
  statusText.textContent = '正在生成提示词，请稍候。';

  try {
    const data = new FormData(form);
    const selected = data.getAll('presets');
    data.delete('presets');
    data.set('presets', selected.join(','));

    const response = await fetch('/api/generate', { method: 'POST', body: data });
    const payload = await response.json();

    if (!response.ok) throw new Error(payload.error || '生成失败');

    renderResults(payload.results || []);
    finishProgress(true, '提示词已生成。请在任务卡片上点击“生成这张”提交到 ChatGPT。');
    statusText.textContent = payload.browserMode
      ? `已生成 ${payload.category} 任务提示词，选择需要的任务提交到 ChatGPT。`
      : '生成完成。';
  } catch (error) {
    finishProgress(false, error.message);
    statusText.textContent = error.message;
  } finally {
    setBusy(false);
  }
});

loadHealth().catch((error) => {
  statusText.textContent = `服务异常：${error.message}`;
});

setMode('suite');
