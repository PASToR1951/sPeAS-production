import { ArrowRight } from "lucide-react";
import { DEFAULT_EXPERIENCE_OVERVIEW } from "../../../../Deno/shared/experienceConfig";
import { searchResultsUrl } from "../../lib/api/public";
import { CATEGORY_ORDER, getCategoryMeta } from "../../lib/constants/categories";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "../ui/tabs";
import { ExperienceCanvasText } from "./ExperienceCanvasText";
import "./PeasOverview.css";

export type PeasOverviewProps = Record<string, unknown>;

const COLLECTIONS = CATEGORY_ORDER.filter((category) => category !== "All");

function normalizeOverviewProps(input: PeasOverviewProps) {
  const defaults = DEFAULT_EXPERIENCE_OVERVIEW;
  const sourcePillars = Array.isArray(input.pillars) ? input.pillars : [];
  return {
    ...defaults,
    eyebrow: typeof input.eyebrow === "string" && input.eyebrow.trim() ? input.eyebrow : defaults.eyebrow,
    title: typeof input.title === "string" && input.title.trim() ? input.title : defaults.title,
    summary: typeof input.summary === "string" && input.summary.trim() ? input.summary : defaults.summary,
    pillars: defaults.pillars.map((fallback) => {
      const incoming = sourcePillars.find((item) => item && typeof item === "object" && (item as Record<string, unknown>).id === fallback.id) as Record<string, unknown> | undefined;
      return {
        ...fallback,
        description: typeof incoming?.description === "string" && incoming.description.trim()
          ? incoming.description
          : fallback.description,
      };
    }),
  };
}

export function PeasOverview(props: PeasOverviewProps & { canvasMode?: boolean }) {
  const canvasMode = props.canvasMode ?? false;
  const overview = normalizeOverviewProps(props);

  return (
    <section className="peas-overview" data-experience-section={canvasMode ? "OverviewBlock" : undefined} aria-labelledby="peas-overview-title">
      <div className="peas-overview__layout">
        <div className="peas-overview__copy">
          <span className="peas-overview__eyebrow">
            <img src="/Components/images/peas.png" alt="" width="32" height="32" />
            <ExperienceCanvasText enabled={canvasMode} block="OverviewBlock" field="eyebrow" label="Text above the PeAS overview title" value={overview.eyebrow} />
          </span>
          <h2 id="peas-overview-title"><ExperienceCanvasText enabled={canvasMode} block="OverviewBlock" field="title" label="PeAS overview title" value={overview.title} /></h2>
          <p><ExperienceCanvasText enabled={canvasMode} block="OverviewBlock" field="summary" label="PeAS overview summary" value={overview.summary} multiline /></p>
          <a className="peas-overview__cta" href={overview.ctaHref}>
            {overview.ctaLabel}
            <ArrowRight aria-hidden="true" />
          </a>
        </div>

        <Tabs className="peas-overview__details" defaultValue="preserve">
          <TabsList className="peas-overview__tabs" aria-label="How PeAS serves its readers">
            {overview.pillars.map(({ id, label }) => (
              <TabsTrigger className="peas-overview__tab" key={id} value={id}>{label}</TabsTrigger>
            ))}
          </TabsList>
          <div className="peas-overview__folder">
            {overview.pillars.map((pillar, index) => (
              <TabsContent className="peas-overview__panel" key={pillar.id} value={pillar.id}>
                <p><ExperienceCanvasText enabled={canvasMode} block="OverviewBlock" field={`pillars.${index}.description`} label={`${pillar.label} description`} value={pillar.description} multiline /></p>
                {pillar.id === "preserve" ? (
                  <ul className="peas-overview__collections" aria-label="Research collections">
                    {COLLECTIONS.map((category) => (
                      <li key={category}>
                        <a href={searchResultsUrl("", category)}>
                          {getCategoryMeta(category).label}
                          <ArrowRight aria-hidden="true" />
                        </a>
                      </li>
                    ))}
                  </ul>
                ) : pillar.id === "discover" ? (
                  <a href="#research-agenda">Browse research agendas <ArrowRight aria-hidden="true" /></a>
                ) : (
                  <a href="/faq.html#faq-category-accounts-and-access">Download help <ArrowRight aria-hidden="true" /></a>
                )}
              </TabsContent>
            ))}
          </div>
        </Tabs>
      </div>
    </section>
  );
}
