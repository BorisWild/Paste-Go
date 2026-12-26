#include <assert.h>
#include <stdio.h>
#include <stdint.h>
#include <sys/resource.h>
#include "../secret/memory.h"
#include "../secret/guard.h"

static void check_mapping(void) {
    FILE *maps = fopen("/proc/self/smaps", "r");
    assert(maps);
    char line[1024];
    unsigned long low, high;
    gboolean target = FALSE, verified = FALSE;
    while (fgets(line, sizeof line, maps)) {
        if (sscanf(line, "%lx-%lx", &low, &high) == 2)
            target = low == (uintptr_t)vault && high >= low + sizeof *vault;
        if (target && g_str_has_prefix(line, "VmFlags:")) {
            assert(strstr(line, " lo ") && strstr(line, " dd ") && strstr(line, " dc "));
            verified = TRUE;
        }
    }
    fclose(maps);
    assert(verified);
    FILE *status = fopen("/proc/self/status", "r");
    assert(status);
    unsigned long locked = 0;
    while (fgets(line, sizeof line, status))
        if (sscanf(line, "VmLck: %lu", &locked) == 1)
            break;
    fclose(status);
    assert(locked * 1024 >= sizeof *vault);
}

int main(void) {
    assert(protect_memory());
    assert(single_instance() && !single_instance());
    assert(prctl(PR_GET_DUMPABLE) == 0);
    check_mapping();
    for (int i = 32; i <= 126; i++)
        assert(key_code(i, FALSE));
    assert(key_code(0x401, TRUE) == (128 | 41));
    assert(key_code(0x2116, TRUE) == (128 | 4));
    assert(!key_code('a', TRUE) && !key_code(0x401, FALSE));
    assert(!supports(&(Password){.chars = {'a', 0x401}, .count = 2}, FALSE));
    assert(!key_code('\n', FALSE));
    memset(&vault->saved, 0x55, sizeof(Password));
    wipe(&vault->saved);
    assert(memcmp(&vault->saved, &(Password){0}, sizeof(Password)) == 0);
    assert(release_memory());
    struct rlimit zero = {0, 0};
    assert(setrlimit(RLIMIT_MEMLOCK, &zero) == 0);
    assert(!protect_memory());
    release_memory();
    assert(restrict_exec());
    assert(execl("/bin/false", "false", NULL) == -1 && errno == EPERM);
    return 0;
}
