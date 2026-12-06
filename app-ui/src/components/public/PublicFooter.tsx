import { useEffect, useRef } from "react";

export function PublicFooter({ canvasMode }: { canvasMode: boolean }) {
  return (
    <footer className="peas-public-footer">
      <div className="peas-public-footer__inner">
        <div className="peas-public-footer__main">
          <div className="peas-public-footer__about">
            <a className="peas-public-footer-brand" href="/index.html">
              <img src="/Components/images/spud_logo_s.png" alt="" />
              <span>
                <strong>Office of Research &amp; Publications</strong>
                <small>St. Paul University – Dumaguete</small>
              </span>
            </a>
            <p>Preserving Paulinian research and making scholarship easier to discover.</p>
          </div>

          <nav aria-label="Footer navigation">
            <div>
              <strong>Explore</strong>
              <a href="/index.html">Home</a>
              <a href="/news.html">News</a>
              <a href="/faq.html">FAQ</a>
            </div>
            <div>
              <strong>Support</strong>
              <a href="/contact.html">Contact the office</a>
              <a href="/pages/miscellaneous/T&amp;A-Public.html">Terms</a>
              <a href="/pages/miscellaneous/Privacy.html">Privacy</a>
            </div>
          </nav>
        </div>
        <div className="peas-public-footer__meta">
          <p>&copy; {new Date().getFullYear()} PeAS. All Rights Reserved.</p>
          <p>Paulinian electronic Archiving System</p>
        </div>
      </div>
      {canvasMode ? null : <FooterCredits />}
    </footer>
  );
}

function FooterCredits() {
  const creditsRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const credits = creditsRef.current;
    const page = document.scrollingElement;
    if (!credits || !page) return;

    const controller = new AbortController();
    const options = { passive: true, signal: controller.signal };
    const distanceToBottom = () => page.scrollHeight - page.clientHeight - page.scrollTop;
    let atBottom = distanceToBottom() <= 1;
    let lastScroll = -Infinity;
    let lastWheel = -Infinity;
    let fallbackTimer: number | undefined;
    let touchStart: Touch | undefined;

    const hideFallback = () => {
      window.clearTimeout(fallbackTimer);
      credits.removeAttribute("data-fallback-reveal");
    };

    const updateOverscroll = () => {
      const distance = distanceToBottom();
      lastScroll = performance.now();
      atBottom = distance <= 1;
      const nativeOverscroll = distance < -1;
      if (nativeOverscroll || !atBottom) {
        hideFallback();
        touchStart = undefined;
      }
      if (nativeOverscroll) credits.style.setProperty("--peas-bottom-overscroll", `${-distance}px`);
      credits.toggleAttribute("data-overscrolling", nativeOverscroll);
    };

    const revealFallback = () => {
      if (distanceToBottom() > 1 || credits.hasAttribute("data-overscrolling")) return;
      window.clearTimeout(fallbackTimer);
      // Give the browser a chance to report a native bounce first.
      fallbackTimer = window.setTimeout(() => {
        if (distanceToBottom() > 1 || credits.hasAttribute("data-overscrolling")) return;
        credits.setAttribute("data-fallback-reveal", "");
        fallbackTimer = window.setTimeout(hideFallback, 2600);
      }, 90);
    };

    const isPageGesture = (event: Event) =>
      !event.defaultPrevented &&
      !(event.target instanceof Element && event.target.closest(
        'dialog, [role="dialog"], [role="alertdialog"], [role="listbox"], input, textarea, select, [contenteditable]',
      ));

    window.addEventListener("scroll", updateOverscroll, options);
    window.addEventListener("wheel", (event) => {
      const now = performance.now();
      // Ignore wheel momentum from the scroll that reached the footer.
      const newGesture = now - Math.max(lastWheel, lastScroll) >= 180;
      lastWheel = now;
      if (atBottom && newGesture && event.deltaY > Math.abs(event.deltaX) && !event.ctrlKey && isPageGesture(event)) {
        revealFallback();
      }
    }, options);
    window.addEventListener("touchstart", (event) => {
      touchStart = event.touches.length === 1 && distanceToBottom() <= 1 && isPageGesture(event)
        ? event.touches[0]
        : undefined;
    }, options);
    window.addEventListener("touchmove", (event) => {
      if (!touchStart || event.touches.length !== 1) return;
      const touch = event.touches[0];
      const upward = touchStart.clientY - touch.clientY;
      if (upward >= 40 && upward > Math.abs(touch.clientX - touchStart.clientX)) {
        touchStart = undefined;
        revealFallback();
      }
    }, options);
    const stopTouch = () => { touchStart = undefined; };
    window.addEventListener("touchend", stopTouch, options);
    window.addEventListener("touchcancel", stopTouch, options);
    window.addEventListener("keydown", (event) => {
      if (event.key === "PageDown" && !event.repeat && isPageGesture(event)) revealFallback();
    }, options);

    return () => {
      controller.abort();
      hideFallback();
    };
  }, []);

  return (
    <div className="peas-public-footer__credits" ref={creditsRef}>
      <span>Developed by</span>
      <ul>
        <li>Christian James B. Anadon</li>
        <li>James Dale A. Grafe</li>
        <li>Kurt Dustine L. Yrad</li>
      </ul>
    </div>
  );
}
