#pragma once
#include <glib.h>
#include <sys/mman.h>
#include <sys/prctl.h>
#include <string.h>

// The editor and the committed value never share an ordinary GTK text buffer.
typedef struct {
    gunichar chars[1024];
    size_t count;
} Password;

typedef struct {
    Password saved, draft;
} Vault;

static Vault *vault;

static void wipe(Password *p) {
    explicit_bzero(p, sizeof *p);
}

static gboolean protect_memory(void) {
    if (prctl(PR_SET_DUMPABLE, 0) || prctl(PR_GET_DUMPABLE) != 0)
        return FALSE;
    vault = mmap(NULL, sizeof *vault, PROT_READ | PROT_WRITE,
                 MAP_PRIVATE | MAP_ANONYMOUS, -1, 0);
    if (vault == MAP_FAILED) {
        vault = NULL;
        return FALSE;
    }
    return !madvise(vault, sizeof *vault, MADV_DONTFORK) &&
           !madvise(vault, sizeof *vault, MADV_DONTDUMP) &&
           !mlock(vault, sizeof *vault);
}

static gboolean release_memory(void) {
    if (!vault)
        return TRUE;
    explicit_bzero(vault, sizeof *vault);
    int unlocked = munlock(vault, sizeof *vault);
    int unmapped = munmap(vault, sizeof *vault);
    vault = NULL;
    return unlocked == 0 && unmapped == 0;
}

// Standard XKB layouts. Bit 7 means Shift. Zero marks the end of input.
static guint8 key_code(gunichar ch, gboolean ru) {
    static const struct {
        guint8 first;
        const char *symbols[2][2];
    } rows[] = {
        {41, {{"`", "~"}, {"ё", "Ё"}}},
        {2, {{"1234567890-=", "!@#$%^&*()_+"}, {"1234567890-=", "!\"№;%:?*()_+"}}},
        {16, {{"qwertyuiop[]", "QWERTYUIOP{}"}, {"йцукенгшщзхъ", "ЙЦУКЕНГШЩЗХЪ"}}},
        {30, {{"asdfghjkl;'", "ASDFGHJKL:\""}, {"фывапролджэ", "ФЫВАПРОЛДЖЭ"}}},
        {43, {{"\\", "|"}, {"\\", "/"}}},
        {44, {{"zxcvbnm,./", "ZXCVBNM<>?"}, {"ячсмитьбю.", "ЯЧСМИТЬБЮ,"}}},
        {57, {{" ", ""}, {" ", ""}}},
    };
    for (size_t i = 0; i < G_N_ELEMENTS(rows); i++) {
        for (int shift = 0; shift <= 1; shift++) {
            const char *row = rows[i].symbols[ru][shift];
            const char *found = g_utf8_strchr(row, -1, ch);
            if (found)
                return (rows[i].first + g_utf8_pointer_to_offset(row, found)) | (shift << 7);
        }
    }
    return 0;
}

static gboolean supports(const Password *p, gboolean ru) {
    for (size_t i = 0; i < p->count; i++)
        if (!key_code(p->chars[i], ru))
            return FALSE;
    return p->count > 0;
}
