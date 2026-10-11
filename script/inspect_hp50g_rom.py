#!/usr/bin/env python3
"""Read-only nibble-format HP 50g ROM library and symbolic metadata survey."""
import argparse
import collections
import hashlib
import json
import math
from pathlib import Path

EXPECTED_SHA256 = 'b01c13e24a692f35e6087106d58ec205b4696d5b5e35d57f8f94015f8bb1f1ca'


def survey(path):
    packed = Path(path).read_bytes()
    digest = hashlib.sha256(packed).hexdigest()
    if len(packed) != 0x200000 or digest != EXPECTED_SHA256:
        raise ValueError('This address profile requires the documented 2.15 ROM SHA-256')
    nibbles = bytes(v for byte in packed for v in (byte & 15, byte >> 4))
    size = len(nibbles)

    def read(address, count=5):
        if address < 0 or count < 0 or address + count > size:
            raise ValueError(f"Out-of-range nibble read: {address:#x}+{count}")
        return sum(nibbles[address + i] << (4 * i) for i in range(count))

    def text(address, length):
        return ''.join(chr(read(address + 2 * i, 2)) for i in range(length))

    def signed20(value):
        return value - 0x100000 if value & 0x80000 else value

    def within(address, count, lower, upper):
        return lower <= address <= upper and count >= 0 and address + count <= upper

    libraries = []
    rejected = []
    cursor = 0
    prolog = bytes((0, 4, 11, 2, 0))
    while True:
        address = nibbles.find(prolog, cursor)
        if address < 0:
            break
        cursor = address + 1
        if address + 12 > size:
            continue
        total = 5 + read(address + 5)
        title_length = read(address + 10, 2)
        end = address + total
        number_at = address + 12 + 2 * title_length + (2 if title_length else 0)
        if total < 35 or end > size or not within(number_at, 23, address, end):
            continue
        title = text(address + 12, title_length)
        fields = {}
        for index, name in enumerate(('hash', 'message', 'link', 'config')):
            field_at = number_at + 3 + index * 5
            offset = read(field_at)
            fields[name] = {'address': field_at, 'offset': offset,
                            'target': field_at + offset if offset else None}
        hash_at, link_at = fields['hash']['target'], fields['link']['target']
        if hash_at is None or link_at is None:
            continue
        if not within(hash_at, 95, address, end) or not within(link_at, 10, address, end):
            continue
        if read(hash_at) != 0x02A4E or read(link_at) != 0x02A4E:
            continue
        hash_end = hash_at + 5 + read(hash_at + 5)
        link_end = link_at + 5 + read(link_at + 5)
        index_at = hash_at + 90 + read(hash_at + 90)
        if not (hash_at + 95 <= index_at <= hash_end <= end and link_at + 10 <= link_end <= end):
            rejected.append({'address': address, 'reason': 'invalid table extent'})
            continue
        if (hash_end - index_at) % 5 or (link_end - link_at - 10) % 5:
            raise ValueError(f"Non-integral index size at {address:#x}")
        link_count = (link_end - link_at - 10) // 5
        commands = []
        p = hash_at + 95
        while p < index_at:
            if not within(p, 2, hash_at, index_at):
                raise ValueError('Truncated command name length')
            length = read(p, 2)
            record_size = 5 + 2 * length
            if not within(p, record_size, hash_at, index_at):
                raise ValueError(f"Truncated name record at {p:#x}")
            command = read(p + 2 + 2 * length, 3)
            if command >= link_count:
                raise ValueError('Name command exceeds link table')
            link_entry = link_at + 10 + 5 * command
            relative = read(link_entry)
            target = link_entry + signed20(relative)
            if not within(target, 5, address, end):
                raise ValueError('Named command target falls outside its library')
            commands.append({'address': p, 'length': length, 'name': text(p + 2, length),
                             'command': command, 'link_entry': link_entry,
                             'link_relative': relative, 'target': target,
                             'target_prefix_bin5': read(target)})
            p += record_size
        by_address = {item['address']: item for item in commands}
        indexes = []
        for command, field_at in enumerate(range(index_at, hash_end, 5)):
            target = field_at - read(field_at)
            item = by_address.get(target)
            valid = item is not None and item['command'] == command
            indexes.append({'command': command, 'address': field_at,
                            'target': target, 'valid': valid})
            if not valid:
                raise ValueError(f"Reverse name index failed: {field_at:#x}")
        buckets = []
        for length in range(1, 17):
            field_at = hash_at + 10 + 5 * (length - 1)
            relative = read(field_at)
            if relative:
                target = field_at + relative
                item = by_address.get(target)
                valid = item is not None and item['length'] == length
                buckets.append({'length': length, 'address': field_at,
                                'target': target, 'valid': valid})
                if not valid:
                    raise ValueError(f"Length bucket failed: {field_at:#x}")
        repeat = read(number_at - 2, 2) if title_length else None
        if repeat is not None and repeat != title_length:
            raise ValueError('Library title length repeat mismatch')
        libraries.append({'address': address, 'total_nibbles': total, 'end': end,
                          'library': read(number_at, 3), 'title': title,
                          'title_length': title_length, 'title_length_repeat': repeat,
                          'number_address': number_at, 'fields': fields,
                          'hash_end': hash_end, 'reverse_index_address': index_at,
                          'link_end': link_end, 'link_slot_count': link_count,
                          'names': commands, 'reverse_indexes': indexes,
                          'length_buckets': buckets,
                          'trailing_four_nibbles': read(end - 4, 4),
                          'crc_verified': False})

    records = []
    handler_counts = [collections.Counter(), collections.Counter()]
    for index in range(85):
        p = 0x17DC3A + 32 * index
        length = read(p + 16, 2)
        if length > 5 or not 1 <= read(p + 5, 1) <= 4:
            raise ValueError(f"Symbolic record invariant failed at {p:#x}")
        fields = []
        for which, offset in enumerate((6, 11)):
            raw = read(p + offset)
            target = p + offset + signed20(raw)
            read(target)
            fields.append({'address': p + offset, 'raw': raw, 'target': target})
            handler_counts[which][target] += 1
        records.append({'address': p, 'legacy_index': index - 6,
                        'entry_cpu_address': read(p), 'arity': read(p + 5, 1),
                        'relative_fields': fields, 'name_length': length,
                        'name_padded': text(p + 18, 5), 'trailing_bin4': read(p + 28, 4)})

    banks = []
    for bank in range(16):
        data = packed[bank * 0x20000:(bank + 1) * 0x20000]
        counts = collections.Counter(data)
        entropy = -sum((count / len(data)) * math.log2(count / len(data))
                       for count in counts.values())
        banks.append({'bank': bank, 'packed_start': bank * 0x20000,
                      'entropy_bits_per_byte': round(entropy, 5),
                      'ff_bytes': data.count(255),
                      'sha256': hashlib.sha256(data).hexdigest()})

    constants = []
    for value, cpu in enumerate([0x273AB] + [0x273B6 + 12 * i for i in range(9)]):
        physical = 0x40000 + cpu
        length = read(physical + 5)
        expected_payload = [value, 0] if value else [0]
        if read(physical) != 0x02614 or length != 5 + len(expected_payload):
            raise ValueError('Unexpected small integer object header')
        payload = list(nibbles[physical + 10:physical + 5 + length])
        if payload != expected_payload:
            raise ValueError('Unexpected small integer BCD payload')
        constants.append({'value': value, 'cpu_address': cpu,
                          'physical_nibble_offset': physical, 'payload': payload})

    fonts = []
    for physical, height in ((0xC0D42, 8), (0xC1D73, 7), (0xC2DA4, 6)):
        if (read(physical) != 0x02BCC or read(physical + 5) != 0x101D
                or read(physical + 10, 2) != height
                or text(physical + 16, 8) != f'SYSTEM {height}'):
            raise ValueError('Unexpected system font object header')
        fonts.append({'physical_nibble_offset': physical, 'height': height,
                      'name': text(physical + 16, 8),
                      'A_rows_hex': bytes(read(physical + 34 + 0x41 * 16 + 2 * row, 2)
                                          for row in range(8)).hex()})
    if read(0xC0731) != 0x026FE or read(0xC0736) != 0x607:
        raise ValueError('Unexpected MiniFont object header')

    strings = {}
    for value in ('2.15', 'Copyright', 'Recovering Memory', 'Try To Recover Memory?',
                  'SYSTEM 8', 'KINPOUPDATEIMAGE'):
        needle = bytes(v for byte in value.encode('ascii') for v in (byte & 15, byte >> 4))
        hits = []
        cursor = 0
        while (hit := nibbles.find(needle, cursor)) >= 0:
            hits.append({'physical_nibble_offset': hit, 'packed_byte_offset': hit // 2,
                         'phase': 'high' if hit & 1 else 'low'})
            cursor = hit + 1
        strings[value] = hits

    return {'path': str(Path(path).resolve()), 'sha256': digest,
            'packed_bytes': len(packed), 'expanded_nibbles': size,
            'address_unit': 'physical unpacked nibble offsets unless marked CPU',
            'banks': banks, 'small_integers': constants, 'system_fonts': fonts,
            'string_hits': strings,
            'libraries': libraries, 'rejected_structural_candidates': rejected,
            'totals': {'libraries': len(libraries),
                       'name_records': sum(len(x['names']) for x in libraries),
                       'validated_reverse_indexes': sum(len(x['reverse_indexes']) for x in libraries),
                       'validated_nonzero_length_buckets': sum(len(x['length_buckets']) for x in libraries),
                       'link_slots_including_internal_entries': sum(x['link_slot_count'] for x in libraries)},
            'symbolic_records': records,
            'symbolic_relative_target_counts': [{str(k): v for k, v in counter.items()}
                                                for counter in handler_counts],
            'limitations': ['Library scan only covers DOLIB with internally resident DOHSTR hash/link tables.',
                            'Link slots include internal and unnamed entries; these are not user command counts.',
                            'Signed20 link resolution was structurally checked; target execution was not observed.',
                            'CRC algorithm and trailing four nibble semantics were not verified.',
                            '85 symbolic records form a coherent block; runtime consumer and flag semantics remain unknown.',
                            'Symbolic metadata offsets are specific to the investigated ROM image.']}


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('rom', help='Packed ROM file; input is never modified')
    args = parser.parse_args()
    print(json.dumps(survey(args.rom), ensure_ascii=True, indent=2))
