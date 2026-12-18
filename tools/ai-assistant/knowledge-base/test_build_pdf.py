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

    def test_advanced_command_entries_merge_pages_and_menu_paths(self):
        pages = [
            'RANK\nType: Command\nDescription: Matrix rank.\n\n3-190 Full Command and Function Reference',
            '    Flags: singular values\nInput/Output: matrix → integer\n'
            'RANM\nType: Command\nInput/Output: dimensions → matrix\n'
            'Full Command and Function Reference 3-191',
            '→LIST\nType: Command\nDescription: To list.\n'
            'LIST\nType: Command\nDescription: Other list function.\n'
            'MENU\nType: Command\nDescription: Display menu.\n'
            'PATH\nType: Command\nDescription: Current path.\n'
            'NEXT\nType: Command\nDescription: Loop.\nNEXT\nType: Operation\nDescription: Step.\n'
            '3-192 Full Command and Function Reference',
            'Command Type Library Size Keys Menu ? First\n'
            'RANK  C  171-42  5.5 MATRICES OPER NXT  7.02\n'
            '                        MTH MATRX NORM NXT 147\n'
            'RANM  C  171-53  5.5 MTH MATRX MAKE  6\n'
            'I-20 The Command Menu-Path Table',
            'Command Type Library Size Keys Menu ? First\n'
            '                        MATRICES CREAT NXT NXT\n'
            '→LIST C  171-1  5.5 PRG LIST\n'
            'MENUONLY C  171-2  5.5 CAT\n'
            'The Command Menu-Path Table I-21',
        ]
        with TemporaryDirectory() as temp:
            path = Path(temp) / 'manuals.sqlite'
            source = Path(temp) / build_pdf.ADVANCED_REFERENCE
            source.write_bytes(b'advanced reference')
            db = build_pdf.open_database(path)
            self.addCleanup(db.close)
            with patch.object(build_pdf, 'extract_pages', return_value=pages):
                document = build_pdf.register_pdf(db, source)['id']
            entries = build_pdf.index_advanced_reference(db, document)
            self.assertEqual(len(entries), 12)
            self.assertEqual(len(build_pdf.index_advanced_reference(db, document)), 12)
            result = build_pdf.search_manual(path, '计算随机矩阵求秩', operation=True)['results']
            rank = next(row for row in result if row['text'].startswith('RANK\n'))
            ranm = next(row for row in result if row['text'].startswith('RANM\n'))
            self.assertEqual(rank['printed_page'], '3-190–3-191')
            self.assertIn('Input/Output: matrix → integer', rank['text'])
            self.assertIn('MTH MATRX NORM NXT', rank['text'])
            self.assertNotIn('Full Command and Function Reference', rank['text'])
            self.assertIn('MATRICES CREAT NXT NXT', ranm['text'])
            for query in ('生成随机 10 x 10 矩阵并计算其 rank', '生成随机 100×100 的矩阵并求秩'):
                with self.subTest(query=query):
                    result = build_pdf.search_manual(path, query, operation=True)['results']
                    self.assertEqual([row['text'].splitlines()[0] for row in result if row['kind'] == 'command'],
                                     ['RANM', 'RANK'])
            result = build_pdf.search_manual(path, 'RANM random matrix command menu path MTH MATRICES')['results']
            self.assertEqual([row['text'].splitlines()[0] for row in result if row['kind'] == 'command'], ['RANM'])
            for query, name in (('menu 参数', 'MENU'), ('path', 'PATH'), ('MENU PATH', 'MENU')):
                with self.subTest(query=query):
                    result = build_pdf.search_manual(path, query)['results']
                    self.assertTrue(result[0]['text'].startswith(name + '\n'))
                    self.assertEqual(result[0]['kind'], 'command')
            result = build_pdf.search_manual(path, '→LIST')['results']
            self.assertEqual(result[0]['kind'], 'command')
            self.assertTrue(result[0]['text'].startswith('→LIST\n'))
            self.assertFalse(any(row['kind'] == 'command' and row['text'].startswith('LIST\n') for row in result))
            result = build_pdf.search_manual(path, 'MENUONLY')['results']
            self.assertEqual(result[0]['kind'], 'menu')
            result = build_pdf.search_manual(path, 'NEXT')['results']
            self.assertEqual([row['kind'] for row in result[:2]], ['command', 'command'])

    def test_extracted_pages_are_searchable_before_embedding(self):
        with TemporaryDirectory() as temp:
            path = Path(temp) / 'manuals.sqlite'
            source = Path(temp) / 'guide.pdf'
            source.write_bytes(b'guide')
            db = build_pdf.open_database(path)
            self.addCleanup(db.close)
            with patch.object(build_pdf, 'extract_pages', return_value=['The ZEBRA command description.']):
                build_pdf.register_pdf(db, source)
            result = build_pdf.search_manual(path, 'ZEBRA')
            self.assertEqual(result['mode'], 'keyword')
            self.assertIn('ZEBRA command', result['results'][0]['text'])

    def test_only_verified_embedding_manifests_are_interchangeable(self):
        first, second = build_pdf.EQUIVALENT_EMBEDDING_DIGESTS
        self.assertTrue(build_pdf.compatible_embedding_digest(first, second))
        self.assertTrue(build_pdf.compatible_embedding_digest('other', 'other'))
        self.assertFalse(build_pdf.compatible_embedding_digest(first, 'other'))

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
