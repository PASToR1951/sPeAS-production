import { ArrowRight, ArrowUpRight, LayoutTemplate, ListOrdered } from "lucide-react";
import { AdminPageHeader } from "../../components/layout/AdminPageHeader";
import { buttonVariants } from "../../components/ui/button";
import homePageScreenshot from "./home-page-screenshot.webp";

export function EditPagesPage() {
  return (
    <main className="peas-admin-island peas-edit-pages">
      <AdminPageHeader title="Edit Pages" description="Manage content displayed on the public website." />
      <div className="peas-edit-pages__content">
        <nav className="peas-edit-pages__links" aria-label="Page editors">
          <a className="peas-edit-pages__studio" href="/admin/Components/experience-studio.html">
            <LayoutTemplate aria-hidden="true" />
            <span>
              <strong>Experience Studio</strong>
              <small>Edit and preview the Home and FAQ pages.</small>
            </span>
            <ArrowRight aria-hidden="true" />
          </a>
          <a href="/admin/Components/research-agenda.html">
            <ListOrdered aria-hidden="true" />
            <span>
              <strong>Research Agenda</strong>
              <small>Manage the official research priorities shown on the Home page.</small>
            </span>
            <ArrowRight aria-hidden="true" />
          </a>
        </nav>
        <section className="peas-edit-pages__preview" aria-labelledby="edit-pages-preview-title">
          <header>
            <h2 id="edit-pages-preview-title">Home page screenshot</h2>
            <a className={buttonVariants({ variant: "ghost", size: "sm" })} href="/index.html">
              Open Home page
              <ArrowUpRight aria-hidden="true" />
            </a>
          </header>
          <img
            src={homePageScreenshot}
            alt="PeAS public Home page with the university logos, repository search, and research categories."
            width={1440}
            height={810}
          />
        </section>
      </div>
    </main>
  );
}
