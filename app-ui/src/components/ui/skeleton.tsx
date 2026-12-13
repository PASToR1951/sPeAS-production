import * as React from "react";
import { cn } from "../../lib/utils";

export function Skeleton({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("peas-ui-skeleton", className)} {...props} />;
}

export function InlineSkeleton({ label, width = "6em" }: { label?: string; width?: string }) {
  return <span
    className="peas-ui-skeleton peas-inline-skeleton"
    style={{ width }}
    role={label ? "status" : undefined}
    aria-label={label}
    aria-hidden={label ? undefined : true}
  />;
}

export function LoadingChips({ label }: { label: string }) {
  return (
    <div className="peas-loading-chips" role="status" aria-label={label}>
      {[108, 142, 92, 132, 116, 84].map((width) => (
        <Skeleton key={width} style={{ width }} aria-hidden="true" />
      ))}
    </div>
  );
}

export function LoadingRows({ label, rows = 3 }: { label: string; rows?: number }) {
  return (
    <div className="peas-loading-rows" role="status">
      <span className="sr-only">{label}</span>
      {Array.from({ length: rows }, (_, index) => (
        <div className="peas-loading-rows__row" aria-hidden="true" key={index}>
          <Skeleton />
          <Skeleton />
        </div>
      ))}
    </div>
  );
}
