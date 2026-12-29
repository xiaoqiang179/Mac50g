// Standalone test probe. Link only with the unmodified Emu48LegacyCore.
#include <Emu48LegacyCore.h>
#include <errno.h>
#include <inttypes.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

enum { MaxProgramNibbles = 4096, MaxSteps = 1024 };

static int digit(char c) {
    if (c >= '0' && c <= '9') return c - '0';
    if (c >= 'a' && c <= 'f') return c - 'a' + 10;
    if (c >= 'A' && c <= 'F') return c - 'A' + 10;
    return -1;
}

static int load_program(const char *text) {
    const HPEmu48LegacyModelInfo *model = hpemu48_legacy_model_info(HPEmu48LegacyModel50g);
    const size_t count = strlen(text);
    if (!model || count == 0 || count > MaxProgramNibbles || count > 2ULL * model->packedROMBytes) {
        fputs("Expected 1 to 4096 hex digits and an available HP 50g model.\n", stderr);
        return 0;
    }

    // The core can prefetch beyond the last instruction. Zero-fill that window.
    uint8_t *packed = calloc(model->packedROMBytes, 1);
    if (!packed) {
        perror("calloc");
        return 0;
    }
    for (size_t i = 0; i < count; ++i) {
        int n = digit(text[i]);
        if (n < 0) {
            fprintf(stderr, "Invalid hex digit at offset %zu.\n", i);
            free(packed);
            return 0;
        }
        packed[i / 2] |= (uint8_t)(n << (4 * (i % 2)));
    }
    HPEmu48LegacyStatus rc = hpemu48_legacy_load_packed_rom(packed, model->packedROMBytes);
    free(packed);
    if (rc != HPEmu48LegacyStatusOK) {
        fprintf(stderr, "Synthetic ROM load failed (%d).\n", rc);
        return 0;
    }
    return 1;
}

static uint64_t number(const uint8_t *data, size_t count) {
    uint64_t value = 0;
    while (count) value = (value << 4) | data[--count];
    return value;
}

static void print_step(uint64_t index, const HPEmu48LegacyStepResult *step,
                       const HPEmu48LegacyProbeState *s) {
    printf("step=%" PRIu64 " pc=%" PRIx32 " next=%" PRIx32 " cycles=%" PRIu64 " total=%" PRIu64,
           index, step->programCounter, step->nextProgramCounter, step->cycleDelta, s->cycles);
    const uint8_t *const registers[] = {s->registerA, s->registerB, s->registerC, s->registerD,
        s->registerR0, s->registerR1, s->registerR2, s->registerR3, s->registerR4};
    const char *const names[] = {"a", "b", "c", "d", "r0", "r1", "r2", "r3", "r4"};
    for (size_t i = 0; i < sizeof(registers) / sizeof(*registers); ++i) {
        printf(" %s=%" PRIx64, names[i], number(registers[i], HPEmu48LegacyRegisterNibbleCount));
    }
    printf(" d0=%" PRIx32 " d1=%" PRIx32 " p=%x carry=%u decimal=%u status=%" PRIx64 " hst=%x rstk=",
           s->dataPointer0, s->dataPointer1, (unsigned)s->nibblePointer, (unsigned)s->carry,
           (unsigned)s->decimalMode, number(s->statusRegister, HPEmu48LegacyStatusRegisterNibbleCount),
           (unsigned)s->hardwareStatus);

    // The public snapshot's circular pointer identifies the next push slot.
    for (unsigned i = 0; i < HPEmu48LegacyReturnStackDepth; ++i) {
        unsigned slot = (s->returnStackPointer + HPEmu48LegacyReturnStackDepth - 1 - i)
                        % HPEmu48LegacyReturnStackDepth;
        printf("%s%" PRIx32, i ? "," : "", s->returnStack[slot]);
    }
    printf(" sleep=%u\n", (unsigned)s->shutdown);
}

int main(int argc, char **argv) {
    if (argc != 3 || !*argv[2] || argv[2][strspn(argv[2], "0123456789")]) {
        fputs("Usage: legacy-trace PROGRAM_HEX STEP_LIMIT\n", stderr);
        return 2;
    }
    errno = 0;
    uint64_t limit = strtoull(argv[2], NULL, 10);
    if (errno || !limit || limit > MaxSteps) {
        fputs("STEP_LIMIT must be a decimal integer from 1 to 1024.\n", stderr);
        return 2;
    }
    if (!load_program(argv[1])) return 2;
    fputs("saturn-cpu 1 ", stdout);
    for (const char *p = argv[1]; *p; ++p) putchar("0123456789ABCDEF"[digit(*p)]);
    printf(" %" PRIu64 " mac50g-" MAC50G_REVISION " legacy\n", limit);

    HPEmu48LegacyProbeState state;
    hpemu48_legacy_probe_copy_state(&state);
    const size_t program_length = strlen(argv[1]);
    int exit_code = 0;
    for (uint64_t i = 0; i < limit; ++i) {
        // Idle device cycles must never be counted as retired instructions.
        if (state.shutdown) {
            fprintf(stderr, "Processor shut down after %" PRIu64 " of %" PRIu64 " steps.\n", i, limit);
            exit_code = 1;
            break;
        }
        // A final branch may exit the program, but padding cannot start a step.
        if (state.programCounter >= program_length) {
            fprintf(stderr, "Step %" PRIu64 " starts outside the program at PC=%" PRIx32 ".\n",
                    i + 1, state.programCounter);
            exit_code = 1;
            break;
        }
        HPEmu48LegacyStepResult step;
        HPEmu48LegacyStatus rc = hpemu48_legacy_step(&step);
        if (rc != HPEmu48LegacyStatusOK) {
            fprintf(stderr, "Step %" PRIu64 " failed (%d).\n", i + 1, rc);
            exit_code = 1;
            break;
        }
        hpemu48_legacy_probe_copy_state(&state);
        print_step(i + 1, &step, &state);
    }
    hpemu48_legacy_unload_rom();
    if (fflush(stdout) || ferror(stdout)) return 1;
    return exit_code;
}
