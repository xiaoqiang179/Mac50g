"""Offline segmentation tests. Synthetic excerpts never count toward the official score."""

import csv
import io
import json
import tempfile
import unittest
from contextlib import redirect_stdout
from pathlib import Path
from unittest.mock import patch

import manual_blocks as manual


def make_unit(lines):
    rows = [dict(text=t, p=p, x=40, **({'box': [0, 0, 30, 20]} if t == '[image]' else {}))
            for p, t in lines]
    return manual.item('U', '小节', ['Title'], rows, id='U1', reason='列表', category='列表')


class BlockTests(unittest.TestCase):
    def test_page_break_and_image_do_not_reset_steps(self):
        u = make_unit([(2, 'Follow these steps'), (2, '1. Select an option'),
                       (3, '[image]'), (3, '2. Press OK'), (3, 'Result')])
        self.assertEqual(manual.classify(u), ('编号操作', None))
        self.assertEqual(u['steps'], [2, 4])
        self.assertEqual([r['p'] for r in u['rows'][1:3]], [2, 3])

    def test_numbered_reference_list_is_not_a_procedure(self):
        u = make_unit([(2, '1. Angle measure'), (3, '2. Coordinate system')])
        self.assertEqual(manual.steps(u['rows']), [])
        u['rows'][1]['text'] = '3. Select an option'
        self.assertEqual(manual.steps(u['rows']), [])

    def test_untrusted_boundaries(self):
        u = make_unit([(2, 'One'), (3, 'Two')])
        for cuts in (None, [], [[True, 'D']], [[1, 'other']], [[2, 'E']], [[1, 'P'], [1, 'D']],
                     [[1, 'E'], [3, 'P']], [[1, 'D', 2]], [[1, '?']]):
            with self.subTest(cuts=cuts):
                r = manual.resolve(dict(u, prior=cuts))
                self.assertEqual(r['action'], '待核')
                self.assertEqual((r['segments'][0]['first'], r['segments'][0]['last']), (1, 2))

    def test_keep_parent_if_review_still_uncertain(self):
        u = make_unit([(2, 'In ALG mode enter data.'), (3, 'In RPN mode press a key.')])
        u['prior'] = [[1, 'P']]
        self.assertEqual(manual.flagged([u]), [u])
        self.assertEqual(manual.resolve(u)['action'], '待核')
        u['review'] = [[1, 'P'], [2, 'P']]
        self.assertEqual(manual.resolve(u)['action'], '拆分')

    def test_avoid_losing_context(self):
        u = make_unit([(2, 'Select the'), (3, 'option below.'), (3, '[image]')])
        self.assertIn('疑似断句', manual.warnings_for(u, [[1, 'P'], [2, 'D']]))
        self.assertIn('图在子块开头', manual.warnings_for(u, [[1, 'D'], [3, 'T']]))

    def test_english_reports_preserve_stored_segment_values(self):
        u = make_unit([(2, 'Select the'), (3, 'option below.')])
        u['prior'] = [[1, 'P'], [2, 'D']]
        with tempfile.TemporaryDirectory() as tmp, patch.object(manual, 'OUT', Path(tmp)), redirect_stdout(io.StringIO()):
            manual.report(dict(units=[u], pages=[]), [], [])
            self.assertEqual(json.loads((manual.OUT / 'segments.json').read_text()), [manual.resolve(u)])
            self.assertIn('Possible split sentence (1 section)', (manual.OUT / 'summary.md').read_text())
            for name in ('units.csv', 'review.csv'):
                with (manual.OUT / name).open(encoding='utf-8-sig', newline='') as file:
                    row = next(csv.DictReader(file))
                    self.assertEqual(row['Action'], 'Pending review')
                    self.assertEqual(row['Warnings'], 'Possible split sentence')

    def test_payload_boundary_and_cache(self):
        u = make_unit([(2, 'Text'), (2, '[image]')])
        u['path'] = ['private/local']
        u['prior'] = [[1, 'D']]
        raw, h = manual.payload([u])
        self.assertNotIn(b'private/local', raw)
        self.assertNotIn(b'box', raw)
        self.assertNotEqual(h, manual.payload([u], True)[1])
        self.assertEqual(list(manual.batches([dict(u, reason=None)])), [])

    def test_peak_charge_counts_cached_input_once(self):
        fee = manual.charge(dict(prompt_tokens=1000, prompt_cache_hit_tokens=200, completion_tokens=5))
        self.assertAlmostEqual(fee, 1648)

    def test_same_request_is_not_paid_twice(self):
        u = make_unit([(1, 'Sample text')])
        answer = dict(cuts={'U1': [[1, 'D']]}, usage=dict(prompt_tokens=300, completion_tokens=12))
        with tempfile.TemporaryDirectory() as tmp, patch.object(manual, 'OUT', Path(tmp)), \
                patch.dict(manual.os.environ, DEEPSEEK_API_KEY='mock'), \
                patch.object(manual, 'call_model', return_value=answer) as request:
            (Path(tmp) / 'api').mkdir()
            manual.run_live([u], 0)
            request.assert_not_called()
            manual.run_live([u], 1)
            manual.run_live([u], 1)
            request.assert_called_once()
            manual.collect([u])
            self.assertEqual(u['prior'], [[1, 'D']])
