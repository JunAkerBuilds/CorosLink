// The window's frame from the page's side (desktop/main/windowChrome.ts): the window buttons drawn over the page take
// its look, and the ≡ button at the top of the sidebar opens the app menu where the menu strip used to be.

const post = (path: string, body: unknown) =>
  fetch(`/api/desktop/window/${path}`, { method: "POST", headers: { "Content-Type": "application/json", "X-Clink-Hub": "1" }, body: JSON.stringify(body) }).catch(() => undefined);

/** Tells the window the page's look now and whenever it changes (the switch, the system's, another window). */
export function startWindowLook(): void {
  const root = document.documentElement;
  let told: boolean | undefined;
  const tell = () => {
    const dark = root.dataset.theme === "dark";
    if (dark === told) return;
    told = dark;
    void post("look", { dark });
  };
  tell();
  new MutationObserver(tell).observe(root, { attributes: true, attributeFilter: ["data-theme"] });
}

/** Opens the app menu under a button. */
export function openAppMenu(button: HTMLElement): void {
  const box = button.getBoundingClientRect();
  void post("menu", { x: box.left, y: box.bottom + 4 });
}
