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

    function updateOverscroll() {
      if (!credits || !page) return;
      const overscroll = Math.max(0, page.scrollTop - (page.scrollHeight - page.clientHeight));
      credits.style.setProperty("--peas-bottom-overscroll", `${overscroll}px`);
      credits.toggleAttribute("data-overscrolling", overscroll > 1);
    }

    window.addEventListener("scroll", updateOverscroll, { passive: true });
    return () => window.removeEventListener("scroll", updateOverscroll);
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
