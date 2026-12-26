const $ = selector => document.querySelector(selector);
const form = $('form');
const { q, mode, top: count } = form.elements;
const article = $('article');
const dialog = $('dialog');
const field = { id: '编号', command: '命令', title: '标题', body: '正文', figure: '图注', fts: '分词' };
const bookName = code => code === 'u' ? '用户指南' : '高级参考手册';
const pages = hit => hit.startPage === hit.endPage ? hit.startPage : hit.startPage + '–' + hit.endPage;
const url = image => '/image/' + image.imageId;
let report, request, language = 'both', tab = 'blocks', selected = 0, slides = [], slide = 0;

function el(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}
function titles(node, hit, heading = false) {
  const primary = language === 'en' ? hit.titleEn : hit.titleZh;
  node.append(el(heading ? 'h1' : 'strong', primary));
  if (language === 'both') node.append(el(heading ? 'p' : 'span', hit.titleEn, heading ? 'subtitle' : 'english'));
}
function source(id, book, page, range, kind) {
  const meta = el('div', undefined, 'meta');
  const pdf = el('a', '原页 ↗');
  pdf.href = '/pdf/' + book + '#page=' + page;
  pdf.target = '_blank';
  pdf.rel = 'noopener';
  meta.append(el('span', id, 'code'), el('span', [kind, bookName(book), 'PDF ' + range].join(' · ')), pdf);
  article.append(meta);
}
function choose(index) {
  selected = index;
  $('#hits [aria-current=true]')?.removeAttribute('aria-current');
  $('#hits').children[index]?.setAttribute('aria-current', 'true');
  article.replaceChildren();
  if (tab === 'blocks') showBlock(report.results[index]);
  else showPicture(report.imageResults[index]);
  article.scrollTop = 0;
}
function render() {
  if (!report) return;
  const pictureMode = tab === 'pictures';
  $('#blocks').setAttribute('aria-pressed', String(!pictureMode));
  $('#pictures').setAttribute('aria-pressed', String(pictureMode));
  $('#blocks span').textContent = report.results.length;
  $('#pictures span').textContent = report.imageResults.length;
  const hits = pictureMode ? report.imageResults : report.results;
  const list = $('#hits');
  list.replaceChildren();
  article.replaceChildren();
  if (!hits.length) {
    article.append(el('p', '没有匹配项，试试更短的关键词或命令名。', 'empty'));
    return;
  }
  hits.forEach((hit, i) => {
    const button = el('button', undefined, 'hit');
    const info = el('span', undefined, 'info');
    const ref = pictureMode ? hit.refs[0] : hit;
    titles(info, ref);
    const detail = pictureMode
      ? 'PDF ' + ref.page + (hit.score == null ? ' · 配图' : ' · 相似度 ' + hit.score.toFixed(4))
      : hit.kind + ' · PDF ' + pages(hit) + (hit.images.length ? ' · ' + hit.images.length + ' 张图' : '');
    info.append(el('small', ref.id + ' · ' + detail));
    button.append(el('span', String(i + 1).padStart(2, '0'), 'rank'), info);
    if (pictureMode) {
      const thumbnail = el('img');
      thumbnail.alt = '';
      thumbnail.src = url(hit);
      thumbnail.loading = 'lazy';
      button.append(thumbnail);
    }
    button.onclick = () => choose(i);
    list.append(button);
  });
  choose(selected);
  const current = list.children[selected];
  list.scrollTop = current.offsetTop - list.children[0].offsetTop;
}

function gallery(images) {
  slides = images;
  if (!images.length) return;
  const title = el('div', undefined, 'galleryTitle');
  title.append(el('h2', '手册原图 · ' + images.length), el('small', '点击放大'));
  const grid = el('div', undefined, 'gallery');
  images.forEach((image, i) => {
    const figure = el('figure', undefined, images.length === 1 || !image.ordinal ? 'wide' : '');
    const button = el('button');
    const img = el('img');
    img.src = url(image);
    img.alt = label(image);
    button.append(img);
    button.onclick = () => { displaySlide(i); dialog.showModal(); };
    const caption = el('figcaption');
    caption.append(el('span', img.alt), el('span', '↗'));
    figure.append(button, caption);
    grid.append(figure);
  });
  article.append(title, grid);
}
function label(image) {
  return 'PDF ' + image.page + ' · ' + (image.ordinal ? '图 ' + image.ordinal : '原文版面');
}
function showBlock(hit) {
  source(hit.id, hit.bookId, hit.startPage, pages(hit), hit.kind);
  titles(article, hit, true);
  const badges = el('div', undefined, 'ranks');
  const { text, vector } = hit;
  if (text) badges.append(el('span', 'keyword #' + text.rank + ' · ' + field[text.field]));
  if (vector) {
    const lang = vector.language === 'zh' ? '中文' : '英文';
    badges.append(el('span', 'vector #' + vector.rank + ' · ' + lang + ' ' + vector.score.toFixed(4), 'vector'));
  }
  article.append(badges);
  // Chinese and English descriptions aid search. Keep original text, key images and formulas visible when switching languages.
  if (hit.original != null) article.append(el('h2', '检索索引'));
  if (language !== 'en') article.append(el('p', hit.bodyZh, 'bodyText'));
  if (language !== 'zh') article.append(el('p', hit.bodyEn, 'bodyText'));
  if (hit.original) {
    const transcript = el('details');
    transcript.append(el('summary', '查看原文文字层 · 公式与按键以原版图为准'),
      el('div', hit.original, 'original'));
    // Prefer the original layout when PDF math and key fonts use private-use glyphs.
    transcript.open = !hit.images.some(image => image.ordinal === 0);
    article.append(transcript);
  }
  gallery(hit.images);
  if (hit.figureNotes.length) {
    const notes = el('details');
    notes.append(el('summary', '查看页级图注'));
    for (const note of hit.figureNotes) {
      const text = language === 'both' ? note.zh + '\n' + note.en : note[language];
      notes.append(el('p', 'PDF ' + note.page + '　' + text));
    }
    article.append(notes);
  }
  const details = el('details');
  const lines = [hit.chapter];
  if (text?.titleTerms.length) lines.push('标题命中词  ' + text.titleTerms.join('、'));
  if (text?.bm25 != null) lines.push('全文 BM25  ' + text.bm25.toFixed(4) + '（越低越靠前）');
  if (vector) {
    lines.push('段落余弦  ' + vector.bodyScore.toFixed(4));
    if (vector.titleScore != null) lines.push('独立标题余弦  ' + vector.titleScore.toFixed(4));
  }
  if (report.mode === 'hybrid') lines.push('精确编号与命令优先，其他条目按关键词和向量的倒数名次融合。');
  details.append(el('summary', '检索详情'), el('p', lines.join('\n')));
  article.append(details);
}
function showPicture(hit) {
  const ref = hit.refs[0];
  source(ref.id, ref.book, ref.page, ref.page, '图片');
  titles(article, ref, true);
  const badges = el('div', undefined, 'ranks');
  badges.append(el('span', hit.score == null ? '关键词命中块的配图' : '图像vector #' + (selected + 1) + ' · ' + hit.score.toFixed(4), 'vector'));
  article.append(badges);
  gallery([{ imageId: hit.imageId, page: ref.page, ordinal: ref.ordinal }]);
  article.querySelector('figure').classList.add('preview');
  for (const item of hit.refs) {
    const link = el('a', '查看知识块 ' + item.id + ' · PDF ' + item.page + ' ↗', 'ref');
    link.href = '/?q=' + encodeURIComponent(item.id) + '&mode=text';
    article.append(link);
  }
}

function displaySlide(index) {
  slide = (index + slides.length) % slides.length;
  const image = slides[slide];
  $('#canvas').classList.remove('zoom');
  $('#canvas img').src = url(image);
  $('#canvas img').alt = label(image);
  $('#caption').textContent = label(image) + '　' + (slide + 1) + '/' + slides.length;
  $('#prev').hidden = $('#next').hidden = slides.length === 1;
}
$('#prev').onclick = () => displaySlide(slide - 1);
$('#next').onclick = () => displaySlide(slide + 1);
$('#close').onclick = () => dialog.close();
$('#canvas').onclick = () => $('#canvas').classList.toggle('zoom');
dialog.onkeydown = e => {
  if (e.key === 'ArrowLeft') displaySlide(slide - 1);
  if (e.key === 'ArrowRight') displaySlide(slide + 1);
};
dialog.onclick = e => { if (e.target === dialog) dialog.close(); };

// Keyword results have no image score. Follow block order and keep all citations for each linked image.
function linkedPictures(hits) {
  const byId = new Map();
  for (const h of hits) for (const image of h.images) {
    const { imageId, page, ordinal } = image;
    if (!byId.has(imageId)) byId.set(imageId, { imageId, refs: [] });
    byId.get(imageId).refs.push({ id: h.id, page, ordinal, book: h.bookId, titleZh: h.titleZh, titleEn: h.titleEn });
  }
  return Array.from(byId.values());
}

async function run() {
  const query = q.value.trim();
  if (!query) { q.focus(); return; }
  request?.abort();
  const current = request = new AbortController();
  const params = new URLSearchParams({ q: query, mode: mode.value, top: count.value });
  history.replaceState(null, '', '?' + params);
  const message = $('#message');
  const start = performance.now();
  message.textContent = mode.value === 'text' ? '正在查找关键词…' : '正在本机检索双语段落和图片…';
  message.className = 'busy';
  $('#elapsed').textContent = '';
  // Only the latest response can supply evidence for the current query.
  report = null;
  $('#hits').replaceChildren();
  article.replaceChildren();
  $('#blocks span').textContent = $('#pictures span').textContent = '';
  try {
    const response = await fetch('/api/search?' + params, { signal: current.signal });
    const data = await response.json();
    if (request !== current) return;
    if (!response.ok) throw new Error(data.error);
    report = data;
    if (report.mode === 'text') report.imageResults = linkedPictures(report.results);
    message.textContent = report.fallback || '';
    $('#elapsed').textContent = ((performance.now() - start) / 1000).toFixed(2) + ' s';
    if (tab === 'pictures' && !report.imageResults.length) tab = 'blocks';
    selected = 0;
    render();
  } catch (error) {
    if (!current.signal.aborted) message.textContent = error.message;
  } finally {
    if (request === current) message.className = '';
  }
}
for (const button of document.querySelectorAll('nav button')) {
  button.onclick = () => { tab = button.id; selected = 0; render(); };
}
for (const button of document.querySelectorAll('[data-lang]')) {
  button.onclick = () => {
    language = button.dataset.lang;
    for (const b of document.querySelectorAll('[data-lang]')) b.setAttribute('aria-pressed', String(b === button));
    render();
  };
}
form.onsubmit = event => { event.preventDefault(); run(); };
mode.onchange = count.onchange = run;
const params = new URLSearchParams(location.search);
q.value = params.get('q') || '随机矩阵';
for (const select of [mode, count]) {
  const value = params.get(select.name);
  if (Array.from(select.options).some(o => o.value === value)) select.value = value;
}
run();
