// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';

const fs = require('fs');
const path = require('path');
const readline = require('readline');
const yfm = require('hexo-front-matter');

function getToday() {
  const now = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

function genDefaultId() {
  return String(Date.now());
}

// 零依赖读取本地图片分辨率（支持 PNG / JPEG / GIF / WebP）
function parseImageSize(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 24) return null;

  // PNG
  if (
    buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47 &&
    buf[4] === 0x0d && buf[5] === 0x0a && buf[6] === 0x1a && buf[7] === 0x0a
  ) {
    return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
  }

  // GIF
  const header6 = buf.toString('ascii', 0, 6);
  if (header6 === 'GIF87a' || header6 === 'GIF89a') {
    return { width: buf.readUInt16LE(6), height: buf.readUInt16LE(8) };
  }

  // WebP
  if (buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') {
    const chunk = buf.toString('ascii', 12, 16);
    if (chunk === 'VP8 ' && buf.length >= 30) {
      return {
        width: buf.readUInt16LE(26) & 0x3fff,
        height: buf.readUInt16LE(28) & 0x3fff
      };
    }
    if (chunk === 'VP8L' && buf.length >= 25) {
      const bits = buf.readUInt32LE(21);
      return {
        width: (bits & 0x3fff) + 1,
        height: ((bits >> 14) & 0x3fff) + 1
      };
    }
    if (chunk === 'VP8X' && buf.length >= 30) {
      return {
        width: 1 + buf.readUIntLE(24, 3),
        height: 1 + buf.readUIntLE(27, 3)
      };
    }
  }

  // JPEG
  if (buf[0] === 0xff && buf[1] === 0xd8) {
    let offset = 2;
    while (offset + 4 < buf.length) {
      if (buf[offset] !== 0xff) break;
      while (offset < buf.length && buf[offset] === 0xff) offset++;
      if (offset >= buf.length) break;
      const marker = buf[offset++];

      if (marker === 0xd8 || marker === 0xd9 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
        continue;
      }
      if (offset + 2 > buf.length) break;
      const segLen = buf.readUInt16BE(offset);
      if (segLen < 2) break;

      const isSof =
        (marker >= 0xc0 && marker <= 0xc3) ||
        (marker >= 0xc5 && marker <= 0xc7) ||
        (marker >= 0xc9 && marker <= 0xcb) ||
        (marker >= 0xcd && marker <= 0xcf);
      if (isSof && offset + 7 <= buf.length) {
        return {
          height: buf.readUInt16BE(offset + 3),
          width: buf.readUInt16BE(offset + 5)
        };
      }
      offset += segLen;
    }
  }

  return null;
}

function readLocalImageResolution(sourceDir, imgPath) {
  if (!imgPath || /^(https?:)?\/\//i.test(imgPath)) return '';
  try {
    const cleanRel = imgPath.replace(/^\/+/, '');
    const fullPath = path.join(sourceDir, cleanRel);
    if (!fs.existsSync(fullPath)) return '';
    // 读取前 64KB 足够覆盖绝大多数图片的文件头与 EXIF
    const fd = fs.openSync(fullPath, 'r');
    try {
      const buf = Buffer.alloc(65536);
      const bytesRead = fs.readSync(fd, buf, 0, buf.length, 0);
      const size = parseImageSize(buf.subarray(0, bytesRead));
      return size ? `${size.width}×${size.height}` : '';
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return '';
  }
}

function createPrompter() {
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout
  });
  const ask = (question, defaultVal = '') =>
    new Promise((resolve) => {
      const hint = defaultVal ? ` (${defaultVal})` : '';
      rl.question(`${question}${hint}: `, (answer) => {
        resolve(answer.trim() || defaultVal);
      });
    });
  return { ask, close: () => rl.close() };
}

function loadGalleryFile(filePath) {
  if (!fs.existsSync(filePath)) {
    return {
      title: 'Gallery',
      date: getToday(),
      layout: 'gallery',
      subtitle: '',
      gallery_list: [],
      _content: ''
    };
  }
  const raw = fs.readFileSync(filePath, 'utf8');
  const data = yfm.parse(raw);
  if (!data.layout) data.layout = 'gallery';
  if (data.subtitle === undefined) data.subtitle = '';
  if (!Array.isArray(data.gallery_list)) data.gallery_list = [];
  return data;
}

function saveGalleryFile(filePath, data) {
  const isNew = !fs.existsSync(filePath);
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const output = yfm.stringify(data, { prefixSeparator: true });
  fs.writeFileSync(filePath, output, 'utf8');
  if (isNew) {
    console.log(`📄 未检测到 gallery 页面，已自动新建: ${filePath}`);
  }
}

hexo.extend.console.register(
  'nemogallery',
  'Manage Nemophila gallery artworks (init / add / list / remove)',
  {
    usage: '<init|add|list|remove> [options]',
    options: [
      { name: '-t, --title', desc: '画作标题' },
      { name: '-i, --images', desc: '图片路径或 URL，多张用逗号分隔' },
      { name: '--id', desc: '可选：自定义唯一 ID（默认自动按时间戳生成）' },
      { name: '-d, --desc', desc: '画作配文' },
      { name: '--tags', desc: '标签，多个用逗号分隔' },
      { name: '-m, --meta', desc: '绘图软件/备注，如 Procreate / CSP' },
      { name: '--date', desc: '日期，默认今天 YYYY-MM-DD' },
      { name: '--x', desc: '可选：X (Twitter) 作品链接' },
      { name: '--pixiv', desc: '可选：Pixiv 作品链接' }
    ]
  },
  async function (args) {
    const action = args._[0] || 'list';
    const filePath = path.join(this.source_dir, 'gallery', 'index.md');
    const data = loadGalleryFile(filePath);

    // 1. init：新建或规范化现有 gallery/index.md
    if (action === 'init') {
      const existed = fs.existsSync(filePath);
      saveGalleryFile(filePath, data);
      if (existed) {
        console.log(`✅ 已规范化现有 gallery 文件: ${filePath}`);
      }
      return;
    }

    // 2. list：列出已有画作
    if (action === 'list') {
      if (data.gallery_list.length === 0) {
        console.log('Gallery 目前还没有画作，试试运行: npx hexo nemogallery add');
        return;
      }
      data.gallery_list.forEach((item, idx) => {
        const count = Array.isArray(item.images)
          ? item.images.length
          : (item.image ? 1 : 0);
        console.log(`[${idx + 1}] ${item.id} | ${item.title} | ${item.date || '-'} | ${count}张图`);
      });
      return;
    }

    // 3. remove：按 id 删除画作
    if (action === 'remove') {
      const targetId = args._[1] || args.id;
      if (!targetId) {
        console.log('请提供要删除的画作 ID，例如: npx hexo nemogallery remove <id>');
        return;
      }
      const before = data.gallery_list.length;
      data.gallery_list = data.gallery_list.filter(
        (item) => String(item.id) !== String(targetId)
      );
      if (data.gallery_list.length === before) {
        console.log(`未找到 ID 为 "${targetId}" 的画作。`);
        return;
      }
      saveGalleryFile(filePath, data);
      console.log(`🗑️ 已删除画作: ${targetId}`);
      return;
    }

    // 4. add：交互式或命令行参数添加画作
    if (action === 'add') {
      let title = args.t || args.title || '';
      let imagesRaw = args.i || args.images || '';
      let description = args.d || args.desc || '';
      let tagsRaw = args.tags || '';
      let meta = args.m || args.meta || '';
      let date = args.date || '';
      let xUrl = args.x || '';
      let pixivUrl = args.pixiv || '';

      // 缺少必填参数时进入交互模式
      if (!title || !imagesRaw) {
        const prompt = createPrompter();
        try {
          if (!title) title = await prompt.ask('画作标题');
          if (!imagesRaw) imagesRaw = await prompt.ask('图片路径/URL（多张用逗号分隔）');
          if (!description) description = await prompt.ask('配文（可选）');
          if (!tagsRaw) tagsRaw = await prompt.ask('标签（可选，逗号分隔）');
          if (!meta) meta = await prompt.ask('绘图软件/备注（可选，如 Procreate / CSP）');
          if (!date) date = await prompt.ask('日期', getToday());
          if (!xUrl) xUrl = await prompt.ask('X 链接（可选）');
          if (!pixivUrl) pixivUrl = await prompt.ask('Pixiv 链接（可选）');
        } finally {
          prompt.close();
        }
      } else {
        date = date || getToday();
      }

      const images = String(imagesRaw)
        .split(/[,，]/)
        .map((s) => s.trim())
        .filter(Boolean);

      if (!title || images.length === 0) {
        console.log('已取消：画作标题和至少一张图片为必填项。');
        return;
      }

      const id = args.id ? String(args.id) : genDefaultId();
      if (data.gallery_list.some((item) => String(item.id) === id)) {
        console.log(`错误：ID "${id}" 已存在，请稍后重试或指定其他 --id。`);
        return;
      }

      const tags = String(tagsRaw)
        .split(/[,，]/)
        .map((s) => s.trim())
        .filter(Boolean);

      const entry = {
        id,
        title: String(title),
        date: String(date)
      };

      if (description) entry.description = String(description);
      if (tags.length > 0) entry.tags = tags;
      const resolution = readLocalImageResolution(this.source_dir, images[0]);
      if (meta) entry.meta = String(meta);
      if (resolution) entry.resolution = resolution;
      if (xUrl) entry.x = String(xUrl);
      if (pixivUrl) entry.pixiv = String(pixivUrl);

      if (images.length === 1) {
        entry.image = images[0];
      } else {
        entry.images = images;
      }

      data.gallery_list.unshift(entry);
      saveGalleryFile(filePath, data);
      console.log(`✅ 已添加画作「${entry.title}」(id: ${entry.id}) 到 ${filePath}`);
      return;
    }

    console.log('用法: npx hexo nemogallery <init|add|list|remove>');
  }
);

// ==========================================
// 将 Gallery 画作接入首页 postlist 与站内搜索（content.json）
// ==========================================
function formatGalleryDate(val) {
  if (!val) return '';
  if (val instanceof Date && !Number.isNaN(val.getTime())) {
    const pad = (n) => String(n).padStart(2, '0');
    return `${val.getFullYear()}-${pad(val.getMonth() + 1)}-${pad(val.getDate())}`;
  }
  return String(val);
}

function toTimestamp(val) {
  if (!val) return 0;
  if (typeof val.valueOf === 'function') {
    const num = Number(val.valueOf());
    if (!Number.isNaN(num)) return num;
  }
  const t = new Date(val).getTime();
  return Number.isNaN(t) ? 0 : t;
}

function getGalleryEntries(hexoInstance) {
  const filePath = path.join(hexoInstance.source_dir, 'gallery', 'index.md');
  if (!fs.existsSync(filePath)) return [];
  const data = loadGalleryFile(filePath);
  const baseUrl = String(hexoInstance.config.url || '').replace(/\/+$/, '');

  return (data.gallery_list || [])
    .map((item, idx) => {
      const imgs = Array.isArray(item.images) && item.images.length
        ? item.images
        : (item.image ? [item.image] : []);
      if (imgs.length === 0) return null;

      const id = String(item.id || `art-${idx + 1}`);
      const dateStr = formatGalleryDate(item.date);
      const itemPath = `gallery/?art=${encodeURIComponent(id)}`;
      const tags = Array.isArray(item.tags) ? item.tags.map(String) : [];
      const desc = item.description ? String(item.description) : '';
      const meta = item.meta ? String(item.meta) : '';

      return {
        id,
        title: item.title ? String(item.title) : '',
        dateStr,
        timestamp: toTimestamp(dateStr),
        path: itemPath,
        permalink: `${baseUrl}/${itemPath}`,
        cover: imgs[0],
        images: imgs,
        excerpt: desc,
        text: [desc, tags.join(' '), meta].filter(Boolean).join(' '),
        tags,
        meta,
        resolution: item.resolution ? String(item.resolution) : '',
        x: item.x ? String(item.x) : '',
        pixiv: item.pixiv ? String(item.pixiv) : ''
      };
    })
    .filter(Boolean);
}

// 1. 提供给详情弹窗（gallery 页 / 搜索页）的画作完整数据
hexo.extend.helper.register('get_gallery_artworks', function () {
  return getGalleryEntries(hexo).map((g) => ({
    id: g.id,
    title: g.title,
    date: g.dateStr,
    description: g.excerpt,
    tags: g.tags,
    meta: g.meta,
    resolution: g.resolution,
    x: g.x,
    pixiv: g.pixiv,
    images: g.images.map((src) => this.url_for(src))
  }));
});

// 2. 注入 content.json：让站内搜索（search.js）自动支持检索画作
function readStream(stream) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    stream.on('data', (chunk) => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)));
    stream.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    stream.on('error', reject);
  });
}

hexo.extend.filter.register('after_generate', async function () {
  const routePath = (this.config.jsonContent && this.config.jsonContent.file) || 'content.json';
  const stream = this.route.get(routePath);
  if (!stream) return;

  const galleryEntries = getGalleryEntries(this);
  if (galleryEntries.length === 0) return;

  try {
    const raw = await readStream(stream);
    const jsonData = JSON.parse(raw);
    const posts = Array.isArray(jsonData.posts) ? jsonData.posts : [];
    const existingPaths = new Set(posts.map((p) => p.path));
    const baseUrl = String(this.config.url || '').replace(/\/+$/, '');

    const galleryJsonPosts = galleryEntries
      .filter((g) => !existingPaths.has(g.path))
      .map((g) => ({
        isGallery: true,
        title: g.title,
        slug: `gallery-${g.id}`,
        date: g.dateStr,
        updated: g.dateStr,
        comments: true,
        path: g.path,
        link: '',
        permalink: g.permalink,
        excerpt: g.excerpt,
        text: g.text,
        author: this.config.author || '',
        cover: g.cover,
        categories: [{ name: 'Gallery', slug: 'gallery', permalink: `${baseUrl}/gallery/` }],
        tags: g.tags.map((t) => ({ name: t, slug: t, permalink: `${baseUrl}/gallery/` }))
      }));

    jsonData.posts = posts
      .concat(galleryJsonPosts)
      .sort((a, b) => toTimestamp(b.date) - toTimestamp(a.date));

    this.route.set(routePath, JSON.stringify(jsonData));
  } catch (err) {
    this.log.warn('[nemogallery] 合并 content.json 失败:', err.message);
  }
});
