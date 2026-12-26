import { contentLanguages, labels, viewerSettings } from './locale.js';

const $ = selector => document.querySelector(selector);
const form = $('form');
const { q, mode, top: count } = form.elements;
const article = $('article');
const dialog = $('dialog');
const language = $('#language');
const body = $('#bodyLanguage');
const settings = viewerSettings(new URLSearchParams(location.search));
const pages = hit => hit.startPage === hit.endPage ? hit.startPage : hit.startPage + '–' + hit.endPage;
const url = image => '/image/' + image.imageId;
let copy, languages, notice = '';
let report, request, tab = 'blocks', selected = 0, slides = [], slide = 0;

function status(key) {
  notice = key;
  const busy = key === 'finding' || key === 'searching';
  $('#message').className = busy ? 'busy' : '';
  $('#message').textContent = busy ? copy[key] : copy.errors[key] ?? '';
}

function localize() {
  copy = labels[settings.lang];
  languages = contentLanguages(settings.lang, settings.body);
  document.documentElement.lang = settings.lang === 'zh' ? 'zh-CN' : 'en';
  document.title = 'HP 50g · ' + copy.searchTitle;
  q.placeholder = copy.placeholder;
  for (const node of document.querySelectorAll('[data-label]')) node.textContent = copy[node.dataset.label];
  for (const node of document.querySelectorAll('[data-aria]')) node.setAttribute('aria-label', copy[node.dataset.aria]);
  for (const option of count.options) option.textContent = copy.top(option.value);
  status(notice);
  render();
}

function el(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}
function titles(node, hit, heading = false) {
  languages.forEach((lang, i) => {
    const title = lang === 'en' ? hit.titleEn : hit.titleZh;
    const item = i === 0 ? el(heading ? 'h1' : 'strong', title)
      : el(heading ? 'p' : 'span', title, heading ? 'subtitle' : 'secondary');
    item.lang = lang;
    node.append(item);
  });
}
function source(id, book, page, range, kind) {
  const meta = el('div', undefined, 'meta');
  const pdf = el('a', copy.source);
  pdf.href = '/pdf/' + book + '?lang=' + settings.lang + '#page=' + page;
  pdf.target = '_blank';
  pdf.rel = 'noopener';
  meta.append(el('span', id, 'code'), el('span', [kind, copy.books[book] ?? book, 'PDF ' + range].join(' · ')), pdf);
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
  $('#blocks .count').textContent = report.results.length;
  $('#pictures .count').textContent = report.imageResults.length;
  const hits = pictureMode ? report.imageResults : report.results;
  const list = $('#hits');
  list.replaceChildren();
  article.replaceChildren();
  if (!hits.length) {
    article.append(el('p', copy.empty, 'empty'));
    return;
  }
  hits.forEach((hit, i) => {
    const button = el('button', undefined, 'hit');
    const info = el('span', undefined, 'info');
    const ref = pictureMode ? hit.refs[0] : hit;
    titles(info, ref);
    const detail = pictureMode
      ? 'PDF ' + ref.page + ' · ' + (hit.score == null ? copy.linked : copy.similarity + ' ' + hit.score.toFixed(4))
      : (copy.kinds[hit.kind] ?? hit.kind) + ' · PDF ' + pages(hit) + (hit.images.length ? ' · ' + copy.images(hit.images.length) : '');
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
  title.append(el('h2', copy.gallery + ' · ' + images.length), el('small', copy.enlarge));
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
  return 'PDF ' + image.page + ' · ' + (image.ordinal ? copy.figure + ' ' + image.ordinal : copy.layout);
}
function showBlock(hit) {
  source(hit.id, hit.bookId, hit.startPage, pages(hit), copy.kinds[hit.kind] ?? hit.kind);
  titles(article, hit, true);
  const badges = el('div', undefined, 'ranks');
  const { text, vector } = hit;
  if (text) badges.append(el('span', copy.text + ' #' + text.rank + ' · ' + copy.fields[text.field]));
  if (vector) {
    const lang = vector.language === 'zh' ? copy.chinese : copy.english;
    badges.append(el('span', copy.vector + ' #' + vector.rank + ' · ' + lang + ' ' + vector.score.toFixed(4), 'vector'));
  }
  article.append(badges);
  // Chinese and English descriptions aid search. Keep original text, key images and formulas visible when switching languages.
  if (hit.original != null) article.append(el('h2', copy.index));
  for (const lang of languages) {
    const paragraph = el('p', lang === 'en' ? hit.bodyEn : hit.bodyZh, 'bodyText');
    paragraph.lang = lang;
    article.append(paragraph);
  }
  if (hit.original) {
    const transcript = el('details');
    const original = el('div', hit.original, 'original');
    original.lang = 'en';
    transcript.append(el('summary', copy.transcript), original);
    // Prefer the original layout when PDF math and key fonts use private-use glyphs.
    transcript.open = !hit.images.some(image => image.ordinal === 0);
    article.append(transcript);
  }
  gallery(hit.images);
  if (hit.figureNotes.length) {
    const notes = el('details');
    notes.append(el('summary', copy.notes));
    for (const note of hit.figureNotes) {
      const paragraph = el('p', 'PDF ' + note.page + '  ');
      for (const lang of languages) {
        const caption = el('span', note[lang]);
        caption.lang = lang;
        if (lang !== languages[0]) paragraph.append(el('br'));
        paragraph.append(caption);
      }
      notes.append(paragraph);
    }
    article.append(notes);
  }
  const details = el('details');
  const lines = [hit.chapter];
  if (text?.titleTerms.length) lines.push(copy.terms + '  ' + text.titleTerms.join(copy.separator));
  if (text?.bm25 != null) lines.push(copy.bm25 + '  ' + text.bm25.toFixed(4) + ' ' + copy.lower);
  if (vector) {
    lines.push(copy.passage + '  ' + vector.bodyScore.toFixed(4));
    if (vector.titleScore != null) lines.push(copy.title + '  ' + vector.titleScore.toFixed(4));
  }
  if (report.mode === 'hybrid') lines.push(copy.fusion);
  details.append(el('summary', copy.ranking), el('p', lines.join('\n')));
  article.append(details);
}
function showPicture(hit) {
  const ref = hit.refs[0];
  source(ref.id, ref.book, ref.page, ref.page, copy.image);
  titles(article, ref, true);
  const badges = el('div', undefined, 'ranks');
  badges.append(el('span', hit.score == null ? copy.attached : copy.imageRank + ' #' + (selected + 1) + ' · ' + hit.score.toFixed(4), 'vector'));
  article.append(badges);
  gallery([{ imageId: hit.imageId, page: ref.page, ordinal: ref.ordinal }]);
  article.querySelector('figure').classList.add('preview');
  for (const item of hit.refs) {
    const link = el('a', copy.view + ' ' + item.id + ' · PDF ' + item.page + ' ↗', 'ref');
    link.href = '/?' + new URLSearchParams({ ...settings, q: item.id, mode: 'text' });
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

function updateURL() {
  history.replaceState(null, '', '?' + new URLSearchParams(settings));
}

async function run() {
  const query = q.value.trim();
  if (!query) { q.focus(); return; }
  request?.abort();
  const current = request = new AbortController();
  Object.assign(settings, { q: query, mode: mode.value, top: count.value });
  updateURL();
  const params = new URLSearchParams({ q: query, mode: mode.value, top: count.value, lang: settings.lang });
  const start = performance.now();
  status(mode.value === 'text' ? 'finding' : 'searching');
  $('#elapsed').textContent = '';
  // Only the latest response can supply evidence for the current query.
  report = null;
  $('#hits').replaceChildren();
  article.replaceChildren();
  $('#blocks .count').textContent = $('#pictures .count').textContent = '';
  let response, data;
  try {
    response = await fetch('/api/search?' + params, { signal: current.signal });
    data = await response.json();
  } catch {
    if (!current.signal.aborted) status('connection_failed');
    return;
  }
  if (request !== current) return;
  if (!response.ok) {
    status(Object.hasOwn(copy.errors, data.code) ? data.code : 'search_failed');
    return;
  }
  report = data;
  if (report.mode === 'text') report.imageResults = linkedPictures(report.results);
  status(report.fallback ? 'vector_fallback' : '');
  $('#elapsed').textContent = ((performance.now() - start) / 1000).toFixed(2) + ' s';
  if (tab === 'pictures' && !report.imageResults.length) tab = 'blocks';
  selected = 0;
  render();
}
for (const button of document.querySelectorAll('nav button')) {
  button.onclick = () => { tab = button.id; selected = 0; render(); };
}
language.onchange = body.onchange = () => {
  // Change only the display. Keep the last submitted search, even while the user edits a new query.
  settings.lang = language.value;
  settings.body = body.value;
  updateURL();
  localize();
};
form.onsubmit = event => { event.preventDefault(); run(); };
mode.onchange = count.onchange = run;
language.value = settings.lang;
body.value = settings.body;
q.value = settings.q;
mode.value = settings.mode;
if (!Array.from(count.options).some(o => o.value === settings.top)) count.add(new Option('', settings.top));
count.value = settings.top;
localize();
run();
