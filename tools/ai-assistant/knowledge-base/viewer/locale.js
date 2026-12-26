// Keep display names separate from database keys, ranking fields and source passages.
export const labels = {
  en: {
    searchTitle: 'Manual search', local: 'Local index', ui: 'Interface', body: 'Content',
    english: 'English', chinese: 'Chinese', both: 'Both',
    query: 'Search query', placeholder: 'English, Chinese, command or block ID',
    mode: 'Search mode', hybrid: 'Hybrid', text: 'Keyword', vector: 'Vector',
    count: 'Number of results', top: n => 'Top ' + n, search: 'Search',
    resultType: 'Result type', blocks: 'Blocks', pictures: 'Images', details: 'Result details',
    preview: 'View original image', previous: 'Previous image', next: 'Next image', close: 'Close',
    zoom: 'Toggle between zoom and fit to window',
    example: 'random matrix', searching: 'Searching local passages and images…', finding: 'Searching by keyword…',
    empty: 'No matches. Try a shorter keyword or a command name.',
    books: { u: "User's Guide", a: "Advanced User's Reference" },
    kinds: { 专题: 'Topic', 命令: 'Command', 指南: 'Guide', 路径: 'Menu path' },
    fields: { id: 'ID', command: 'command', title: 'title', body: 'body', figure: 'caption', fts: 'tokens' },
    source: 'Open PDF ↗', linked: 'Linked image', similarity: 'Similarity',
    images: n => n + (n === 1 ? ' image' : ' images'), gallery: 'Manual images', enlarge: 'Click to enlarge',
    figure: 'Figure', layout: 'Page layout', index: 'Search index',
    transcript: 'PDF text layer · Check the page image for formulas and key legends',
    notes: 'Page captions', ranking: 'Search details', terms: 'Matching title terms', separator: ', ',
    bm25: 'Full-text BM25', lower: '(lower ranks first)', passage: 'Passage cosine', title: 'Title cosine',
    fusion: 'Exact IDs and commands rank first. Other results use reciprocal rank fusion of keyword and vector matches.',
    image: 'Image', attached: 'Image from a keyword match', imageRank: 'Image vector', view: 'View block',
    errors: {
      invalid_query: 'Enter a query between 1 and 512 characters long.',
      invalid_mode: 'Invalid search mode.',
      invalid_top: 'The result count must be an integer between 1 and 50.',
      invalid_range: 'The requested range is outside the manual.',
      local_only: 'Only same-origin requests on this computer are allowed.',
      get_only: 'Only GET requests are supported.',
      not_found: 'Resource not found.',
      file_missing: 'Local file not found.',
      search_failed: 'Could not read or search the local manuals.',
      vector_failed: 'Local vector search is unavailable. Check the MLX environment and model.',
      vector_fallback: 'Using keyword search because local vector search is unavailable. Check the MLX environment and model.',
      connection_failed: 'Could not reach the local search service. Check that the server is running.',
    },
  },
  zh: {
    searchTitle: '手册检索', local: '本地知识库', ui: '界面语言', body: '正文语言',
    english: '英文', chinese: '中文', both: '双语',
    query: '查询内容', placeholder: '输入中文、English、命令名或知识块编号',
    mode: '检索方式', hybrid: '混合检索', text: '关键词', vector: '向量检索',
    count: '结果数', top: n => '前 ' + n + ' 条', search: '检索',
    resultType: '检索结果类型', blocks: '知识块', pictures: '图片', details: '命中详情',
    preview: '查看原图', previous: '上一张', next: '下一张', close: '关闭', zoom: '切换放大和适应窗口',
    example: '随机矩阵', searching: '正在本机检索双语段落和图片…', finding: '正在查找关键词…',
    empty: '没有匹配项，试试更短的关键词或命令名。',
    books: { u: '用户指南', a: '高级参考手册' },
    kinds: { 专题: '专题', 命令: '命令', 指南: '指南', 路径: '路径' },
    fields: { id: '编号', command: '命令', title: '标题', body: '正文', figure: '图注', fts: '分词' },
    source: '原页 ↗', linked: '配图', similarity: '相似度',
    images: n => n + ' 张图', gallery: '手册原图', enlarge: '点击放大',
    figure: '图', layout: '原文版面', index: '检索索引',
    transcript: '查看原文文字层 · 公式与按键以原版图为准',
    notes: '查看页级图注', ranking: '检索详情', terms: '标题命中词', separator: '、',
    bm25: '全文 BM25', lower: '（越低越靠前）', passage: '段落余弦', title: '独立标题余弦',
    fusion: '精确编号与命令优先，其他条目按关键词和向量的倒数名次融合。',
    image: '图片', attached: '关键词命中块的配图', imageRank: '图像向量', view: '查看知识块',
    errors: {
      invalid_query: '请输入 1 到 512 个字符的查询',
      invalid_mode: '检索模式无效',
      invalid_top: '结果数须为 1 到 50 的整数',
      invalid_range: '请求范围超出手册长度',
      local_only: '仅允许本机同源访问',
      get_only: '仅支持 GET',
      not_found: '资源不存在',
      file_missing: '本地资源不存在',
      search_failed: '本地手册读取或检索失败',
      vector_failed: '本地向量检索不可用。请检查 MLX 环境和模型。',
      vector_fallback: '本地向量检索不可用，已使用关键词。请检查 MLX 环境和模型。',
      connection_failed: '无法连接本地检索服务，请检查服务是否正在运行。',
    },
  },
};

export function interfaceLanguage(value) {
  return ['zh', 'zh-CN', 'zh-Hans'].includes(value) ? 'zh' : 'en';
}

export function validCount(value) {
  return /^[1-9]\d?$/.test(value) && Number(value) <= 50;
}

export function viewerSettings(params) {
  const lang = interfaceLanguage(params.get('lang'));
  const body = params.get('body');
  const mode = params.get('mode');
  const top = params.get('top');
  return {
    lang,
    body: ['en', 'zh', 'both'].includes(body) ? body : lang,
    q: params.get('q')?.trim() || labels[lang].example,
    mode: ['hybrid', 'text', 'vector'].includes(mode) ? mode : 'hybrid',
    top: validCount(top) ? top : '10',
  };
}

// Bilingual descriptions lead with the interface language. Source text is always verbatim.
export function contentLanguages(lang, body) {
  if (body !== 'both') return [body];
  return lang === 'zh' ? ['zh', 'en'] : ['en', 'zh'];
}
