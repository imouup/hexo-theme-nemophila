// SPDX-License-Identifier: GPL-3.0-or-later
const dataEl = document.getElementById('gallery-data');
const artworks = dataEl ? JSON.parse(dataEl.textContent) : [];
const artMap = new Map(artworks.map((item) => [item.id, item]));
const cfg = window.GALLERY_CONFIG || {};

const BASE_HEIGHT = 340; // 等高木桶流基准高度
const MIN_RATIO = 0.85;  // 竖图最小视觉权重，防止竖图被缩得太小

const modal = document.getElementById('x-gallery-modal');
const stageEl = document.getElementById('x-stage');
const mainImg = document.getElementById('x-main-img');
const prevBtn = document.getElementById('x-prev-img');
const nextBtn = document.getElementById('x-next-img');
const counterEl = document.getElementById('x-img-counter');
const xLinkEl = document.getElementById('x-link-x');
const pixivLinkEl = document.getElementById('x-link-pixiv');
const titleEl = document.getElementById('x-art-title');
const descEl = document.getElementById('x-art-desc');
const tagsEl = document.getElementById('x-art-tags');
const dateEl = document.getElementById('x-art-date');
const metaEl = document.getElementById('x-art-meta');
const resEl = document.getElementById('x-art-res');
const sidebarEl = modal?.querySelector('.x-modal-sidebar');

let currentArt = null;
let currentImgIndex = 0;
let mediaLoadToken = 0;
let walineModPromise = null;
let modalWalineInstance = null;

// 1. 渲染时赋予每张卡片随机左右倾斜角 + 等高木桶流（兼容主题 lazyload.js）
function initGalleryCards() {
  const cards = document.querySelectorAll('#gallery-grid .gallery-card');
  let prevSign = Math.random() < 0.5 ? -1 : 1;

  cards.forEach((card) => {
    // 2.2° ~ 5.0° 随机左右倾斜，交替倾向让整体更有画墙感
    const sign = Math.random() < 0.7 ? -prevSign : prevSign;
    prevSign = sign;
    const angle = (sign * (2.2 + Math.random() * 2.8)).toFixed(2);
    card.style.setProperty('--card-tilt', `${angle}deg`);

    const img = card.querySelector('img');
    if (!img) return;

    const applyRatio = () => {
      // 若仍处于主题 lazyload 占位图阶段，先跳过，等真实图片加载完加上 .loaded 再算比例
      if (img.classList.contains('lazyload') && !img.classList.contains('loaded')) {
        return;
      }
      if (!img.naturalWidth || !img.naturalHeight) return;

      const ratio = img.naturalWidth / img.naturalHeight;
      const weight = Math.max(MIN_RATIO, ratio);
      card.style.flexGrow = weight.toFixed(3);
      card.style.flexBasis = `${Math.round(weight * BASE_HEIGHT)}px`;
    };

    img.addEventListener('load', applyRatio);
    // 监听 lazyload.js 添加 .loaded 类名，确保命中浏览器缓存时也能立即触发布局计算
    const mo = new MutationObserver(() => {
      if (img.classList.contains('loaded')) {
        applyRatio();
        mo.disconnect();
      }
    });
    mo.observe(img, { attributes: true, attributeFilter: ['class'] });
    if (img.complete) applyRatio();
  });
}

// 2. 动态加载并切换弹窗内的独立 Waline 实例
function loadWaline() {
  if (!walineModPromise && cfg.walineEnable && cfg.walineServerURL) {
    walineModPromise = import(cfg.walineModuleURL);
  }
  return walineModPromise;
}

async function mountArtWaline(artId) {
  if (!cfg.walineEnable || !cfg.walineServerURL) return;
  const targetPath = `/gallery/?art=${encodeURIComponent(artId)}`;
  const { init } = await loadWaline();

  if (!modalWalineInstance) {
    modalWalineInstance = init({
      el: '#gallery-waline',
      serverURL: cfg.walineServerURL,
      path: targetPath
    });
  } else {
    modalWalineInstance.update({ path: targetPath });
  }
}

// 3. 渲染弹窗左侧图片（支持切图滑动缩小渐出/渐入动画 + 加载中灰色占位 + 自动读取分辨率）
function clearImgAnimClasses() {
  mainImg.classList.remove(
    'is-loading-img',
    'is-leaving-left',
    'is-leaving-right',
    'is-entering-left',
    'is-entering-right'
  );
}

function renderMedia(dir = 0) {
  if (!currentArt) return;
  const imgs = currentArt.images;
  const src = imgs[currentImgIndex] || imgs[0];
  const token = ++mediaLoadToken;

  const isMulti = imgs.length > 1;
  prevBtn.style.display = isMulti && currentImgIndex > 0 ? 'flex' : 'none';
  nextBtn.style.display = isMulti && currentImgIndex < imgs.length - 1 ? 'flex' : 'none';
  counterEl.textContent = isMulti ? `${currentImgIndex + 1} / ${imgs.length}` : '';
  counterEl.style.display = isMulti ? '' : 'none';

  resEl.textContent = (dir === 0 && currentArt.resolution) ? ` · ${currentArt.resolution}` : '';

  const startLoad = () => {
    if (token !== mediaLoadToken) return;

    // 清空旧图并展示灰色加载占位，绝不残留上一张图
    clearImgAnimClasses();
    mainImg.classList.add('is-loading-img');
    mainImg.removeAttribute('src');
    stageEl?.classList.add('is-loading');

    const loader = new Image();
    let handled = false;
    const onReady = () => {
      if (handled || token !== mediaLoadToken) return;
      handled = true;

      if (loader.naturalWidth && loader.naturalHeight) {
        resEl.textContent = ` · ${loader.naturalWidth}×${loader.naturalHeight}`;
      }

      mainImg.src = src;
      mainImg.alt = currentArt.title;
      stageEl?.classList.remove('is-loading');

      clearImgAnimClasses();
      if (dir > 0) mainImg.classList.add('is-entering-right');
      else if (dir < 0) mainImg.classList.add('is-entering-left');

      // 强制回流后移除初始偏移类，触发滑动放大渐入动画
      void mainImg.offsetWidth;
      mainImg.classList.remove('is-entering-right', 'is-entering-left');
    };

    loader.onload = onReady;
    loader.onerror = () => {
      if (token !== mediaLoadToken) return;
      stageEl?.classList.remove('is-loading');
      clearImgAnimClasses();
    };
    loader.src = src;
    if (loader.complete && loader.naturalWidth) {
      onReady();
    }
  };

  if (dir !== 0) {
    clearImgAnimClasses();
    mainImg.classList.add(dir > 0 ? 'is-leaving-left' : 'is-leaving-right');
    window.setTimeout(startLoad, 160);
  } else {
    startLoad();
  }
}

function openArtwork(artId, { pushUrl = true } = {}) {
  const art = artMap.get(artId);
  if (!art || !modal) return;

  currentArt = art;
  currentImgIndex = 0;

  titleEl.textContent = art.title;
  descEl.textContent = art.description;
  descEl.style.display = art.description ? 'block' : 'none';

  tagsEl.innerHTML = '';
  const searchBase = ((typeof HEXO_SETTINGS !== 'undefined' && HEXO_SETTINGS.root) || '/') + 'search/?q=';
  art.tags.forEach((tag) => {
    const link = document.createElement('a');
    link.className = 'x-tag';
    link.href = `${searchBase}${encodeURIComponent(tag)}`;
    link.textContent = `#${tag}`;
    tagsEl.appendChild(link);
  });

  dateEl.textContent = art.date || '';
  metaEl.textContent = art.meta ? ` · ${art.meta}` : '';

  if (xLinkEl) {
    xLinkEl.href = art.x || '#';
    xLinkEl.style.display = art.x ? 'inline-flex' : 'none';
  }
  if (pixivLinkEl) {
    pixivLinkEl.href = art.pixiv || '#';
    pixivLinkEl.style.display = art.pixiv ? 'inline-flex' : 'none';
  }

  renderMedia();
  modal.classList.add('is-open');
  modal.setAttribute('aria-hidden', 'false');
  document.body.style.overflow = 'hidden';
  if (sidebarEl) sidebarEl.scrollTop = 0;

  if (pushUrl) {
    const url = new URL(window.location.href);
    url.searchParams.set('art', art.id);
    window.history.pushState({ artId: art.id }, '', url);
  }

  mountArtWaline(art.id);
}

function closeArtwork({ popUrl = true } = {}) {
  if (!modal || !modal.classList.contains('is-open')) return;
  modal.classList.remove('is-open');
  modal.setAttribute('aria-hidden', 'true');
  document.body.style.overflow = '';
  currentArt = null;

  if (popUrl) {
    const url = new URL(window.location.href);
    if (url.searchParams.has('art')) {
      url.searchParams.delete('art');
      window.history.pushState({}, '', url);
    }
  }
}

// 点击画廊卡片打开 X 详情页（保留 Ctrl/中键新标签打开链接）
document.getElementById('gallery-grid')?.addEventListener('click', (e) => {
  if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
  const card = e.target.closest('.gallery-card');
  if (!card) return;
  e.preventDefault();
  openArtwork(card.dataset.artId);
});

// 搜索页 postlist 中点击画作标题或封面图时，原地弹出 X 详情页不跳走
document.getElementById('postlist')?.addEventListener('click', (e) => {
  if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
  const card = e.target.closest('.post-card--gallery');
  if (!card) return;
  const hitLink = e.target.closest('.post-card-link');
  const hitBanner = e.target.closest('.post-banner');
  if (!hitLink && !hitBanner) return;

  const cardLink = card.querySelector('.post-card-link');
  if (!cardLink) return;
  const artId = new URL(cardLink.href, window.location.origin).searchParams.get('art');
  if (artId && artMap.has(artId)) {
    e.preventDefault();
    openArtwork(artId);
  }
});

// 点击关闭按钮或遮罩/空白模糊区关闭
modal?.querySelectorAll('[data-close]').forEach((el) => {
  el.addEventListener('click', () => closeArtwork());
});

modal?.querySelector('.x-stage')?.addEventListener('click', (e) => {
  if (e.target === e.currentTarget) closeArtwork();
});

// 多图切换
prevBtn?.addEventListener('click', () => {
  if (currentImgIndex > 0) {
    currentImgIndex -= 1;
    renderMedia(-1);
  }
});

nextBtn?.addEventListener('click', () => {
  if (currentArt && currentImgIndex < currentArt.images.length - 1) {
    currentImgIndex += 1;
    renderMedia(1);
  }
});

// 键盘操作：Esc 关闭，← / → 切换多图
document.addEventListener('keydown', (e) => {
  if (!modal?.classList.contains('is-open')) return;
  if (e.key === 'Escape') closeArtwork();
  if (e.key === 'ArrowLeft' && currentImgIndex > 0) {
    currentImgIndex -= 1;
    renderMedia(-1);
  }
  if (e.key === 'ArrowRight' && currentArt && currentImgIndex < currentArt.images.length - 1) {
    currentImgIndex += 1;
    renderMedia(1);
  }
});

// 浏览器前进 / 后退同步弹窗状态
window.addEventListener('popstate', () => {
  const id = new URLSearchParams(window.location.search).get('art');
  if (id && artMap.has(id)) {
    openArtwork(id, { pushUrl: false });
  } else {
    closeArtwork({ popUrl: false });
  }
});

function boot() {
  initGalleryCards();
  const initialId = new URLSearchParams(window.location.search).get('art');
  if (initialId && artMap.has(initialId)) {
    openArtwork(initialId, { pushUrl: false });
  }
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', boot);
} else {
  boot();
}
