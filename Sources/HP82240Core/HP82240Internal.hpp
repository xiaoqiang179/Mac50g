/*
 * Font declarations mechanically adapted from HP82240B GraphFont.cpp.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

#ifndef HP_82240_INTERNAL_HPP
#define HP_82240_INTERNAL_HPP

#include <cstdint>

struct HP82240FontGlyph {
    std::uint8_t columns[5];
};

extern const HP82240FontGlyph hp82240Roman8Font[224];
extern const HP82240FontGlyph hp82240Ecma94Font[224];

#endif
