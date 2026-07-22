/*
 * Frozen historical test comparator for nibble behavior adapted from Emu48
 * OPS.H. This target is not the Mac50g runtime core.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

#include "HPEmuCore.h"

static bool hpemu_nibbles_are_valid(const uint8_t *nibbles, size_t count) {
    if (nibbles == NULL || count == 0 || count > HPEmuRegisterNibbleCount) {
        return false;
    }

    for (size_t index = 0; index < count; ++index) {
        if (nibbles[index] > 0x0F) {
            return false;
        }
    }
    return true;
}

HPEmuStatus hpemu_nibbles_pack64(
    const uint8_t *nibbles,
    size_t count,
    uint64_t *value
) {
    if (value == NULL || !hpemu_nibbles_are_valid(nibbles, count)) {
        return HPEmuStatusInvalidArgument;
    }

    uint64_t packed = 0;
    for (size_t index = count; index > 0; --index) {
        packed = (packed << 4) | nibbles[index - 1];
    }
    *value = packed;
    return HPEmuStatusOK;
}

HPEmuStatus hpemu_nibbles_unpack64(
    uint64_t value,
    uint8_t *nibbles,
    size_t count
) {
    if (nibbles == NULL || count == 0 || count > HPEmuRegisterNibbleCount) {
        return HPEmuStatusInvalidArgument;
    }

    for (size_t index = 0; index < count; ++index) {
        nibbles[index] = (uint8_t)(value & 0x0F);
        value >>= 4;
    }
    return HPEmuStatusOK;
}

HPEmuStatus hpemu_nibbles_add(
    uint8_t *destination,
    const uint8_t *source,
    size_t count,
    bool decimalMode,
    bool *carry
) {
    if (carry == NULL ||
        !hpemu_nibbles_are_valid(destination, count) ||
        !hpemu_nibbles_are_valid(source, count)) {
        return HPEmuStatusInvalidArgument;
    }

    const uint8_t base = decimalMode ? 10 : 16;
    uint8_t carryValue = 0;
    for (size_t index = 0; index < count; ++index) {
        if (destination[index] >= base) {
            destination[index] &= 0x07;
        }

        destination[index] =
            (uint8_t)(destination[index] + source[index] + carryValue);
        if (destination[index] >= base) {
            destination[index] = (uint8_t)(destination[index] - base);
            carryValue = 1;
        } else {
            carryValue = 0;
        }
    }

    *carry = carryValue != 0;
    return HPEmuStatusOK;
}

HPEmuStatus hpemu_nibbles_subtract(
    uint8_t *destination,
    const uint8_t *source,
    size_t count,
    bool decimalMode,
    bool *borrow
) {
    if (borrow == NULL ||
        !hpemu_nibbles_are_valid(destination, count) ||
        !hpemu_nibbles_are_valid(source, count)) {
        return HPEmuStatusInvalidArgument;
    }

    const uint8_t base = decimalMode ? 10 : 16;
    uint8_t borrowValue = 0;
    for (size_t index = 0; index < count; ++index) {
        destination[index] =
            (uint8_t)(destination[index] - source[index] - borrowValue);
        if ((destination[index] & 0xF0) != 0) {
            destination[index] = (uint8_t)(destination[index] + base);
            if ((destination[index] & 0xF0) != 0) {
                destination[index] &= 0x07;
            }
            borrowValue = 1;
        } else {
            borrowValue = 0;
        }
    }

    *borrow = borrowValue != 0;
    return HPEmuStatusOK;
}
