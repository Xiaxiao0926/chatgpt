import 'dotenv/config';
import cors from 'cors';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import crypto from 'node:crypto';
import multer from 'multer';
import OpenAI from 'openai';
import { pollChatGPTCapture, resetChatGPTConversation, submitToChatGPT } from './chatgptAutomation.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');
const uploadDir = path.join(rootDir, 'uploads');
const generatedDir = path.join(rootDir, 'generated');
const historyPath = path.join(rootDir, 'generated', 'history.json');

fs.mkdirSync(uploadDir, { recursive: true });
fs.mkdirSync(generatedDir, { recursive: true });

function readHistory() {
  try {
    return JSON.parse(fs.readFileSync(historyPath, 'utf8'));
  } catch {
    return [];
  }
}

function writeHistory(items) {
  fs.writeFileSync(historyPath, JSON.stringify(items.slice(0, 300), null, 2));
}

function addHistoryRecords(records) {
  const history = readHistory();
  writeHistory([...records, ...history]);
}

function hashFile(filePath) {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

function normalizeText(value) {
  return String(value || '').trim().replace(/\s+/g, ' ').slice(0, 120);
}

function createSessionKey(parts) {
  return crypto.createHash('sha256').update(JSON.stringify(parts)).digest('hex');
}

const app = express();
const port = Number(process.env.PORT || 3000);
const host = process.env.HOST || '0.0.0.0';
const generationMode = process.env.GENERATION_MODE || (process.env.DEMO_MODE === '1' ? 'demo' : 'browser');
const demoMode = generationMode === 'demo' || (generationMode === 'api' && !process.env.OPENAI_API_KEY);
const browserMode = generationMode === 'browser';
const browserTargetUrl = process.env.BROWSER_TARGET_URL || 'https://chatgpt.com/';
const chatgptAutomation = process.env.CHATGPT_AUTOMATION !== '0';
const imageModel = process.env.IMAGE_MODEL || 'gpt-image-2';
const openai = demoMode || browserMode ? null : new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
let currentChatGPTSessionKey = '';

app.use(cors());
app.use(express.json({ limit: '2mb' }));
app.use('/generated', express.static(generatedDir));
app.use(express.static(path.join(rootDir, 'public')));

const upload = multer({
  dest: uploadDir,
  limits: { fileSize: 50 * 1024 * 1024, files: 2 },
  fileFilter: (_req, file, cb) => {
    const allowedMimes = ['image/jpeg', 'image/png', 'image/webp'];
    const allowedExtensions = ['.jpg', '.jpeg', '.png', '.webp'];
    const ext = path.extname(file.originalname || '').toLowerCase();
    const ok = allowedMimes.includes(file.mimetype) || allowedExtensions.includes(ext);
    cb(ok ? null : new Error('只支持 JPG、PNG 或 WEBP 图片'), ok);
  }
});

const squarePresets = [
  ['hero-white', '商品主图（白底封面图）', '纯白背景，产品居中完整展示，主体突出，画面干净，有轻微自然阴影，符合电商平台主图规范。'],
  ['premium-scene', '高级场景展示图', '产品结合高级场景展示，空间简洁，构图高级，具有品牌宣传感，适合作为商品轮播展示图。'],
  ['selling-points', '卖点展示图', '突出产品核心优势，体现功能、材质、产地或亮点，画面留出适合后期添加卖点文案的位置。'],
  ['detail-closeup', '细节特写图', '局部放大产品细节，展示材质纹理、包装细节、标签信息或做工特写，体现品质感。'],
  ['usage-scene', '生活方式使用场景图', '展示产品真实使用场景，自然、有生活氛围、有代入感，背景简洁，产品仍是唯一明确主体。']
].map(([id, name, prompt]) => ({ id, name, prompt, type: 'square-image' }));

const categories = {
  wine: {
    name: '进口红酒',
    placeholder: '例如：澳大利亚进口，750ml，6瓶整箱装，礼盒包装',
    style: '高端、商务、进口酒庄风格、品质感强、高级简洁，适合国企商城视觉调性。',
    focus: '严格参考酒瓶、礼盒、瓶标、酒标、瓶型、瓶身颜色和包装细节。',
    scenes: '酒庄、商务宴请、餐桌饮用、节庆送礼、家庭宴请等高级场景。',
    detail: ['商品视觉 banner，突出酒瓶和礼盒包装。', '品牌介绍，强调进口葡萄酒与产地背景。', '卖点展示：果香浓郁、入口柔顺、酒体饱满、经典葡萄酒风味。', '餐桌饮用场景展示，商务宴请感、自然高级光线。', '瓶身细节与标签特写。', '规格参数展示，如 750ml × 6瓶/箱。', '商务送礼、节庆聚会、家庭宴请适用场景。', '收尾购买引导页。']
  },
  cosmetics: {
    name: '进口化妆品',
    placeholder: '例如：进口护肤精华，保湿修护，礼盒装，适合日常护肤',
    style: '高端美妆、干净通透、轻奢、专业护肤感、国际品牌专柜质感。',
    focus: '严格参考瓶身、盖子、泵头、外盒、标签、材质反光和产品色彩。',
    scenes: '浴室台面、梳妆台、专业护肤、礼盒陈列、柔和自然光等场景。',
    detail: ['商品视觉 banner，突出瓶身与外盒包装。', '品牌与进口背景介绍。', '核心卖点展示，如保湿、修护、细腻肤感、温和配方等，避免夸大功效。', '护肤使用场景。', '瓶身、泵头、质地、标签与包装细节特写。', '规格参数展示。', '自用、送礼、日常护理、旅行携带等适用场景。', '收尾购买引导页。']
  },
  food: {
    name: '进口食品',
    placeholder: '例如：进口曲奇饼干，礼盒装，家庭分享，下午茶点心',
    style: '干净食欲感、进口精品超市风格、真实自然、品质可信、轻商务。',
    focus: '严格参考食品包装、袋盒结构、品牌标签、口味标识和食品本体。',
    scenes: '厨房台面、下午茶、家庭分享、礼盒陈列、进口超市精品感场景。',
    detail: ['商品视觉 banner，突出包装和食品本体。', '进口食品背景与品牌/产地介绍。', '卖点展示，如原料、口味、香气、便携、分享装等。', '食用场景。', '包装细节、食品质感、配料标签或开盒展示。', '规格参数展示。', '家庭、办公室、节庆礼赠、朋友聚会等适用场景。', '收尾购买引导页。']
  },
  baby: {
    name: '母婴用品',
    placeholder: '例如：婴儿洗护套装，温和亲肤，家庭日常护理',
    style: '温和、安全、干净、亲肤、柔软明亮，有品质感但不夸张。',
    focus: '严格参考母婴产品包装、颜色、材质、尺寸比例和安全标识。',
    scenes: '婴儿房、浴室护理台、亲子日常、柔和自然光、干净家庭环境。',
    detail: ['商品视觉 banner，突出产品包装和温和安心感。', '品牌与母婴安全理念介绍。', '卖点展示，如温和、亲肤、便捷、家庭护理等，避免医疗化表达。', '家庭日常使用场景。', '材质、瓶身、包装、安全标识细节特写。', '规格参数展示。', '新手父母、家庭护理、出行携带、送礼等适用场景。', '收尾购买引导页。']
  },
  milkpowder: {
    name: '进口奶粉',
    placeholder: '例如：进口婴幼儿配方奶粉，800g，单罐/整箱装',
    style: '专业营养、进口品质、安心可信、干净高级、母婴商城视觉。',
    focus: '严格参考奶粉罐体、盖子、标签、段位信息、净含量、色彩和包装细节。',
    scenes: '母婴护理台、干净厨房、温馨家庭、专业营养陈列、柔和自然光场景。',
    detail: ['商品视觉 banner，突出奶粉罐和整箱包装。', '品牌与进口背景介绍。', '卖点展示，如进口奶源、营养配方、细腻粉质等，避免医疗功效。', '家庭喂养场景。', '罐身、盖子、标签、粉质或冲调细节特写。', '规格参数展示。', '日常喂养、囤货、送礼、家庭护理等适用场景。', '收尾购买引导页。']
  }
};

function getCategory(id) {
  return categories[id] || categories.wine;
}

function getPresets(categoryId) {
  const category = getCategory(categoryId);
  return [
    {
      id: 'product-suite',
      name: `${category.name}商品套图（5张）`,
      type: 'suite',
      prompt: squarePresets.map((preset, index) => `第${index + 1}张｜${preset.name}：${preset.prompt}`).join('\n')
    },
    {
      id: 'detail-page',
      name: `${category.name}详情页长图（8屏）`,
      type: 'detail-page',
      prompt: category.detail.map((item, index) => `第${index + 1}屏：${item}`).join('\n')
    }
  ];
}

function referenceText(count) {
  return count >= 2
    ? '请综合参考我上传的多张产品图片，由画面内容自行判断主体、包装、角度、细节和质感。'
    : '请以我上传的产品图片作为主体参考。';
}

function buildSquarePrompt({ title, description, style, audience, preset, category, imageCount }) {
  return [
    `${referenceText(imageCount)}为“坪优商城”生成${category.name}商品图片中的其中一张。`,
    '所有图片统一尺寸：1000 × 1000 像素，正方形构图。',
    `品类模板：${category.name}`,
    `产品标题：${title}`,
    description ? `产品描述：${description}` : '',
    audience ? `目标人群：${audience}` : '',
    style ? `品牌风格补充：${style}` : '',
    '',
    '产品还原要求：',
    category.focus,
    '必须保持产品颜色、材质、比例、结构、标签和包装细节一致。禁止改变外形、改变颜色、变形、新增不相关配件或删除产品细节。',
    '',
    '整体视觉风格：',
    category.style,
    `建议场景：${category.scenes}`,
    '',
    '本张图片具体要求：',
    preset.prompt,
    '',
    '最终效果要求：视觉统一、高级、真实，适合坪优商城直接上架使用。'
  ].filter(Boolean).join('\n');
}

function buildDetailPrompt({ title, description, style, audience, preset, category, imageCount }) {
  return [
    `${referenceText(imageCount)}为坪优商城设计完整商品详情页长图。`,
    `品类模板：${category.name}`,
    `商品信息：${title}${description ? `；${description}` : ''}`,
    `整体视觉风格：${category.style}`,
    '适合手机端电商详情页长图，版式高级，画面有品质感，排版清晰，留白舒适，视觉统一。',
    '',
    '详情页结构：',
    preset.prompt,
    '',
    '图片要求：',
    category.focus,
    audience ? `目标人群补充：${audience}` : '',
    style ? `风格补充：${style}` : '',
    '不要虚构夸大功效，不要出现杂乱字体、水印、无关品牌或廉价促销噪音。'
  ].filter(Boolean).join('\n');
}

function buildSinglePrompt({ singlePrompt, imageCount }) {
  return [
    `${referenceText(imageCount)}生成一张单张商品图片。`,
    '用户提示词：',
    singlePrompt,
    '',
    '基础约束：只输出一张完整图片，不需要生成套图，不需要拆分多屏。严格参考上传产品图，尽量保持产品外观、颜色、材质、比例、结构、标签和包装细节一致。'
  ].join('\n');
}

function buildPrompt(args) {
  if (args.preset.type === 'suite') {
    return buildSuitePrompt(args);
  }

  return args.preset.type === 'detail-page' ? buildDetailPrompt(args) : buildSquarePrompt(args);
}

function buildSuitePrompt({ title, description, style, audience, preset, category, imageCount }) {
  return [
    `${referenceText(imageCount)}为“坪优商城”一次性生成一套完整${category.name}商品图片，共 5 张。`,
    '输出要求：请一次输出 5 张独立图片，全部为 1000 × 1000 像素正方形构图，视觉统一，适合商品首页轮播图、商品详情顶部展示图、商城商品列表页展示。',
    `品类模板：${category.name}`,
    `产品标题：${title}`,
    description ? `产品描述：${description}` : '',
    audience ? `目标人群：${audience}` : '',
    style ? `品牌风格补充：${style}` : '',
    '',
    '产品还原要求：',
    category.focus,
    '必须保持产品颜色、材质、比例、结构、标签和包装细节一致。禁止改变外形、改变颜色、变形、新增不相关配件或删除产品细节。',
    '',
    '整体视觉风格：',
    category.style,
    `建议场景：${category.scenes}`,
    '',
    '5 张图片具体要求：',
    preset.prompt,
    '',
    '最终效果要求：1 张主图 + 4 张展示图；整套视觉统一、高级、真实，适合坪优商城直接上架使用。'
  ].filter(Boolean).join('\n');
}

function findChromePath() {
  const localAppData = process.env.LOCALAPPDATA || path.join(process.env.USERPROFILE || '', 'AppData', 'Local');
  return [
    process.env.CHROME_PATH,
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    path.join(localAppData, 'Google\\Chrome\\Application\\chrome.exe')
  ].filter(Boolean).find((candidate) => fs.existsSync(candidate));
}

function openChrome(url) {
  const chromePath = findChromePath();
  const command = chromePath || 'cmd.exe';
  const args = chromePath ? [url] : ['/c', 'start', '""', 'chrome', url];
  spawn(command, args, { detached: true, stdio: 'ignore' }).unref();
}

function demoResult(name, title, prompt) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1000" height="1000"><rect width="100%" height="100%" fill="#f8f8f6"/><rect x="80" y="88" width="840" height="824" rx="24" fill="#fff" stroke="#ded8ce"/><text x="500" y="480" font-family="Arial" font-size="40" text-anchor="middle" fill="#20242a">${name}</text><text x="500" y="540" font-family="Arial" font-size="28" text-anchor="middle" fill="#68707a">${title}</text></svg>`;
  return { url: `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`, prompt };
}

async function generateImage({ uploadedPaths, prompt, preset, title, quality }) {
  if (demoMode) return demoResult(preset.name, title, prompt);

  if (browserMode) {
    return { kind: 'prompt', prompt, automationStatus: 'ready' };
  }

  const response = await openai.images.edit({
    model: imageModel,
    image: uploadedPaths.map((filePath) => fs.createReadStream(filePath)),
    prompt,
    size: preset.type === 'detail-page' ? '1024x1536' : '1024x1024',
    quality,
    n: 1
  });
  const image = response.data?.[0];
  if (!image?.b64_json) throw new Error(`生成 ${preset.name} 失败：接口没有返回图片数据`);

  const fileName = `${Date.now()}-${preset.id}.png`;
  fs.writeFileSync(path.join(generatedDir, fileName), Buffer.from(image.b64_json, 'base64'));
  return { url: `/generated/${fileName}`, prompt };
}

app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    demoMode,
    browserMode,
    chatgptAutomation,
    generationMode: browserMode ? 'browser' : demoMode ? 'demo' : 'api',
    imageModel,
    browserTargetUrl,
    defaultCategory: 'wine',
    maxReferenceImages: 2,
    categories: Object.entries(categories).map(([id, item]) => ({
      id,
      name: item.name,
      descriptionPlaceholder: item.placeholder,
      presets: getPresets(id).map(({ id: presetId, name }) => ({ id: presetId, name }))
    }))
  });
});

app.get('/api/history', (_req, res) => {
  res.json({ items: readHistory() });
});

app.post('/api/generate', upload.array('photos', 2), async (req, res, next) => {
  try {
    const uploadedPaths = (req.files || []).map((file) => file.path);
    const {
      title,
      description = '',
      style = '',
      audience = '',
      quality = 'medium',
      category: categoryId = 'wine',
      outputMode = 'suite',
      singlePrompt = ''
    } = req.body;

    if (!uploadedPaths.length) {
      res.status(400).json({ error: '请至少上传一张产品实拍图，最多两张' });
      return;
    }

    if (outputMode === 'single') {
      if (!singlePrompt.trim()) {
        res.status(400).json({ error: '请填写单张图片提示词' });
        return;
      }
      const prompt = buildSinglePrompt({ singlePrompt: singlePrompt.trim(), imageCount: uploadedPaths.length });
      const sessionKey = createSessionKey({
        mode: 'single',
        photos: uploadedPaths.map(hashFile),
        promptHint: normalizeText(singlePrompt)
      });
      res.json({
        demoMode,
        browserMode,
        imageModel,
        browserTargetUrl,
        category: '单张图片',
        results: [{
          id: 'single-image',
          name: '单张图片',
          sessionKey,
          sourcePhotos: uploadedPaths,
          ...(await generateImage({ uploadedPaths, prompt, preset: { id: 'single-image', name: '单张图片' }, title: '单张图片', quality }))
        }]
      });
      return;
    }

    if (!title?.trim()) {
      res.status(400).json({ error: '请填写产品标题' });
      return;
    }

    const category = getCategory(categoryId);
    const sessionKey = createSessionKey({
      mode: 'suite',
      category: categoryId,
      title: normalizeText(title),
      description: normalizeText(description),
      photos: uploadedPaths.map(hashFile)
    });
    const selected = String(req.body.presets || '').split(',');
    const presets = getPresets(categoryId);
    const chosenPresets = presets.filter((preset) => selected.includes(preset.id));
    const runPresets = chosenPresets.length ? chosenPresets : presets;

    const results = [];
    for (const preset of runPresets) {
      const prompt = buildPrompt({
        title: title.trim(),
        description: description.trim(),
        style: style.trim(),
        audience: audience.trim(),
        preset,
        category,
        imageCount: uploadedPaths.length
      });
      results.push({
        id: preset.id,
        name: preset.name,
        sessionKey,
        sourcePhotos: uploadedPaths,
        ...(await generateImage({ uploadedPaths, prompt, preset, title: title.trim(), quality }))
      });
    }

    res.json({ demoMode, browserMode, imageModel, browserTargetUrl, category: category.name, results });
  } catch (error) {
    next(error);
  }
});

app.post('/api/submit-chatgpt', async (req, res, next) => {
  try {
    if (!browserMode || !chatgptAutomation) {
      res.status(400).json({ error: 'ChatGPT 自动化未启用' });
      return;
    }

    const prompt = String(req.body.prompt || '').trim();
    const sourcePhotos = Array.isArray(req.body.sourcePhotos) ? req.body.sourcePhotos : [];
    const sessionKey = String(req.body.sessionKey || '').trim();
    if (!prompt) {
      res.status(400).json({ error: '缺少提示词' });
      return;
    }
    if (!sourcePhotos.length) {
      res.status(400).json({ error: '缺少参考图' });
      return;
    }

    const safeUploadDir = path.resolve(uploadDir);
    const uploadedPaths = sourcePhotos.map((filePath) => path.resolve(String(filePath)));
    const invalid = uploadedPaths.find((filePath) => !filePath.startsWith(safeUploadDir) || !fs.existsSync(filePath));
    if (invalid) {
      res.status(400).json({ error: '参考图路径无效，请重新上传' });
      return;
    }

    if (sessionKey && sessionKey !== currentChatGPTSessionKey) {
      await resetChatGPTConversation({
        rootDir,
        chromePath: findChromePath(),
        targetUrl: browserTargetUrl
      });
      currentChatGPTSessionKey = sessionKey;
    }

    const automation = await submitToChatGPT({
      rootDir,
      chromePath: findChromePath(),
      targetUrl: browserTargetUrl,
      uploadedPaths,
      prompt
    });

    res.json({
      ok: true,
      automationStatus: 'submitted',
      automationMessage: automation.message,
      captureJobId: automation.captureJobId,
      images: []
    });
  } catch (error) {
    next(error);
  }
});

app.get('/api/chatgpt-capture/:jobId', async (req, res, next) => {
  try {
    const result = await pollChatGPTCapture(req.params.jobId);
    const images = (result.generatedImages || []).map((image) => ({
      url: `/generated/${image.fileName}`,
      fileName: image.fileName
    }));
    if (result.status === 'completed' && images.length && result.shouldWriteHistory) {
      addHistoryRecords(images.map((image) => ({
        id: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
        createdAt: new Date().toISOString(),
        fileName: image.fileName,
        url: image.url
      })));
    }
    res.json({
      status: result.status,
      images
    });
  } catch (error) {
    next(error);
  }
});

app.post('/api/chatgpt-reset', async (_req, res, next) => {
  try {
    await resetChatGPTConversation({
      rootDir,
      chromePath: findChromePath(),
      targetUrl: browserTargetUrl
    });
    currentChatGPTSessionKey = '';
    res.json({ ok: true });
  } catch (error) {
    next(error);
  }
});

app.use((error, _req, res, _next) => {
  console.error(error);
  res.status(500).json({ error: error.message || '生成失败，请检查服务日志' });
});

app.listen(port, host, () => {
  console.log(`Commerce image panel running at http://${host}:${port}`);
  console.log(`Generation mode: ${browserMode ? 'browser' : demoMode ? 'demo' : 'api'}`);
});
