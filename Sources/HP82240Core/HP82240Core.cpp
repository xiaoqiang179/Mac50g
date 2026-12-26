// -----------------------------------------------------------------------------
// Protocol and raster behavior is mechanically adapted from HP82240B 1.18
// Data.cpp and Graph.cpp.
// Copyright (c) 2017 Christoph Giesselink
//
// This program is free software; you can redistribute it and/or modify
// it under the terms of the GNU General Public License as published by
// the Free Software Foundation; either version 2 of the License, or
// (at your option) any later version.
// -----------------------------------------------------------------------------

#include "HP82240Core.h"

#include "HP82240Internal.hpp"

#include <algorithm>
#include <array>
#include <cstring>
#include <deque>
#include <limits>
#include <new>
#include <utility>
#include <vector>

namespace {

constexpr std::uint8_t kEscape = 27;
constexpr std::uint32_t kNoDirtyLine =
    std::numeric_limits<std::uint32_t>::max();

using PaperLine = std::array<std::uint8_t, HP82240PaperWidth>;

class PrinterCore {
public:
    PrinterCore() {
        resetModes();
        beginMutation();
    }

    void beginMutation() {
        dirtyStartLine_ = kNoDirtyLine;
        dirtyEndLine_ = 0;
    }

    void setPower(bool poweredOn) {
        beginMutation();
        if (poweredOn_ == poweredOn) {
            return;
        }
        poweredOn_ = poweredOn;
        if (poweredOn_) {
            resetModes();
        }
        ++generation_;
    }

    void reset() {
        beginMutation();
        resetModes();
        ++generation_;
    }

    void clear() {
        const std::uint32_t oldLineCount = paperLineCount_;
        beginMutation();
        rawData_.clear();
        paper_.clear();
        currentLine_ = 0;
        currentColumn_ = 0;
        paperLineCount_ = 0;
        paperOut_ = false;
        if (oldLineCount != 0) {
            dirtyStartLine_ = 0;
            dirtyEndLine_ = oldLineCount;
        }
        ++generation_;
    }

    HP82240Status write(
        const std::uint8_t *bytes,
        std::size_t count,
        std::size_t *acceptedCount
    ) {
        if (acceptedCount != nullptr) {
            *acceptedCount = 0;
        }
        if (count != 0 && bytes == nullptr) {
            return HP82240StatusInvalidArgument;
        }
        if (!poweredOn_ || count == 0) {
            beginMutation();
            return HP82240StatusOK;
        }

        beginMutation();
        std::size_t accepted = 0;
        try {
            rawData_.reserve(rawData_.size() + count);
            for (; accepted < count; ++accepted) {
                rawData_.push_back(bytes[accepted]);
                writeProtocolByte(bytes[accepted]);
            }
        } catch (const std::bad_alloc &) {
            if (acceptedCount != nullptr) {
                *acceptedCount = accepted;
            }
            if (accepted != 0) {
                ++generation_;
            }
            return HP82240StatusOutOfMemory;
        }

        if (acceptedCount != nullptr) {
            *acceptedCount = accepted;
        }
        ++generation_;
        return HP82240StatusOK;
    }

    HP82240Status advance() {
        const std::uint8_t lineFeed = 0x04;
        return write(&lineFeed, 1, nullptr);
    }

    std::size_t rawDataSize() const {
        return rawData_.size();
    }

    HP82240Status copyRawData(
        std::uint8_t *bytes,
        std::size_t capacity,
        std::size_t *requiredCount
    ) const {
        if (requiredCount == nullptr) {
            return HP82240StatusInvalidArgument;
        }
        *requiredCount = rawData_.size();
        if (capacity < rawData_.size()) {
            return HP82240StatusBufferTooSmall;
        }
        if (!rawData_.empty() && bytes == nullptr) {
            return HP82240StatusInvalidArgument;
        }
        std::copy(rawData_.begin(), rawData_.end(), bytes);
        return HP82240StatusOK;
    }

    HP82240Status replaceRawData(
        const std::uint8_t *bytes,
        std::size_t count
    ) {
        if (count != 0 && bytes == nullptr) {
            return HP82240StatusInvalidArgument;
        }

        try {
            PrinterCore replacement;
            std::size_t accepted = 0;
            const HP82240Status status =
                replacement.write(bytes, count, &accepted);
            if (status != HP82240StatusOK || accepted != count) {
                return status;
            }
            replacement.poweredOn_ = poweredOn_;
            replacement.generation_ = generation_ + 1;
            replacement.dirtyStartLine_ =
                replacement.paperLineCount_ == 0 ? kNoDirtyLine : 0;
            replacement.dirtyEndLine_ = replacement.paperLineCount_;
            *this = std::move(replacement);
            return HP82240StatusOK;
        } catch (const std::bad_alloc &) {
            return HP82240StatusOutOfMemory;
        }
    }

    void copyState(HP82240PrinterState &state) const {
        std::memset(&state, 0, sizeof(state));
        state.generation = generation_;
        state.rawByteCount = rawData_.size();
        state.paperLineCount = paperLineCount_;
        state.currentLine = currentLine_;
        state.dirtyStartLine =
            dirtyStartLine_ == kNoDirtyLine ? 0 : dirtyStartLine_;
        state.dirtyLineCount =
            dirtyStartLine_ == kNoDirtyLine
                ? 0
                : dirtyEndLine_ - dirtyStartLine_;
        state.currentColumn = currentColumn_;
        state.paperWidth = HP82240PaperWidth;
        state.poweredOn = poweredOn_;
        state.expanded = expanded_;
        state.underlined = underlined_;
        state.ecma94 = ecma94_;
        state.escapePending = escapePending_;
        state.graphicsRemaining = graphicsRemaining_;
        state.paperOut = paperOut_;
    }

    HP82240Status copyLineColumns(
        std::uint32_t startLine,
        std::uint32_t lineCount,
        std::uint8_t *columns,
        std::size_t capacity,
        std::size_t *requiredCount
    ) const {
        if (requiredCount == nullptr || startLine > paperLineCount_ ||
            lineCount > paperLineCount_ - startLine) {
            return HP82240StatusInvalidArgument;
        }
        const std::size_t required =
            static_cast<std::size_t>(lineCount) * HP82240PaperWidth;
        *requiredCount = required;
        if (capacity < required) {
            return HP82240StatusBufferTooSmall;
        }
        if (required != 0 && columns == nullptr) {
            return HP82240StatusInvalidArgument;
        }

        for (std::uint32_t line = 0; line < lineCount; ++line) {
            const PaperLine &source = paper_[startLine + line];
            std::copy(
                source.begin(),
                source.end(),
                columns + static_cast<std::size_t>(line) *
                    HP82240PaperWidth
            );
        }
        return HP82240StatusOK;
    }

private:
    std::deque<PaperLine> paper_;
    std::vector<std::uint8_t> rawData_;
    std::uint64_t generation_ = 0;
    std::uint32_t currentLine_ = 0;
    std::uint32_t paperLineCount_ = 0;
    std::uint32_t dirtyStartLine_ = kNoDirtyLine;
    std::uint32_t dirtyEndLine_ = 0;
    std::uint16_t currentColumn_ = 0;
    std::uint8_t graphicsRemaining_ = 0;
    bool poweredOn_ = true;
    bool expanded_ = false;
    bool underlined_ = false;
    bool ecma94_ = false;
    bool escapePending_ = false;
    bool paperOut_ = false;

    void resetModes() {
        expanded_ = false;
        underlined_ = false;
        ecma94_ = false;
        escapePending_ = false;
        graphicsRemaining_ = 0;
    }

    void markDirty(std::uint32_t line) {
        dirtyStartLine_ = std::min(dirtyStartLine_, line);
        dirtyEndLine_ = std::max(dirtyEndLine_, line + 1);
    }

    bool ensureCurrentLine() {
        if (currentLine_ >= HP82240MaximumLineCount) {
            paperOut_ = true;
            return false;
        }
        while (paper_.size() <= currentLine_) {
            paper_.emplace_back();
        }
        paperLineCount_ = std::max(paperLineCount_, currentLine_ + 1);
        return true;
    }

    void nextLine() {
        currentColumn_ = 0;
        if (currentLine_ < HP82240MaximumLineCount) {
            if (ensureCurrentLine()) {
                ++currentLine_;
                paperLineCount_ =
                    std::max(paperLineCount_, currentLine_);
            }
        }
        if (currentLine_ >= HP82240MaximumLineCount) {
            paperOut_ = true;
        }
    }

    void setColumn(std::uint8_t value) {
        if (currentColumn_ >= HP82240PaperWidth) {
            nextLine();
        }
        if (!ensureCurrentLine()) {
            return;
        }

        paper_[currentLine_][currentColumn_] = value;
        markDirty(currentLine_);
        ++currentColumn_;
    }

    void setSeparatorColumns() {
        if (currentColumn_ == 0) {
            return;
        }
        const std::uint8_t value = underlined_ ? 0x80 : 0x00;
        int count = expanded_ ? 2 : 1;
        while (count-- > 0 && currentColumn_ < HP82240PaperWidth) {
            setColumn(value);
        }
    }

    void writeCharacter(std::uint8_t value) {
        if (value == 0x04 || value == 0x0A) {
            nextLine();
            return;
        }
        if (value < 0x20) {
            return;
        }

        const HP82240FontGlyph &glyph =
            ecma94_ ? hp82240Ecma94Font[value - 0x20]
                    : hp82240Roman8Font[value - 0x20];
        setSeparatorColumns();
        for (std::uint8_t column : glyph.columns) {
            if (underlined_) {
                column |= 0x80;
            }
            setColumn(column);
            if (expanded_) {
                setColumn(column);
            }
        }
        setSeparatorColumns();
    }

    void writeGraphicColumn(std::uint8_t value) {
        setColumn(value);
        if (expanded_) {
            setColumn(value);
        }
    }

    void selftest() {
        resetModes();
        int linePosition = 1;
        writeProtocolByte(0x04);
        writeProtocolByte(95);
        for (int value = 33; value < 256; ++value) {
            if (linePosition == 0) {
                writeProtocolByte(0x04);
            }
            writeProtocolByte(static_cast<std::uint8_t>(value));
            linePosition = (linePosition + 1) % 24;
        }
        writeProtocolByte('G');
        constexpr std::uint8_t post[] = {
            0x04, 0x04, 'B', 'A', 'T', ':', ' ', '5', 0x04, 0x04
        };
        for (std::uint8_t value : post) {
            writeProtocolByte(value);
        }
    }

    void executeEscape(std::uint8_t value) {
        switch (value) {
        case 255:
            resetModes();
            break;
        case 254:
            selftest();
            break;
        case 253:
            expanded_ = true;
            break;
        case 252:
            expanded_ = false;
            break;
        case 251:
            underlined_ = true;
            break;
        case 250:
            underlined_ = false;
            break;
        case 249:
            ecma94_ = true;
            break;
        case 248:
            ecma94_ = false;
            break;
        default:
            if (value >= 1 && value <= HP82240PaperWidth) {
                graphicsRemaining_ = value;
            }
            break;
        }
    }

    void writeProtocolByte(std::uint8_t value) {
        if (value == kEscape && !escapePending_ &&
            graphicsRemaining_ == 0) {
            escapePending_ = true;
            return;
        }

        if (escapePending_) {
            escapePending_ = false;
            executeEscape(value);
            return;
        }

        if (graphicsRemaining_ == 0) {
            writeCharacter(value);
            return;
        }

        writeGraphicColumn(value);
        --graphicsRemaining_;
    }
};

}  // namespace

struct HP82240Printer {
    PrinterCore core;
};

extern "C" {

HP82240Printer *hp82240_printer_create(void) {
    try {
        return new HP82240Printer();
    } catch (const std::bad_alloc &) {
        return nullptr;
    }
}

HP82240Printer *hp82240_printer_clone(const HP82240Printer *printer) {
    // Replaying the roll loses modes retained across a clear or reset by power-on.
    try {
        return printer ? new HP82240Printer(*printer) : nullptr;
    } catch (const std::bad_alloc &) {
        return nullptr;
    }
}

void hp82240_printer_destroy(HP82240Printer *printer) {
    delete printer;
}

HP82240Status hp82240_printer_set_power(
    HP82240Printer *printer,
    std::uint8_t poweredOn
) {
    if (printer == nullptr || poweredOn > 1) {
        return HP82240StatusInvalidArgument;
    }
    printer->core.setPower(poweredOn != 0);
    return HP82240StatusOK;
}

HP82240Status hp82240_printer_reset(HP82240Printer *printer) {
    if (printer == nullptr) {
        return HP82240StatusInvalidArgument;
    }
    printer->core.reset();
    return HP82240StatusOK;
}

HP82240Status hp82240_printer_clear(HP82240Printer *printer) {
    if (printer == nullptr) {
        return HP82240StatusInvalidArgument;
    }
    printer->core.clear();
    return HP82240StatusOK;
}

HP82240Status hp82240_printer_advance(HP82240Printer *printer) {
    if (printer == nullptr) {
        return HP82240StatusInvalidArgument;
    }
    return printer->core.advance();
}

HP82240Status hp82240_printer_write_bytes(
    HP82240Printer *printer,
    const std::uint8_t *bytes,
    std::size_t count,
    std::size_t *acceptedCount
) {
    if (printer == nullptr) {
        if (acceptedCount != nullptr) {
            *acceptedCount = 0;
        }
        return HP82240StatusInvalidArgument;
    }
    return printer->core.write(bytes, count, acceptedCount);
}

std::size_t hp82240_printer_raw_data_size(
    const HP82240Printer *printer
) {
    return printer == nullptr ? 0 : printer->core.rawDataSize();
}

HP82240Status hp82240_printer_copy_raw_data(
    const HP82240Printer *printer,
    std::uint8_t *bytes,
    std::size_t capacity,
    std::size_t *requiredCount
) {
    if (printer == nullptr) {
        return HP82240StatusInvalidArgument;
    }
    return printer->core.copyRawData(bytes, capacity, requiredCount);
}

HP82240Status hp82240_printer_replace_raw_data(
    HP82240Printer *printer,
    const std::uint8_t *bytes,
    std::size_t count
) {
    if (printer == nullptr) {
        return HP82240StatusInvalidArgument;
    }
    return printer->core.replaceRawData(bytes, count);
}

HP82240Status hp82240_printer_copy_state(
    const HP82240Printer *printer,
    HP82240PrinterState *state
) {
    if (printer == nullptr || state == nullptr) {
        return HP82240StatusInvalidArgument;
    }
    printer->core.copyState(*state);
    return HP82240StatusOK;
}

HP82240Status hp82240_printer_copy_line_columns(
    const HP82240Printer *printer,
    std::uint32_t startLine,
    std::uint32_t lineCount,
    std::uint8_t *columns,
    std::size_t capacity,
    std::size_t *requiredCount
) {
    if (printer == nullptr) {
        return HP82240StatusInvalidArgument;
    }
    return printer->core.copyLineColumns(
        startLine,
        lineCount,
        columns,
        capacity,
        requiredCount
    );
}

}  // extern "C"
