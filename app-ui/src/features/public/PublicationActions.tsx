import { BookOpen, Download } from "lucide-react";
import { buttonVariants } from "../../components/ui/button";
import type { ReactNode } from "react";

type ActionLink = {
  href: string;
  label: string;
  accessibleLabel?: string;
  descriptionId?: string;
};

export function PublicationActions({ read, download, citation }: {
  read?: ActionLink & { opensInNewTab?: boolean };
  download?: ActionLink;
  citation?: ReactNode;
}) {
  return (
    <div className="peas-publication-actions">
      {read && (
        <a
          className={buttonVariants()}
          href={read.href}
          aria-label={read.accessibleLabel}
          target={read.opensInNewTab ? "_blank" : undefined}
          rel={read.opensInNewTab ? "noopener" : undefined}
        >
          <BookOpen aria-hidden="true" />{read.label}
          {read.opensInNewTab && <span className="sr-only"> (opens in a new tab)</span>}
        </a>
      )}
      {download && (
        <a className={buttonVariants({ variant: "outline" })} href={download.href} aria-label={download.accessibleLabel} aria-describedby={download.descriptionId}>
          <Download aria-hidden="true" />{download.label}
        </a>
      )}
      {citation}
    </div>
  );
}
