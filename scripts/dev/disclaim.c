// `npm run dev` on a Mac: runs Electron as its own responsible process. Otherwise macOS holds whatever started the
// dev run (a terminal, an editor, an agent) responsible for Bluetooth, and kills clink-ble when that app's
// Info.plist has no NSBluetoothAlwaysUsageDescription. Electron.app's has one, as the packaged C-LINK.app does.
// Usage: disclaim <program> [args…]; it replaces itself with the program (same pid, same stdio).
#include <spawn.h>
#include <stdio.h>
#include <string.h>

extern char **environ;
// libSystem's, as Chromium and LLDB use it; not in the public headers.
int responsibility_spawnattrs_setdisclaim(posix_spawnattr_t *attrs, int disclaim);

int main(int argc, char **argv) {
  if (argc < 2) { fprintf(stderr, "usage: disclaim <program> [args…]\n"); return 2; }
  posix_spawnattr_t attrs;
  posix_spawnattr_init(&attrs);
  posix_spawnattr_setflags(&attrs, POSIX_SPAWN_SETEXEC);
  responsibility_spawnattrs_setdisclaim(&attrs, 1);
  int error = posix_spawn(NULL, argv[1], NULL, &attrs, argv + 1, environ);
  fprintf(stderr, "disclaim: couldn't start %s: %s\n", argv[1], strerror(error));
  return 1;
}
