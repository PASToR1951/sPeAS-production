import { Skeleton } from "../ui/skeleton";

export function ReportLoadingPanel({ chart = false }: { chart?: boolean }) {
  return (
    <div className="peas-report-panel peas-report-loading-panel" aria-hidden="true">
      <Skeleton className="peas-skeleton-line" />
      {chart ? <Skeleton className="peas-report-chart-skeleton" /> :
        Array.from({ length: 5 }, (_, index) => (
          <div className="peas-report-loading-row" key={index}>
            <Skeleton /><Skeleton /><Skeleton />
          </div>
        ))}
    </div>
  );
}
