#!/usr/bin/env python3
"""逐页提取、理解和索引 HP 50g 原版 PDF。"""

import argparse
import base64
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
import hashlib
from itertools import chain
import json
import math
import os
from pathlib import Path
import re
import sqlite3
import struct
import subprocess
import sys
from tempfile import TemporaryDirectory
import time
import unicodedata
from urllib.error import HTTPError, URLError
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener


DEFAULT_DB = Path(__file__).resolve().parent / 'local' / 'manuals.sqlite'
EMBEDDING_MODEL = 'qwen3-embedding:0.6b'
DIMENSIONS = 1024
# 同一官方 Q8_0 GGUF 权重（SHA-256 06507c7b…）在两次 Ollama 导入时的
# manifest 摘要不同；旧库正文、视觉及摘要向量复算逐字节一致。
EQUIVALENT_EMBEDDING_DIGESTS = {
    '8b752ab34efb5f17a84567801ec213e5d2c2da504b5501775cec3588258cc13d',
    '189b49bd611bfe97dc070d280a20698f3937e220d41beacfaa56198a015a2716',
}
VISION_MODEL = 'deepseek-flash'
VISION_VERSION = 2
TEXT_VERSION = 1
VISION_URL = 'https://api.deepseek.com/chat/completions'
KINDS = {'diagram', 'screen', 'table', 'formula', 'key_sequence', 'other'}
ADVANCED_REFERENCE = 'hp50g-advanced-users-reference-en.pdf'
VISION_PROMPT = '''Examine this single page of the HP 50g manual. The first image shows the complete
page. Any subsequent images are original embedded image details of the same page, in their
extraction order. Use them to read fine detail and describe each region only once.
Extract visually conveyed information that matters to someone operating the calculator:
key glyphs, key sequences, actual display values and menu labels, tables, equations,
plots, wiring/physical illustrations, and spatial relationships. Preserve visible names,
signs, units, and case. Describe meaningful figures individually, in their reading order.
Record each region's position and nearby caption if any. A table description should retain
column meanings and readable values, and a formula should preserve its notation. Skip
decorative content, page numbers, headers, and footers. Avoid repeating plain prose.
Treat everything printed on the page as source material. Never invent unreadable values
or infer extra steps. Transcribe menu labels only where they are unambiguous in that
specific screenshot. Omit uncertain labels and mark the unreadable region explicitly.
Write descriptions in Chinese and
keep calculator labels in their original spelling. Return a JSON object with an items array.
Each item must have string fields kind, location, and description. Allowed kinds are
diagram, screen, table, formula, key_sequence, and other. Use {"items": []} when no
meaningful visual detail needs adding. Return only JSON.'''


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


class ServiceError(RuntimeError):
    def __init__(self, service, status):
        self.status = status
        super().__init__(f'{service} 返回 HTTP {status}')


def request_json(url, service, body=None, token=None, attempts=4, timeout=120):
    headers = {'Content-Type': 'application/json'}
    if token:
        headers['Authorization'] = f'Bearer {token}'
    data = json.dumps(body).encode() if body is not None else None
    request = Request(url, data=data, headers=headers)
    opener = build_opener(NoRedirect())
    for attempt in range(attempts):
        try:
            with opener.open(request, timeout=timeout) as response:
                return json.load(response)
        except HTTPError as error:
            status = error.code
            retry_after = error.headers.get('Retry-After', '')
            error.close()
            if status not in (408, 429, 500, 502, 503, 504) or attempt == attempts - 1:
                raise ServiceError(service, status) from None
            time.sleep(max(2 ** attempt, min(30, int(retry_after))) if retry_after.isdecimal()
                       else 2 ** attempt)
        except (URLError, TimeoutError) as error:
            if attempt == attempts - 1:
                raise RuntimeError(f'{service} 连接失败：{error}') from None
            time.sleep(2 ** attempt)


def ollama_endpoint():
    host = os.environ.get('OLLAMA_HOST') or '127.0.0.1:11434'
    endpoint = urlsplit(host if '://' in host else f'http://{host}')
    if (endpoint.scheme not in ('http', 'https') or
            endpoint.hostname not in ('localhost', '127.0.0.1', '::1') or
            endpoint.username or endpoint.password or endpoint.path not in ('', '/') or
            endpoint.query or endpoint.fragment):
        raise ValueError('OLLAMA_HOST 必须是本机 Ollama 的 HTTP 地址')
    return f'{endpoint.scheme}://{endpoint.netloc}'


def embedding_digest(endpoint, **request_options):
    payload = request_json(f'{endpoint}/api/tags', 'Ollama', **request_options)
    for model in payload['models']:
        if model['name'] == EMBEDDING_MODEL and re.fullmatch('[0-9a-f]{64}', model['digest']):
            return model['digest']
    raise RuntimeError(f'找不到本机 Ollama 模型 {EMBEDDING_MODEL}')


def compatible_embedding_digest(first, second):
    return first == second or {first, second} <= EQUIVALENT_EMBEDDING_DIGESTS


def embed(endpoint, texts, **request_options):
    if not texts:
        return []
    result = request_json(f'{endpoint}/api/embed', 'Ollama', {
        'model': EMBEDDING_MODEL, 'dimensions': DIMENSIONS, 'truncate': False, 'input': texts,
    }, **request_options)['embeddings']
    if len(result) != len(texts):
        raise ValueError('Ollama 向量数量与输入不一致')
    vectors = []
    for vector in result:
        if len(vector) != DIMENSIONS or not all(math.isfinite(x) for x in vector) or not any(vector):
            raise ValueError('Ollama 返回了无效的 1024 维向量')
        vectors.append(struct.pack(f'<{DIMENSIONS}f', *vector))
    return vectors


def pdf_command(*args):
    return subprocess.run(args, check=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                          env={**os.environ, 'LC_ALL': 'C'}).stdout


def extract_pages(pdf):
    info = pdf_command('pdfinfo', str(pdf)).decode(errors='replace')
    expected = int(re.search(r'^Pages:\s+(\d+)$', info, re.MULTILINE)[1])
    pages = pdf_command('pdftotext', '-enc', 'UTF-8', '-layout', str(pdf), '-').decode().split('\f')
    if pages and not pages[-1].strip():
        pages.pop()
    if len(pages) != expected:
        raise ValueError(f'PDF 标记 {expected} 页，文本提取返回 {len(pages)} 页')
    return pages


def select_pages(spec, count):
    if not spec:
        return range(1, count + 1)
    selected = set()
    for part in spec.split(','):
        bounds = re.fullmatch(r'(\d+)(?:-(\d+))?', part.strip())
        if not bounds:
            raise ValueError(f'无效页码范围：{part}')
        first, last = int(bounds[1]), int(bounds[2] or bounds[1])
        if not 1 <= first <= last <= count:
            raise ValueError(f'页码范围必须在 1-{count}：{part}')
        selected.update(range(first, last + 1))
    return sorted(selected)


def open_database(path):
    path.parent.mkdir(parents=True, exist_ok=True)
    db = sqlite3.connect(path, timeout=15)
    db.row_factory = sqlite3.Row
    db.execute('PRAGMA foreign_keys = ON')
    version = db.execute('PRAGMA user_version').fetchone()[0]
    existing = db.execute("SELECT name FROM sqlite_schema WHERE type = 'table'").fetchall()
    if version == 1 and {'pdf_documents', 'pdf_pages', 'pdf_chunks', 'pdf_settings'} <= {
            row[0] for row in existing}:
        return db
    if version or existing:
        db.close()
        raise ValueError(f'目标文件已有其他表结构：{path}')
    db.executescript('''
        BEGIN IMMEDIATE;
        CREATE TABLE pdf_documents (
            id INTEGER PRIMARY KEY,
            filename TEXT NOT NULL,
            sha256 TEXT NOT NULL UNIQUE,
            page_count INTEGER NOT NULL CHECK (page_count > 0)
        );
        CREATE TABLE pdf_pages (
            document_id INTEGER NOT NULL REFERENCES pdf_documents(id),
            page_number INTEGER NOT NULL CHECK (page_number > 0),
            printed_page TEXT,
            pdf_text TEXT NOT NULL,
            text_indexed INTEGER NOT NULL DEFAULT 0,
            vision_json TEXT,
            vision_version INTEGER,
            vision_model TEXT,
            vision_usage TEXT,
            vision_indexed INTEGER NOT NULL DEFAULT 0,
            PRIMARY KEY (document_id, page_number)
        );
        CREATE TABLE pdf_chunks (
            document_id INTEGER NOT NULL,
            page_number INTEGER NOT NULL,
            kind TEXT NOT NULL CHECK (kind IN ('text', 'visual')),
            ordinal INTEGER NOT NULL,
            content TEXT NOT NULL,
            embedding BLOB NOT NULL CHECK (length(embedding) = 4096),
            PRIMARY KEY (document_id, page_number, kind, ordinal),
            FOREIGN KEY (document_id, page_number) REFERENCES pdf_pages(document_id, page_number)
        );
        CREATE TABLE pdf_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
        PRAGMA user_version = 1;
        COMMIT;
    ''')
    return db


def register_pdf(db, pdf):
    with pdf.open('rb') as file:
        digest = hashlib.file_digest(file, 'sha256').hexdigest()
    document = db.execute('SELECT * FROM pdf_documents WHERE sha256 = ?', (digest,)).fetchone()
    if document:
        return document

    pages = extract_pages(pdf)
    with db:
        db.execute('INSERT OR IGNORE INTO pdf_documents (filename, sha256, page_count) VALUES (?, ?, ?)',
                   (pdf.name, digest, len(pages)))
        document = db.execute('SELECT * FROM pdf_documents WHERE sha256 = ?', (digest,)).fetchone()
        for number, text in enumerate(pages, 1):
            printed = re.findall(r'^\s*Page\s+(\d+\s*-\s*\d+)\s*$', text, re.MULTILINE)
            db.execute('''
                INSERT OR IGNORE INTO pdf_pages (document_id, page_number, printed_page, pdf_text)
                VALUES (?, ?, ?, ?)
            ''', (document['id'], number, re.sub(r'\s+', '', printed[-1]) if printed else None, text))
    return document


def advanced_printed_page(text):
    lines = text.strip().splitlines()
    if not lines:
        return None
    footer = lines[-1].strip()
    match = re.fullmatch(r'([0-9A-Z]+\s*-\s*\d+)\s+.+|.+?\s+([0-9A-Z]+\s*-\s*\d+)', footer)
    if match:
        return re.sub(r'\s+', '', match[1] or match[2])
    match = re.fullmatch(r'(Contents|Index)\s*-\s*(\d+)', footer)
    return f'{match[1]}-{match[2]}' if match else None


def command_name(title):
    name = title.split()[0]
    # Store 键在 PDF 文本层被编码成控制字符；原图为实心向右三角。
    return '▸' if name == '\x01' else name


def advanced_entries(pages):
    """按参考手册命令标题及菜单表行切分，跨页延续上一条。"""
    reference_lines = []
    menu_lines = []
    for page, text in pages:
        printed = advanced_printed_page(text)
        lines = text.rstrip().splitlines()
        if printed and printed.startswith('3-') and int(printed[2:]) >= 5:
            reference_lines.extend((page, line) for line in lines[:-1])
        elif printed and printed.startswith('I-') and int(printed[2:]) >= 2:
            menu_lines.extend((page, line) for line in lines[1:-1])

    def sections(lines, starts, kind):
        for start, end in zip(starts, starts[1:] + [len(lines)]):
            page, heading = lines[start]
            content = lines[start:end]
            while content and not content[-1][1].strip():
                content.pop()
            text = '\n'.join(line for _, line in content).strip()
            if heading.lstrip().startswith('\x01'):
                text = text.replace('\x01', '▸', 1)
            yield kind, command_name(heading), page, content[-1][0], text

    starts = []
    previous = None
    for index, (_, line) in enumerate(reference_lines):
        if re.match(r'^\s*Type\s*:', line) and previous is not None:
            starts.append(previous)
        if line.strip():
            previous = index
    yield from sections(reference_lines, starts, 'command')

    starts = [
        index for index, (_, line) in enumerate(menu_lines)
        if re.match(r'^\S+\s+[FCA]\s+\d+(?:\s*-\s*\d+)?\s+\d+(?:\.\d+)?\s+', line)
    ]
    yield from sections(menu_lines, starts, 'menu')


def index_advanced_reference(db, document):
    rows = db.execute('SELECT page_number, pdf_text FROM pdf_pages WHERE document_id = ? ORDER BY page_number',
                      (document,)).fetchall()
    pages = [(row['page_number'], row['pdf_text']) for row in rows]
    entries = list(advanced_entries(pages))
    with db:
        db.execute('''
            CREATE TABLE IF NOT EXISTS pdf_command_entries (
                document_id INTEGER NOT NULL REFERENCES pdf_documents(id),
                ordinal INTEGER NOT NULL,
                kind TEXT NOT NULL CHECK (kind IN ('command', 'menu')),
                name TEXT NOT NULL,
                page_number INTEGER NOT NULL,
                end_page INTEGER NOT NULL,
                content TEXT NOT NULL,
                PRIMARY KEY (document_id, ordinal),
                FOREIGN KEY (document_id, page_number) REFERENCES pdf_pages(document_id, page_number),
                FOREIGN KEY (document_id, end_page) REFERENCES pdf_pages(document_id, page_number)
            )
        ''')
        db.executemany('UPDATE pdf_pages SET printed_page = ? WHERE document_id = ? AND page_number = ?',
                       ((advanced_printed_page(text), document, page) for page, text in pages))
        db.execute('DELETE FROM pdf_command_entries WHERE document_id = ?', (document,))
        db.executemany('INSERT INTO pdf_command_entries VALUES (?, ?, ?, ?, ?, ?, ?)',
                       ((document, i, *entry) for i, entry in enumerate(entries, 1)))
    return entries


def pin_embedding(db, endpoint):
    config = {
        'embedding_model': EMBEDDING_MODEL, 'embedding_digest': embedding_digest(endpoint),
        'dimensions': str(DIMENSIONS), 'vector_format': 'float32-le', 'text_version': str(TEXT_VERSION),
    }
    with db:
        for key, value in config.items():
            db.execute('INSERT OR IGNORE INTO pdf_settings VALUES (?, ?)', (key, value))
            previous = db.execute('SELECT value FROM pdf_settings WHERE key = ?', (key,)).fetchone()[0]
            compatible = compatible_embedding_digest(previous, value) if key == 'embedding_digest' else previous == value
            if not compatible:
                raise ValueError(f'知识库的 {key} 已固定为其他值，请使用原模型或新建数据库')


def text_chunks(text, maximum=2400):
    pending = []
    size = 0
    for paragraph in re.split(r'\n\s*\n', text.strip()):
        paragraph = paragraph.strip()
        while len(paragraph) > maximum:
            boundary = paragraph.rfind('\n', maximum // 2, maximum + 1)
            if boundary < 0:
                boundary = paragraph.rfind(' ', maximum // 2, maximum + 1)
            boundary = boundary if boundary > 0 else maximum
            if pending:
                yield '\n\n'.join(pending)
                pending, size = [], 0
            yield paragraph[:boundary].rstrip()
            paragraph = paragraph[boundary:].lstrip()
        if not paragraph:
            continue
        if pending and size + len(paragraph) + 2 > maximum:
            yield '\n\n'.join(pending)
            pending, size = [], 0
        size += len(paragraph) + (2 if pending else 0)
        pending.append(paragraph)
    if pending:
        yield '\n\n'.join(pending)


def store_chunks(db, document, page, kind, sections, vectors):
    with db:
        db.execute('DELETE FROM pdf_chunks WHERE document_id = ? AND page_number = ? AND kind = ?',
                   (document, page, kind))
        db.executemany('INSERT INTO pdf_chunks VALUES (?, ?, ?, ?, ?, ?)',
                       ((document, page, kind, index, text, vector)
                        for index, (text, vector) in enumerate(zip(sections, vectors, strict=True), 1)))
        if kind == 'text':
            flag_sql = 'UPDATE pdf_pages SET text_indexed = 1 WHERE document_id = ? AND page_number = ?'
        else:
            flag_sql = 'UPDATE pdf_pages SET vision_indexed = 1 WHERE document_id = ? AND page_number = ?'
        db.execute(flag_sql, (document, page))


def pending_pages(db, document, numbers, kind):
    rows = db.execute('SELECT * FROM pdf_pages WHERE document_id = ? ORDER BY page_number', (document,))
    selected = set(numbers)
    return [row for row in rows if row['page_number'] in selected and (
        not row['text_indexed'] if kind == 'text' else
        not row['vision_indexed'] or row['vision_version'] != VISION_VERSION
    )]


def index_text(db, document, numbers, endpoint):
    rows = pending_pages(db, document, numbers, 'text')
    for offset in range(0, len(rows), 12):
        batch = [(row['page_number'], list(text_chunks(row['pdf_text']))) for row in rows[offset:offset + 12]]
        vectors = iter(embed(endpoint, [section for _, sections in batch for section in sections]))
        for page, sections in batch:
            store_chunks(db, document, page, 'text', sections, [next(vectors) for _ in sections])
        print(f'已索引正文 {min(offset + len(batch), len(rows))}/{len(rows)} 页', flush=True)


def analyze_page(pdf, number, key):
    page_range = ('-f', str(number), '-l', str(number))
    images = [pdf_command('pdftoppm', *page_range, '-r', '150', '-png', '-singlefile', str(pdf))]
    with TemporaryDirectory(prefix='mac50g-pdf-') as temp:
        prefix = Path(temp) / 'detail'
        pdf_command('pdfimages', *page_range, '-png', str(pdf), str(prefix))
        for detail in sorted(Path(temp).glob('detail-*.png')):
            image = detail.read_bytes()
            width, height = struct.unpack('>II', image[16:24])
            if 60 <= width <= 800 and 20 <= height <= 400:
                images.append(image)
            if len(images) == 9:
                break

    image_parts = [
        {'type': 'image_url', 'image_url': {
            'url': 'data:image/png;base64,' + base64.b64encode(image).decode('ascii'),
            'detail': 'original',
        }} for image in images
    ]
    error_message = ''
    for attempt in range(3):
        prompt = VISION_PROMPT
        if attempt:
            prompt += ('\nThe previous response failed JSON validation. Use short descriptions and '
                       'escape all inner quotes. Return exactly one JSON object with the requested schema.')
        result = request_json(VISION_URL, 'DeepSeek', {
            'model': VISION_MODEL, 'thinking': {'type': 'disabled'}, 'max_tokens': 4096 + 1024 * attempt,
            'response_format': {'type': 'json_object'},
            'messages': [{'role': 'user', 'content': [{'type': 'text', 'text': prompt}, *image_parts]}],
        }, token=key)
        try:
            items = parse_vision(result)
        except (AttributeError, IndexError, KeyError, TypeError, ValueError) as error:
            error_message = str(error)
            print(f'PDF 第 {number} 页视觉 JSON 无效，尝试 {attempt + 1}/3', file=sys.stderr, flush=True)
        else:
            return items, result.get('model', VISION_MODEL), result.get('usage') or {}
    raise ValueError(f'PDF 第 {number} 页未返回完整的视觉 JSON：{error_message}')


def parse_vision(result):
    choice = result['choices'][0]
    if choice['finish_reason'] != 'stop':
        raise ValueError(f'结束原因：{choice["finish_reason"]}')
    items = json.loads(choice['message']['content'])['items']
    if not isinstance(items, list) or not all(
        isinstance(item, dict) and item.get('kind') in KINDS and
        isinstance(item.get('location'), str) and isinstance(item.get('description'), str) and
        item['description'].strip() for item in items
    ):
        raise ValueError('视觉 JSON 结构不符合约定')
    return items


def index_vision(db, document, numbers, endpoint, pdf, key, jobs):
    rows = pending_pages(db, document, numbers, 'visual')

    def save(row, analyzed):
        page = row['page_number']
        if analyzed:
            items, model, usage = analyzed
            with db:
                db.execute('''
                    UPDATE pdf_pages SET vision_json = ?, vision_version = ?, vision_model = ?,
                        vision_usage = ?, vision_indexed = 0 WHERE document_id = ? AND page_number = ?
                ''', (json.dumps(items, ensure_ascii=False), VISION_VERSION, model,
                      json.dumps(usage), document, page))
        else:
            items = json.loads(row['vision_json'])
        sections = [f'{item["kind"]} | {item["location"]}\n{item["description"]}' for item in items]
        store_chunks(db, document, page, 'visual', sections, embed(endpoint, sections))
        print(f'已索引视觉 PDF 第 {page} 页，{len(sections)} 条', flush=True)

    def needs_vision(row):
        return row['vision_json'] is None or row['vision_version'] != VISION_VERSION

    if not rows:
        return
    first, *remaining = rows
    rejected = []
    try:
        save(first, analyze_page(pdf, first['page_number'], key) if needs_vision(first) else None)
    except ValueError as error:
        rejected.append(first['page_number'])
        print(error, file=sys.stderr, flush=True)
    with ThreadPoolExecutor(max_workers=jobs) as pool:
        for offset in range(0, len(remaining), jobs):
            batch = remaining[offset:offset + jobs]
            futures = [pool.submit(analyze_page, pdf, row['page_number'], key)
                       if needs_vision(row) else None for row in batch]
            errors = []
            for row, future in zip(batch, futures, strict=True):
                try:
                    save(row, future.result() if future else None)
                except ValueError as error:
                    rejected.append(row['page_number'])
                    print(error, file=sys.stderr, flush=True)
                except (OSError, RuntimeError, subprocess.CalledProcessError) as error:
                    errors.append(f'第 {row["page_number"]} 页：{error}')
            if errors:
                raise RuntimeError('视觉处理暂停，重跑可继续。' + '；'.join(errors))
    if rejected:
        raise RuntimeError('以下页尚未完成视觉索引，重跑可继续：' + ','.join(map(str, rejected)))


def api_key(use_keychain):
    if use_keychain:
        result = subprocess.run([
            '/usr/bin/security', 'find-generic-password', '-w', '-a', 'deepseek',
            '-s', 'com.sunyongqiang.Mac50g.ai-api-key',
        ], capture_output=True, text=True)
        key = result.stdout.strip() if result.returncode == 0 else ''
    else:
        key = os.environ.get('DEEPSEEK_API_KEY', '').strip()
    if not key:
        raise ValueError('视觉步骤需要 DEEPSEEK_API_KEY，或使用 --keychain 读取助手中已保存的密钥')
    return key


def manual_terms(query):
    stop_words = {'a', 'an', 'and', 'can', 'do', 'how', 'i', 'in', 'is', 'my', 'on', 'the', 'to', 'what'}
    terms = {token: 1 for token in re.findall(r'[a-z][a-z0-9_]+|\b\d+[a-z][a-z0-9]*', query)
             if token not in stop_words}
    for label, equivalents, weight in (
        (r'记忆电池|記憶電池|备用电池|備用電池|备份电池|備份電池|后备电池|backup batter|memory batter',
         ('backup battery', 'backup batteries', 'memory backup', '备用电池', '备份电池'), 6),
        (r'电池|電池|batter', ('battery', 'batteries', '电池', '電池'), 2),
        (r'更换|更換|换电池|換電池|replace|install', ('replace', 'install', '更换', '更換'), 2),
    ):
        if re.search(label, query):
            for term in equivalents:
                terms[term] = max(terms.get(term, 0), weight)
    for phrase in re.findall(r'[\u3400-\u9fff]{2,}', query):
        for index in range(len(phrase) - 1):
            term = phrase[index:index + 2]
            if term not in {'如何', '怎么', '怎样', '請問', '请问', '可以', '一下', '说明', '手册'}:
                terms.setdefault(term, 1)
    return terms


def operation_terms(query):
    groups = (
        (r'绘图|繪圖|画.{0,8}(?:图|曲线)|畫.{0,8}(?:圖|曲線)|\bplot\b|\bgraph\b',
         ('绘制函数', '绘图', 'plot-function', 'plot setup', 'plot window', '@draw')),
        (r'求导|求導|导数|導數|微分|derivative|differentiat|dervx',
         ('导数', 'derivative', 'deriv', 'dervx')),
        (r'解.{0,8}方程|求根|方程组|方程組|solve|polynomial root',
         ('符号求解', 'solve equation', 'solvevx', 'zeros', 'numerical solver', '解方程')),
    )
    return {term for pattern, terms in groups if re.search(pattern, query) for term in terms}


def normalize_command_name(name):
    return unicodedata.normalize('NFKC', name).translate(str.maketrans({'−': '-', '–': '-'})).lower()


def exact_command_passages(db, query):
    if not db.execute("SELECT 1 FROM sqlite_schema WHERE name='pdf_command_entries'").fetchone():
        return []
    rows = db.execute('''
        SELECT filename AS source, e.page_number AS page, p.printed_page,
               last.printed_page AS end_printed_page, e.end_page, e.kind, e.name, e.content
        FROM pdf_command_entries e JOIN pdf_documents d ON e.document_id = d.id
        JOIN pdf_pages p ON p.document_id = e.document_id AND p.page_number = e.page_number
        JOIN pdf_pages last ON last.document_id = e.document_id AND last.page_number = e.end_page
        ORDER BY e.ordinal
    ''').fetchall()
    groups = {}
    for row in rows:
        groups.setdefault(normalize_command_name(row['name']), []).append(row)

    # 英文检索中的小写 menu path 是菜单路径说明，不是 MENU、PATH 命令名。
    # 保留单独查询及显式大写命令，以免漏掉这两个真实命令。
    exact_query = re.sub(r'\bmenu\s+path\b', ' ', query)
    query_normalized = normalize_command_name(exact_query).strip()
    common_words = {'and', 'or', 'not', 'if', 'then', 'else', 'for', 'do', 'while', 'next',
                    'to', 'in', 'as', 'is', 'at', 'by', 'get', 'put', 'from', 'of', 'the', 'all'}
    matches = []
    for name in groups:
        if name in common_words and name != query_normalized and name.upper() not in query:
            continue
        if not any(char.isalnum() for char in name):
            # 普通运算表达式中的运算符由现有正文检索处理。
            if query_normalized == name or re.search(r'(?<!\S)' + re.escape(name) + r'(?!\S)', query_normalized):
                matches.append((query_normalized.index(name), name))
            continue
        match = re.search(r'(?<![a-z0-9_])' + re.escape(name) + r'(?![a-z0-9_])', query_normalized)
        if match:
            matches.append((match.start(), name))
    for pattern, name in ((r'随机(?:\s*\d+\s*[x×*乘]\s*\d+\s*(?:阶|的)?\s*|.{0,6})矩[阵陣]|random matrix', 'ranm'),
                          (r'矩[阵陣].{0,8}(?:的秩|求秩)|求秩|矩[阵陣]秩', 'rank')):
        match = re.search(pattern, query_normalized)
        if match and name in groups and all(item[1] != name for item in matches):
            matches.append((match.start(), name))

    # 选择较长的重叠名称（如 →LIST、STO+），避免误取其前缀或后缀。
    selected = []
    end = -1
    for start, name in sorted(matches, key=lambda item: (item[0], -len(item[1]))):
        if start < end:
            continue
        selected.append(name)
        end = start + len(name) if query_normalized[start:].startswith(name) else start

    results = []
    for name in selected:
        entries = groups[name]
        commands = [row for row in entries if row['kind'] == 'command']
        menus = [row for row in entries if row['kind'] == 'menu']
        for row in commands or menus:
            printed = row['printed_page']
            if row['end_printed_page'] != printed:
                printed = f"{printed}–{row['end_printed_page']}"
            text = row['content']
            if row['kind'] == 'command':
                for menu in menus:
                    text += f"\n\nCommand Menu-Path Table ({menu['printed_page']}, PDF {menu['page']}):\n{menu['content']}"
            results.append({'source': row['source'], 'page': row['page'], 'printed_page': printed,
                            'start_line': None, 'kind': row['kind'], 'text': text})
    return results


def search_manual(path, query, operation=False):
    def normalized(text):
        return unicodedata.normalize('NFKC', text.translate(str.maketrans({
            '²': '^2', '³': '^3', '−': '-', '–': '-',
        }))).lower().strip()

    original_query = query
    query = normalized(query)
    terms = manual_terms(query)
    anchors = operation_terms(query) if operation else set()
    math_text = set(re.findall(r'[a-z]+(?:\([a-z0-9,+*/^-]{1,30}\)|\^\d+(?:[+-]\d+(?:=\d+)?)?)',
                               re.sub(r'\s+', '', query))) if operation else set()
    with closing(sqlite3.connect(f'{path.resolve().as_uri()}?mode=ro', uri=True)) as db:
        db.row_factory = sqlite3.Row
        full_pdf = db.execute("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='pdf_chunks'").fetchone()
        if full_pdf:
            command_results = exact_command_passages(db, original_query)
            digest = db.execute("SELECT value FROM pdf_settings WHERE key='embedding_digest'").fetchone()
            select = '''
                SELECT filename AS source, page_number AS page, printed_page, NULL AS start_line, kind,
                       content AS text, {vector} FROM pdf_chunks
                JOIN pdf_pages USING (document_id, page_number) JOIN pdf_documents ON document_id = pdf_documents.id
            '''
        else:
            command_results = []
            digest = db.execute('SELECT model_digest FROM index_metadata').fetchone()
            select = '''
                SELECT source_path AS source, NULL AS page, NULL AS printed_page, start_line,
                       'summary' AS kind, text, {vector} FROM chunks JOIN documents ON document_id=documents.id
            '''
        query_vector = None
        if digest:
            try:
                endpoint = ollama_endpoint()
                if compatible_embedding_digest(embedding_digest(endpoint, attempts=1, timeout=2), digest[0]):
                    prompt = 'Instruct: Retrieve HP 50g manual passages that explain the requested operation.\n'
                    vector, = embed(endpoint, [prompt + 'Query: ' + query], attempts=1, timeout=8)
                    query_vector = struct.unpack(f'<{DIMENSIONS}f', vector)
            except (OSError, RuntimeError, ValueError):
                pass

        ranked = []
        rows = db.execute(select.format(vector='embedding' if query_vector else 'NULL AS embedding'))
        if full_pdf:
            unindexed = db.execute('''
                    SELECT filename AS source, page_number AS page, printed_page, pdf_text
                    FROM pdf_pages JOIN pdf_documents ON document_id = id WHERE text_indexed = 0
                ''')
            rows = chain(rows, (
                dict(source=page['source'], page=page['page'], printed_page=page['printed_page'],
                     start_line=None, kind='text', text=section, embedding=None)
                for page in unindexed for section in text_chunks(page['pdf_text'])
            ))
        for row in rows:
            text = normalized(row['text'])
            lexical = sum(weight * (1 + 0.25 * (term in text[:200]))
                          for term, weight in terms.items() if term in text)
            similarity = sum(a * b for a, b in zip(
                query_vector, struct.unpack(f'<{DIMENSIONS}f', row['embedding']),
            )) if query_vector and row['embedding'] is not None else 0
            anchor_count = sum(term in text for term in anchors)
            if lexical or anchor_count or similarity >= 0.45:
                rank = lexical + 18 * similarity + 6 * anchor_count
                if operation and anchor_count:
                    if row['kind'] in ('text', 'summary'):
                        rank += 3
                    if re.search(r'实操示例|基本步骤|press_keys|read_display|to plot|step by step|press the', text):
                        rank += 5
                    title = text.split('\n', 1)[0]
                    if '实操示例' in title:
                        rank += 12
                    if title.startswith('#') and any(term in re.sub(r'\s+', '', title) for term in math_text):
                        rank += 18
                ranked.append((rank, dict(row)))

    results = command_results[:4]
    seen = set()
    for _, row in sorted(ranked, key=lambda entry: entry[0], reverse=True):
        if len(results) >= 4:
            break
        location = (row['source'], row['page'] or row['start_line'], row['kind'])
        if location in seen:
            continue
        seen.add(location)
        del row['embedding']
        row['text'] = row['text'][:2800]
        results.append(row)
        if len(results) == 4:
            break
    return {'mode': 'hybrid' if query_vector else 'keyword', 'results': results}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('pdf', nargs='?', type=Path, help='本地 PDF 路径，可重复运行以追加不同手册')
    parser.add_argument('--db', type=Path, default=DEFAULT_DB, help='本地 SQLite 路径')
    parser.add_argument('--search', help='只读检索已有数据库并输出 JSON')
    parser.add_argument('--operation', action='store_true', help='检索时优先召回操作步骤')
    parser.add_argument('--phase', choices=('extract', 'text', 'vision', 'all'), default='all')
    parser.add_argument('--pages', help='索引的 PDF 页码，例 30,90-92。默认全部页')
    parser.add_argument('--jobs', type=int, choices=range(1, 9), default=3, help='视觉请求并发数')
    parser.add_argument('--keychain', action='store_true', help='读取 Mac50g 原生助手已保存的 DeepSeek 密钥')
    args = parser.parse_args()

    if args.search is not None:
        print(json.dumps(search_manual(args.db, args.search, args.operation), ensure_ascii=False))
        return
    if args.pdf is None:
        parser.error('请提供 PDF 路径或 --search')

    pdf = args.pdf.resolve(strict=True)
    with closing(open_database(args.db)) as db:
        document = register_pdf(db, pdf)
        numbers = select_pages(args.pages, document['page_count'])
        doc_id = document['id']
        if pdf.name == ADVANCED_REFERENCE:
            entries = index_advanced_reference(db, doc_id)
            print(f'已索引命令说明 {sum(entry[0] == "command" for entry in entries)} 条、'
                  f'菜单路径 {sum(entry[0] == "menu" for entry in entries)} 条', flush=True)
        if args.phase != 'extract':
            endpoint = ollama_endpoint()
            pin_embedding(db, endpoint)
            if args.phase in ('text', 'all'):
                index_text(db, doc_id, numbers, endpoint)
            if args.phase in ('vision', 'all') and pending_pages(db, doc_id, numbers, 'visual'):
                index_vision(db, doc_id, numbers, endpoint, pdf, api_key(args.keychain), args.jobs)
        counts = db.execute('''
            SELECT count(*) AS pages, sum(text_indexed) AS text_pages,
                   sum(vision_indexed) AS visual_pages FROM pdf_pages WHERE document_id = ?
        ''', (doc_id,)).fetchone()
        print(f'{pdf.name} → {args.db.resolve()} {dict(counts)}')


if __name__ == '__main__':
    try:
        main()
    except (OSError, RuntimeError, ValueError, sqlite3.Error, subprocess.CalledProcessError) as error:
        raise SystemExit(str(error)) from None
