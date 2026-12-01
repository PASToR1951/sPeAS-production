import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowRight, Search } from "lucide-react";
import { PublicSearchCombobox } from "../../components/public/PublicSearchCombobox";
import { PublicSearchOverlay } from "../../components/public/PublicSearchOverlay";
import { Button } from "../../components/ui/button";
import { searchResultsUrl } from "../../lib/api/public";
import { markPendingSearch } from "../../lib/api/search";
import { CATEGORY_ORDER, getCategoryMeta, type DocumentCategory } from "../../lib/constants/categories";

export function HomeRepositorySearch({ slot, canvasMode }: { slot: HTMLElement | null; canvasMode: boolean }) {
  const formRef = useRef<HTMLFormElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<DocumentCategory>("All");
  const [compact, setCompact] = useState(false);
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);

  useLayoutEffect(() => {
    const form = formRef.current;
    const trigger = triggerRef.current;
    const hero = form?.closest("section");
    const header = slot?.closest("header");
    const field = form?.querySelector<HTMLElement>(".peas-public-search-combobox");
    if (!form || !trigger || !hero || !header || !field || !slot || canvasMode) return;

    let frame = 0;
    let triggerActive: boolean | undefined;
    const update = () => {
      frame = 0;
      const navBottom = header.getBoundingClientRect().bottom;
      // Keep autocomplete available while its results extend below the hero.
      const readingSuggestions = field.getAttribute("aria-expanded") === "true";
      const useTrigger = readingSuggestions
        ? hero.getBoundingClientRect().bottom <= navBottom
        : form.getBoundingClientRect().top <= navBottom;
      if (useTrigger === triggerActive) return;
      const moveFocus = useTrigger ? form.contains(document.activeElement) : document.activeElement === trigger;

      form.classList.toggle("is-faded", useTrigger);
      trigger.classList.toggle("is-visible", useTrigger);
      form.inert = useTrigger;
      trigger.inert = !useTrigger;
      if (moveFocus) (useTrigger ? trigger : form.querySelector("input"))?.focus({ preventScroll: true });
      triggerActive = useTrigger;
      setCompact(useTrigger);
    };
    function schedule() {
      if (!frame) frame = requestAnimationFrame(update);
    }
    const visibility = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) window.addEventListener("scroll", schedule, { passive: true });
      else window.removeEventListener("scroll", schedule);
      schedule();
    });
    visibility.observe(hero);
    const sizes = new ResizeObserver(schedule);
    for (const element of [form, hero, slot, header]) sizes.observe(element);
    const suggestions = new MutationObserver(schedule);
    suggestions.observe(field, { attributes: true, attributeFilter: ["aria-expanded"] });
    update();
    return () => {
      visibility.disconnect();
      sizes.disconnect();
      suggestions.disconnect();
      window.removeEventListener("scroll", schedule);
      cancelAnimationFrame(frame);
      form.classList.remove("is-faded");
      form.inert = false;
    };
  }, [canvasMode, slot]);

  function submit() {
    if (!canvasMode) window.location.href = searchResultsUrl(query, category);
  }

  return <>
    <form ref={formRef} className="peas-public-hero-search" inert={canvasMode} onSubmit={(event) => {
      event.preventDefault();
      markPendingSearch(query, "home");
      submit();
    }}>
      <PublicSearchCombobox value={query} active={!compact} category={category} source="home" onChange={setQuery}
        onSubmit={submit} ariaLabel="Search documents" placeholder="Search the repository" />
      <select aria-label="Filter search category" value={category} onChange={(event) => setCategory(event.currentTarget.value as DocumentCategory)}>
        {CATEGORY_ORDER.map((item) => <option key={item} value={item}>{getCategoryMeta(item).label}</option>)}
      </select>
      <Button type="submit">Search <ArrowRight aria-hidden="true" /></Button>
    </form>
    {slot && !canvasMode && createPortal(
      <button ref={triggerRef} className="peas-home-search-trigger" type="button" aria-label="Search the repository from navigation"
        aria-haspopup="dialog" aria-expanded={open} onClick={(event) => { event.currentTarget.focus({ preventScroll: true }); setOpen(true); }}>
        <span className="peas-home-search-trigger__content"><Search aria-hidden="true" /><span>{query || "Search the repository"}</span></span>
      </button>, slot)}
    {open && <PublicSearchOverlay draft={{ query, category, setQuery, setCategory }} onClose={close} />}
  </>;
}
