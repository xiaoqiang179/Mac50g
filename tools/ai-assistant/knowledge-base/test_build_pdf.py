import importlib.util
from pathlib import Path
import sqlite3
import struct
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch


SPEC = importlib.util.spec_from_file_location('build_pdf', Path(__file__).with_name('build-pdf.py'))
build_pdf = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(build_pdf)
VECTOR = struct.pack('<1024f', 1, *([0] * 1023))


class PdfKnowledgeBaseTests(unittest.TestCase):
    def test_page_selection_and_chunk_limit(self):
        self.assertEqual(build_pdf.select_pages('1,2-4,2', 4), [1, 2, 3, 4])
        with self.assertRaises(ValueError):
            build_pdf.select_pages('1-5', 4)
        text = 'first\n\n' + 'RPL ' * 700 + '\n\nlast'
        chunks = list(build_pdf.text_chunks(text, 250))
        self.assertTrue(all(len(chunk) <= 250 for chunk in chunks))
        self.assertEqual(' '.join(' '.join(chunks).split()), ' '.join(text.split()))

    def test_preserves_blank_page_and_pdf_positions(self):
        with patch.object(build_pdf, 'pdf_command', side_effect=[b'Pages: 3\n', b'a\f\fthird\f']):
            self.assertEqual(build_pdf.extract_pages(Path('manual.pdf')), ['a', '', 'third'])

    def test_rejects_the_curated_database_without_modifying_it(self):
        with TemporaryDirectory() as temp:
            path = Path(temp) / 'hp50g.sqlite'
            db = sqlite3.connect(path)
            db.executescript('PRAGMA user_version = 1; CREATE TABLE chunks (id INTEGER);')
            db.close()
            original = path.read_bytes()
            with self.assertRaises(ValueError):
                build_pdf.open_database(path)
            self.assertEqual(path.read_bytes(), original)

    def test_retries_malformed_vision_json(self):
        incomplete = {'choices': [{'finish_reason': 'stop', 'message': {'content': '{'}}]}
        valid = {'choices': [{'finish_reason': 'stop', 'message': {'content': '{"items": []}'}}]}
        with patch.object(build_pdf, 'pdf_command', return_value=b'page-image'):
            with patch.object(build_pdf, 'request_json', side_effect=[incomplete, valid]) as request:
                items, _, _ = build_pdf.analyze_page(Path('guide.pdf'), 1, 'test')
        self.assertEqual(items, [])
        self.assertEqual(request.call_count, 2)
        self.assertIn('previous response failed', request.call_args.args[2]['messages'][0]['content'][0]['text'])

    def test_searches_english_backup_battery_with_chinese_question_offline(self):
        with TemporaryDirectory() as temp:
            root = Path(temp)
            path = root / 'manuals.sqlite'
            source = root / 'guide.pdf'
            source.write_bytes(b'test PDF')
            db = build_pdf.open_database(path)
            self.addCleanup(db.close)
            texts = ['Main batteries are size AAA.', 'To install the backup battery use a CR2032.']
            with patch.object(build_pdf, 'extract_pages', return_value=texts):
                document = build_pdf.register_pdf(db, source)['id']
            for page, text in enumerate(texts, 1):
                build_pdf.store_chunks(db, document, page, 'text', [text], [VECTOR])
            result = build_pdf.search_manual(path, '如何更换记忆电池？')
            self.assertEqual(result['mode'], 'keyword')
            self.assertEqual(result['results'][0]['page'], 2)
            self.assertIn('CR2032', result['results'][0]['text'])

    def test_retrieves_operation_steps_from_the_released_sqlite_offline(self):
        cases = (
            ('用 HP 50g 实际画正弦曲线 y=sin(X)', 'hp50g-ch12-', 'ALG 绘制正弦曲线'),
            ('用 HP 50g 求 X^2 的导数', 'hp50g-ch13-', 'ALG 用 DERVX'),
            ('用 HP 50g 解方程 X^2-4=0', 'hp50g-ch06-', 'ALG 用 SOLVEVX'),
        )
        path = Path(__file__).with_name('hp50g.sqlite')
        with patch.object(build_pdf, 'ollama_endpoint', side_effect=ValueError('offline')):
            for question, expected_source, step in cases:
                with self.subTest(question=question):
                    matches = build_pdf.search_manual(path, question, operation=True)['results'][:3]
                    self.assertTrue(any(expected_source in row['source'] and step in row['text']
                                        for row in matches), matches)

    def test_accumulation_and_resuming_visual_embedding(self):
        with TemporaryDirectory() as temp:
            root = Path(temp)
            pdf = root / 'first.pdf'
            pdf.write_bytes(b'pdf-one')
            same = root / 'same.pdf'
            same.write_bytes(pdf.read_bytes())
            other = root / 'other.pdf'
            other.write_bytes(b'pdf-two')
            db = build_pdf.open_database(root / 'manuals.sqlite')
            self.addCleanup(db.close)
            with patch.object(build_pdf, 'extract_pages', return_value=['Page 1-2\n原文']):
                document = build_pdf.register_pdf(db, pdf)['id']
                self.assertEqual(build_pdf.register_pdf(db, same)['id'], document)
                self.assertNotEqual(build_pdf.register_pdf(db, other)['id'], document)

            with patch.object(build_pdf, 'embed', return_value=[VECTOR]):
                build_pdf.index_text(db, document, [1], 'localhost')
            item = {'kind': 'screen', 'location': 'center', 'description': '真实屏幕样例'}
            with patch.object(build_pdf, 'analyze_page', return_value=([item], 'deepseek-flash', {})) as vision:
                with patch.object(build_pdf, 'embed', side_effect=RuntimeError('分离缓存验证')):
                    with self.assertRaises(RuntimeError):
                        build_pdf.index_vision(db, document, [1], 'localhost', pdf, 'test', 1)
                with patch.object(build_pdf, 'embed', return_value=[VECTOR]):
                    build_pdf.index_vision(db, document, [1], 'localhost', pdf, 'test', 1)
                    build_pdf.index_vision(db, document, [1], 'localhost', pdf, 'test', 1)
                vision.assert_called_once()

            rows = db.execute('SELECT kind, length(embedding) FROM pdf_chunks ORDER BY kind').fetchall()
            self.assertEqual([tuple(row) for row in rows], [('text', 4096), ('visual', 4096)])
            printed = db.execute('SELECT printed_page FROM pdf_pages WHERE document_id = ?',
                                 (document,)).fetchone()[0]
            self.assertEqual(printed, '1-2')


if __name__ == '__main__':
    unittest.main()
