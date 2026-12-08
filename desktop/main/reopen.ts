/**
 * Whether a click on the Dock icon opens a window. macOS can send "activate" while the app is still starting
 * (the icon clicked mid-launch, a coroslink:// link that launches it): before Electron is ready a window can't be
 * made at all, and before startup has registered clink://app it would load nothing. Startup opens the first window
 * itself, so until then the click is left alone.
 */
export function opensWindowOnActivate(started: boolean, openWindows: number): boolean {
  return started && openWindows === 0;
}
