// The app: the first-run intro and setup, the shell, and the screen for the current path. It is always signed in to
// the store on this computer (desktop/main/main.ts), so there is no sign-in screen.
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { AppShell } from "@/components/shell/AppShell";
import { LoadError, LoadingPage } from "@/components/training/LoadStates";
import { ErrorBoundary } from "@/components/ui";
import { t } from "@/lib/i18n";
import { findRoute, pageTitle } from "./routes";
import { navigate, ParamsContext, useLocation } from "./router";
import { changeDeveloper, readDeveloper } from "./developer";
import { setCoffeeHidden } from "./coffeeChip";
import { INTRO_SEEN, PRIVACY_PATH, PRIVACY_SEEN, readCleanup, readIntro, type CleanupOffer } from "./welcome";
import { markWhatsNew, SHOW_WHATS_NEW, whatsNewDue } from "./whatsNew";

// The first-run intro and the move from CorosLink: full window, before the shell, loaded only when shown.
const Intro = lazy(() => import("./pages/Intro"));
const Move = lazy(() => import("./pages/Move"));
import { useFirstRun } from "./setup";
import { SETUP_PATH } from "./setupFlow";

// First-run setup fills the window, outside the shell (pages/Setup.tsx).
const Setup = lazy(() => import("./pages/Setup"));
// What's new, over the app once a release after an update (whatsNew.ts).
const WhatsNew = lazy(() => import("./parts/WhatsNew"));
// "CorosLink is still on this Mac", once the app is up and CorosLink's files are found (parts/CorosLinkCleanup.tsx).
const CorosLinkCleanup = lazy(() => import("./parts/CorosLinkCleanup"));

export function App() {
  const { pathname, key } = useLocation();
  const [sample, setSample] = useState(false);
  useEffect(() => {
    void readDeveloper().then(async (d) => {
      setSample(!!d?.sample);
      // The coffee pill hidden for screenshots comes back once developer mode is off, however it was turned off.
      if (d && !d.devMode) setCoffeeHidden(false);
      // Plans and workouts the page kept in its own storage move into this computer's store, once (never the sample athlete's).
      if (d && !d.sample && (await import("@/data/sync").then((s) => s.syncView()).catch(() => null))) (await import("@/data/local/fromBrowser")).moveFromBrowser();
    });
  }, []);
  const found = findRoute(pathname);
  const onWelcome = pathname === "/welcome" || pathname.startsWith("/welcome/");
  const [intro, setIntro] = useState<"checking" | "pending" | "privacy" | "seen">("checking");

  // First launch: the intro comes before anything else, until the athlete goes on to the app (main/settings.ts). An
  // install from before the privacy question gets that question alone, once.
  useEffect(() => {
    void readIntro().then((s) => setIntro((now) => (now === "checking" ? (s.intro ? "pending" : s.privacy ? "privacy" : "seen") : now)));
    const seen = () => setIntro("seen");
    // Answered inside the intro, the intro still has to be left; answered in its own window, that's all there was.
    const answered = () => setIntro((now) => (now === "privacy" ? "seen" : now));
    addEventListener(INTRO_SEEN, seen);
    addEventListener(PRIVACY_SEEN, answered);
    return () => { removeEventListener(INTRO_SEEN, seen); removeEventListener(PRIVACY_SEEN, answered); };
  }, []);
  useEffect(() => {
    if (intro === "pending" && !onWelcome) navigate("/welcome", { replace: true });
    if (intro === "privacy" && !onWelcome) navigate(PRIVACY_PATH, { replace: true });
  }, [intro, onWelcome]);
  // Setup comes after the intro: it waits until the athlete has left the intro (setup.ts).
  const firstRun = useFirstRun(intro === "seen", pathname);

  // What's new: once the app itself is up (not the intro, privacy window or setup), when this release's sheet hasn't
  // shown yet; Help → What's New… (`?whats-new`) and the Developer page open it any time.
  const [whatsNew, setWhatsNew] = useState(false);
  const inApp = intro === "seen" && firstRun !== "checking" && !onWelcome && pathname !== SETUP_PATH;
  useEffect(() => {
    if (!inApp) return;
    let live = true;
    const asked = new URLSearchParams(location.search).has("whats-new");
    if (asked) navigate(pathname, { replace: true });
    void (asked ? Promise.resolve(true) : whatsNewDue()).then((due) => { if (live && due) { setWhatsNew(true); void markWhatsNew(); } });
    return () => { live = false; };
    // Asked once the app is up; later pages don't ask again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inApp]);
  useEffect(() => {
    const show = () => setWhatsNew(true);
    addEventListener(SHOW_WHATS_NEW, show);
    return () => removeEventListener(SHOW_WHATS_NEW, show);
  }, []);

  // Asked once a launch, after What's new, and never over the sample athlete.
  const [cleanup, setCleanup] = useState<CleanupOffer | null>(null);
  const cleanupAsked = useRef(false);
  useEffect(() => {
    if (!inApp || whatsNew || sample || cleanupAsked.current) return;
    cleanupAsked.current = true;
    void readCleanup().then((offer) => { if (offer?.ask) setCleanup(offer); });
  }, [inApp, whatsNew, sample]);

  useEffect(() => { document.title = found ? pageTitle(found.route) : "C-LINK"; }, [found]);

  if (onWelcome) return <Suspense fallback={<LoadingPage label="C-LINK" />}>{pathname === "/welcome/move" ? <Move /> : <Intro />}</Suspense>;
  if (intro !== "seen") return <LoadingPage label="C-LINK" />;
  if (firstRun === "checking") return <LoadingPage label="C-LINK" />;
  if (pathname === SETUP_PATH) return <Suspense fallback={<LoadingPage label="C-LINK" />}><Setup /></Suspense>;
  if (!found) {
    return <AppShell><main className="page"><div className="notice" role="alert">{t("There is no page at {path}.", { path: pathname })}</div></main></AppShell>;
  }
  const { route, params } = found;
  const Page = route.page;
  const screen = route.layouts.reduceRight(
    (children, layout) => { const Layout = layout.default; return <Layout>{children}</Layout>; },
    // A screen that fails to draw says so in its place, with Try again; the sidebar and every other screen carry on.
    <ErrorBoundary resetKey={key} fallback={(retry) => <LoadError error={new Error(t("This screen couldn't be shown."))} onRetry={retry} />}>
      <Suspense fallback={<LoadingPage label={pageTitle(route)} />}><Page key={key} /></Suspense>
    </ErrorBoundary>,
  );
  return (
    <Suspense>
      <AppShell>
        <ParamsContext value={params}>{screen}</ParamsContext>
      </AppShell>
      {/* Never mistaken for the real thing: sample data says so on every screen. */}
      {whatsNew ? <Suspense fallback={null}><WhatsNew onClose={() => setWhatsNew(false)} /></Suspense> : null}
      {cleanup && !whatsNew ? <Suspense fallback={null}><CorosLinkCleanup offer={cleanup} onClose={() => setCleanup(null)} /></Suspense> : null}
      {/* The way out of the sample athlete is right here: no trip to the Developer page, which is for developers. */}
      {sample ? <SampleExit /> : null}
    </Suspense>
  );
}

/** Sample data on: a bright button at the top right, on every screen, that goes back to the athlete's own data
 * on the same screen. */
function SampleExit() {
  const [busy, setBusy] = useState(false);
  return (
    <button type="button" className="dev-sample-pill" disabled={busy}
      onClick={() => { setBusy(true); void changeDeveloper({ sample: false }, location.pathname + location.search).catch(() => setBusy(false)); }}>
      {t("Leave sample view")}
    </button>
  );
}
