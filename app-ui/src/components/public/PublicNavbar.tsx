import { isStaffRole, STAFF_WORKSPACE } from "../../../../shared/staffRoles";
import { getNewsArticleSlug } from "../../../../shared/newsArticlePaths";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { KeyRound, LayoutDashboard, LogOut, Menu, X } from "lucide-react";
import { Button, buttonVariants } from "../ui/button";
import { usePublicSession } from "./PublicSessionProvider";
import { PublicSearchCombobox } from "./PublicSearchCombobox";
import { PublicSearchOverlay } from "./PublicSearchOverlay";
import { searchResultsUrl } from "../../lib/api/public";
import { markPendingSearch } from "../../lib/api/search";

const links = [
  { label: "Home", href: "/index.html" },
  { label: "News", href: "/news.html" },
  { label: "FAQ", href: "/faq.html" },
  { label: "Contact", href: "/contact.html" },
];

const repositoryLink = { label: "Browse Repository", href: "/pages/searchResultsPage.html" };

export function PublicNavbar({ canvasMode = false, search }: { canvasMode?: boolean; search?: ReactNode } = {}) {
  const [open, setOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const suppressSearchFocusRef = useRef(false);
  const suppressSearchFocusTimerRef = useRef<number | null>(null);
  const [scrolled, setScrolled] = useState(false);
  const alwaysGreen = usesAlwaysGreenNavbar();
  const { session, signOut } = usePublicSession();
  const role = session?.role;
  const isAdmin = role === "admin";
  const authenticated = Boolean(session?.authenticated && (isAdmin || isStaffRole(role)));
  const passwordPending = session?.user?.passwordSetupRequired;
  const workspacePath = passwordPending ? "/log-in.html?setup=1" : isAdmin ? "/admin/dashboard.html" : STAFF_WORKSPACE;
  const workspaceLabel = passwordPending ? "Set your password" : isAdmin ? "Dashboard" : "Staff workspace";
  const WorkspaceIcon = passwordPending ? KeyRound : LayoutDashboard;

  useEffect(() => {
    if (alwaysGreen) return;

    const updateScrolled = () => {
      const nextScrolled = window.scrollY > 16;
      setScrolled((current) => (current === nextScrolled ? current : nextScrolled));
    };

    updateScrolled();
    window.addEventListener("scroll", updateScrolled, { passive: true });
    return () => window.removeEventListener("scroll", updateScrolled);
  }, [alwaysGreen]);

  useEffect(() => () => {
    if (suppressSearchFocusTimerRef.current !== null) window.clearTimeout(suppressSearchFocusTimerRef.current);
  }, []);

  useEffect(() => {
    if (!open) return;

    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", closeOnEscape);

    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", closeOnEscape);
    };
  }, [open]);

  const handleLogout = async () => {
    setSigningOut(true);
    try {
      await signOut();
    } finally {
      setSigningOut(false);
    }
  };

  const closeSearch = useCallback(() => {
    suppressSearchFocusRef.current = true;
    setSearchOpen(false);
    if (suppressSearchFocusTimerRef.current !== null) window.clearTimeout(suppressSearchFocusTimerRef.current);
    suppressSearchFocusTimerRef.current = window.setTimeout(() => {
      suppressSearchFocusRef.current = false;
      suppressSearchFocusTimerRef.current = null;
    }, 300);
  }, []);

  return (
    <header inert={canvasMode} className={`peas-public-navbar${alwaysGreen || scrolled ? " is-scrolled" : ""}`}>
      <a className="peas-public-brand" href="/index.html" aria-label="PeAS home">
        <img src="/Components/images/spud_logo_s.png" alt="" />
        <span className="peas-public-brand__text">
          <strong>Office of Research & Publications</strong>
          <small>St. Paul University – Dumaguete</small>
        </span>
        <strong className="peas-public-brand__compact" aria-hidden="true">PeAS</strong>
      </a>

      {search ?? <NavbarSearch className="peas-public-navbar-search" onFocus={() => { if (!suppressSearchFocusRef.current) setSearchOpen(true); }} />}

      <nav className="peas-public-navlinks" aria-label="Public navigation">
        {links.map((link) => <a href={link.href} key={link.href} aria-current={isActivePath(link.href) ? "page" : undefined}>{link.label}</a>)}
      </nav>

      <div className="peas-public-nav-actions">
        <a
          className="peas-public-repository-button"
          href={repositoryLink.href}
          aria-current={isActivePath(repositoryLink.href) ? "page" : undefined}
        >
          {repositoryLink.label}
        </a>
        {authenticated ? (
          <>
            <a
              className={buttonVariants({ variant: "ghost", className: "peas-public-workspace-button" })}
              href={workspacePath}
              aria-label={workspaceLabel}
              title={workspaceLabel}
            >
              <WorkspaceIcon aria-hidden="true" />
              <span>{workspaceLabel}</span>
            </a>
            <Button
              variant="ghost"
              size="icon"
              className="peas-public-logout-button"
              aria-label="Logout"
              title="Logout"
              disabled={signingOut}
              onClick={handleLogout}
            >
              <LogOut aria-hidden="true" />
            </Button>
          </>
        ) : null}
        <button className="peas-public-mobile-toggle" type="button" aria-label="Open navigation" onClick={() => setOpen(true)}>
          <Menu aria-hidden="true" />
        </button>
      </div>

      {open ? (
        <div className="peas-public-mobile-menu" onMouseDown={(event) => {
          if (event.target === event.currentTarget) setOpen(false);
        }}>
          <div className="peas-public-mobile-panel" role="dialog" aria-modal="true" aria-labelledby="peas-mobile-menu-title">
            <div className="peas-public-mobile-head">
              <span id="peas-mobile-menu-title">PeAS</span>
              <button type="button" aria-label="Close navigation" onClick={() => setOpen(false)}>
                <X aria-hidden="true" />
              </button>
            </div>
            <NavbarSearch
              className="peas-public-mobile-search"
              onFocus={() => {
                setOpen(false);
                setSearchOpen(true);
              }}
            />
            {links.map((link) => (
              <a
                href={link.href}
                key={link.href}
                aria-current={isActivePath(link.href) ? "page" : undefined}
                onClick={() => setOpen(false)}
              >
                {link.label}
              </a>
            ))}
            <a
              className="peas-public-repository-button"
              href={repositoryLink.href}
              aria-current={isActivePath(repositoryLink.href) ? "page" : undefined}
              onClick={() => setOpen(false)}
            >
              {repositoryLink.label}
            </a>
          </div>
        </div>
      ) : null}
      {searchOpen ? <PublicSearchOverlay onClose={closeSearch} /> : null}
    </header>
  );
}

function NavbarSearch({ className, onFocus }: { className: string; onFocus?: () => void }) {
  const [query, setQuery] = useState("");

  const submitSearch = useCallback(() => {
    window.location.href = searchResultsUrl(query, "All");
  }, [query]);

  return (
    <form
      className={className}
      role="search"
      onSubmit={(event) => {
        event.preventDefault();
        markPendingSearch(query, "results");
        submitSearch();
      }}
    >
      <PublicSearchCombobox
        value={query}
        category="All"
        source="results"
        onChange={setQuery}
        onSubmit={submitSearch}
        ariaLabel="Search the repository from navigation"
        placeholder="Search the repository"
        onFocus={onFocus}
      />
    </form>
  );
}

function usesAlwaysGreenNavbar() {
  const { pathname } = window.location;
  return ["/news.html", "/faq.html", "/contact", "/contact.html"].includes(pathname) ||
    getNewsArticleSlug(pathname) !== null;
}

function isActivePath(href: string) {
  const current = window.location.pathname;
  if (href === "/index.html") return current === "/" || current === "/index.html";
  if (href === "/news.html" && getNewsArticleSlug(current) !== null) return true;
  return current === href;
}
