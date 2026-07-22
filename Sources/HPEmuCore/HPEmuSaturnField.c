/*
 * Saturn field-selector behavior derived from Emu48 OPCODES.C/OPCODES.H.
 * The original dynamic F_s/F_l tables are represented as an immutable,
 * per-call result so multiple HPEmuMachine instances cannot share state.
 * This file belongs only to the frozen historical test comparator.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

#include "HPEmuCore.h"

HPEmuStatus hpemu_saturn_resolve_field(
    uint8_t selector,
    uint8_t nibblePointer,
    HPEmuSaturnFieldRange *range
) {
    if (range == NULL || nibblePointer >= HPEmuRegisterNibbleCount) {
        return HPEmuStatusInvalidArgument;
    }

    switch (selector) {
        case HPEmuSaturnFieldP:
            range->start = nibblePointer;
            range->count = 1;
            return HPEmuStatusOK;
        case HPEmuSaturnFieldWP:
            range->start = 0;
            range->count = (uint8_t)(nibblePointer + 1);
            return HPEmuStatusOK;
        case HPEmuSaturnFieldXS:
            range->start = 2;
            range->count = 1;
            return HPEmuStatusOK;
        case HPEmuSaturnFieldX:
            range->start = 0;
            range->count = 3;
            return HPEmuStatusOK;
        case HPEmuSaturnFieldS:
            range->start = 15;
            range->count = 1;
            return HPEmuStatusOK;
        case HPEmuSaturnFieldM:
            range->start = 3;
            range->count = 12;
            return HPEmuStatusOK;
        case HPEmuSaturnFieldB:
            range->start = 0;
            range->count = 2;
            return HPEmuStatusOK;
        case HPEmuSaturnFieldW:
            range->start = 0;
            range->count = 16;
            return HPEmuStatusOK;
        case HPEmuSaturnFieldA:
            range->start = 0;
            range->count = 5;
            return HPEmuStatusOK;
        default:
            if (selector < 15) {
                return HPEmuStatusNotImplemented;
            }
            return HPEmuStatusInvalidArgument;
    }
}
