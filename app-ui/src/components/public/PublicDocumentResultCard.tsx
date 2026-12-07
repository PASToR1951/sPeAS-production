import { formatPublicationDate, formatYearRange } from "../../lib/formatters/date";
import { BookOpen, CalendarDays, UserRound } from "lucide-react";
import * as Popover from "@radix-ui/react-popover";
import { useEffect, useId, useRef, useState } from "react";
import { CategoryIcon } from "../documents/CategoryIcon";
import { PublicSearchMatch } from "./PublicSearchMatch";
import type { SessionResponse } from "../../lib/api/auth";
import type { DocumentRecord } from "../../lib/api/types";
import { getCategoryMeta } from "../../lib/constants/categories";

interface PublicDocumentResultCardProps {
  document: DocumentRecord;
  session?: SessionResponse | null;
  showDescription?: boolean;
  variant?: "default" | "recent" | "search";
  isNewest?: boolean;
  searchQuery?: string;
  matchedKeyword?: string;
  showCategoryBadge?: boolean;
}

function IssueAuthorPreview({ names, showIcon }: { names: string[]; showIcon: boolean }) {
  const [open, setOpen] = useState(false);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(closeTimer.current), []);

  const label = `${names.length} ${names.length === 1 ? "author" : "authors"}`;
  if (names.length === 0) return <span className="peas-issue-author-count">{label}</span>;

  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger
        className="peas-issue-author-count"
        onFocus={(event) => {
          if (event.currentTarget.matches(":focus-visible")) setOpen(true);
        }}
        onPointerEnter={(event) => {
          if (event.pointerType !== "mouse") return;
          clearTimeout(closeTimer.current);
          setOpen(true);
        }}
        onPointerLeave={(event) => {
          if (event.pointerType === "mouse") closeTimer.current = setTimeout(() => setOpen(false), 180);
        }}
      >
        {showIcon ? <UserRound aria-hidden="true" /> : null}
        {label}
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          className="peas-issue-author-preview"
          aria-label="Issue authors"
          align="start"
          sideOffset={6}
          collisionPadding={12}
          onOpenAutoFocus={(event) => event.preventDefault()}
          onCloseAutoFocus={(event) => event.preventDefault()}
          onPointerEnter={() => clearTimeout(closeTimer.current)}
          onPointerLeave={(event) => {
            if (event.pointerType === "mouse") setOpen(false);
          }}
        >
          <ul>{names.map((name, index) => <li key={`${name}-${index}`}>{name}</li>)}</ul>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

export function PublicDocumentResultCard({
  document,
  session,
  showDescription = false,
  variant = "default",
  isNewest = false,
  searchQuery,
  matchedKeyword,
  showCategoryBadge = true,
}: PublicDocumentResultCardProps) {
  const publicationId = useId();
  const category = getCategoryMeta(document.category);
  const basePath = document.isCompiled
    ? "/pages/guest-compiled.html"
    : "/pages/guest-single.html";
  const href = `${basePath}?id=${encodeURIComponent(document.publicId || String(document.id))}`;

  const isJournalIssue = document.isCompiled &&
    (document.category === "CONFLUENCE" || document.category === "SYNERGY");
  const issueAuthors = isJournalIssue && document.issueAuthorNames
    ? <IssueAuthorPreview names={document.issueAuthorNames} showIcon={variant !== "recent"} />
    : null;
  const issuePeriod = document.isCompiled ? formatYearRange(document.startYear, document.endYear) : "";
  const issueYear = document.startYear === document.endYear
    ? formatYearRange(document.startYear)
    : issuePeriod.replace("-", "–");
  const schoolYear = issueYear ? `SY ${issueYear}` : "";
  const publicationDate = isJournalIssue
    ? schoolYear || "School year not specified"
    : formatPublicationDate(document.publicationDate, document.datePrecision);

  if (variant === "search") {
    const action = document.isCompiled ? "Browse issue" : document.parentIssue ? "View paper" : "View document";
    const periodSuffix = ` (${issuePeriod})`;
    const title = issuePeriod && document.title.endsWith(periodSuffix)
      ? document.title.slice(0, -periodSuffix.length)
      : document.title;
    const visibleMatchedKeyword = matchedKeyword && !title.toLowerCase().includes(matchedKeyword.toLowerCase())
      ? matchedKeyword
      : undefined;
    const issueMetadata = document.isCompiled ? [
      document.issue && `Issue ${document.issue}`,
      isJournalIssue ? schoolYear : issuePeriod.replace("-", "–"),
      document.childCount > 0 && `${document.childCount} ${document.childCount === 1 ? "paper" : "papers"}`,
    ].filter(Boolean).join(" · ") : "";
    const parentIssue = document.parentIssue;
    const searchExcerpt = document.searchExcerpt ?? document.description;
    return (
      <article className={`peas-public-search-result-card peas-category-tone-${category.tone}`}>
        <a
          className="peas-public-search-result-card__action"
          href={href}
          aria-label={`${action}: ${title}`}
          aria-describedby={issueMetadata || parentIssue ? publicationId : undefined}
        >
          {action}
        </a>

        <div className="peas-public-search-result-card__content">
          <h3><PublicSearchMatch text={title} query={searchQuery} /></h3>
          {showCategoryBadge ? (
            <p className="peas-public-search-result-card__labels">
              <strong><PublicSearchMatch text={category.label} query={searchQuery} /></strong>
              {" · "}{document.isCompiled ? "Issue" : "Paper"}
            </p>
          ) : null}
          {visibleMatchedKeyword ? (
            <p className="peas-public-search-result-card__publication">
              Matched keyword: <PublicSearchMatch text={visibleMatchedKeyword} query={searchQuery} />
            </p>
          ) : null}
          {issueMetadata ? (
            <p id={publicationId} className="peas-public-search-result-card__publication">{issueMetadata}</p>
          ) : parentIssue ? (
            <p className="peas-public-search-result-card__publication">
              <span id={publicationId}>Published in <PublicSearchMatch text={parentIssue.label} query={searchQuery} /></span>{" "}
              <a
                className="peas-public-search-result-card__issue-link"
                href={`/pages/guest-compiled.html?id=${encodeURIComponent(parentIssue.id)}`}
                aria-label={`Browse full issue: ${parentIssue.label}`}
              >Browse full issue</a>
            </p>
          ) : null}
          {issueAuthors && <div className="peas-public-search-result-card__meta">{issueAuthors}</div>}
          {showDescription && searchExcerpt ? <em><PublicSearchMatch text={searchExcerpt} query={searchQuery} /></em> : null}
          {document.isCompiled ? null : (
            <div className="peas-public-search-result-card__meta">
              <span><UserRound aria-hidden="true" /><span><PublicSearchMatch text={document.authorsText} query={searchQuery} /></span></span>
              <span><CalendarDays aria-hidden="true" /> {publicationDate}</span>
            </div>
          )}
        </div>

      </article>
    );
  }

  if (variant === "recent") {
    const action = isJournalIssue ? "Browse issue" : "View document";
    return (
      <article className="peas-public-recent-card">
        <span className="peas-public-recent-card__topline">
          <span className="peas-public-recent-card__category">{category.label}</span>
          {isNewest ? <span className="peas-public-recent-card__newest">Newest</span> : null}
        </span>

        <div className="peas-public-recent-card__copy">
          <h3>{document.title}</h3>
          {showDescription && document.description ? <em>{document.description}</em> : null}
        </div>

        <div className="peas-public-recent-card__meta">
          {issueAuthors}
          {!document.isCompiled && <span>{document.authorsText}</span>}
          <span>{publicationDate}</span>
          {document.isCompiled && document.childCount > 0 ? (
            <span>{document.childCount} {document.childCount === 1 ? "work" : "works"}</span>
          ) : null}
        </div>

        <a className="peas-public-recent-card__action" href={href} aria-label={`${action}: ${document.title}`}>
          {action}
        </a>
      </article>
    );
  }

  return (
    <a className={`peas-public-document-card peas-category-tone-${category.tone}`} href={href}>
      <span className="peas-public-document-card__icon">
        <CategoryIcon category={category.value} />
      </span>
      <span className="peas-public-document-card__copy">
        <strong>{document.title}</strong>
        <small>
          {!document.isCompiled && `${document.authorsText} · `}{publicationDate}
        </small>
        {showDescription && document.description ? <em>{document.description}</em> : null}
      </span>
      <BookOpen aria-hidden="true" />
    </a>
  );
}
