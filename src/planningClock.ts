/** One native boundary per mounted projection. Never poll for eligibility. */
export function watchPlanningClock(
  boundary: number,
  refresh: () => Promise<boolean>,
  host: Pick<Window, "setTimeout" | "clearTimeout" | "addEventListener" | "removeEventListener"> = window,
  page: Pick<Document, "hidden" | "addEventListener" | "removeEventListener"> = document,
  now = Date.now,
) {
  let timer: number | undefined;
  let disposed = false;
  let reading = false;
  let pending = false;
  let failures = 0;
  function arm(delay: number) {
    host.clearTimeout(timer);
    timer = host.setTimeout(run, Math.max(0, delay));
  }
  async function run() {
    if (disposed || page.hidden) return;
    if (reading) {
      pending = true;
      return;
    }
    reading = true;
    const updated = await refresh().catch(() => false);
    reading = false;
    if (disposed) return;
    if (pending) {
      pending = false;
      arm(0);
    } else if (!updated && ++failures <= 2) {
      arm(failures * 1000);
    } else if (!updated && boundary > now()) {
      // A failed early focus read must not consume the real deadline.
      arm(boundary - now());
    }
    // A successful read replaces the snapshot and installs the next boundary.
  }
  function wake() {
    if (disposed || page.hidden) return;
    failures = 0;
    arm(0);
  }
  host.addEventListener("focus", wake);
  host.addEventListener("pageshow", wake);
  page.addEventListener("visibilitychange", wake);
  arm(boundary - now());
  return () => {
    disposed = true;
    host.clearTimeout(timer);
    host.removeEventListener("focus", wake);
    host.removeEventListener("pageshow", wake);
    page.removeEventListener("visibilitychange", wake);
  };
}
