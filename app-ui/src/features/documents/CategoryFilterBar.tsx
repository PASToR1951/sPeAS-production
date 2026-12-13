import { InlineSkeleton } from "../../components/ui/skeleton";
import { CATEGORY_ORDER, getCategoryMeta, type DocumentCategory } from "../../lib/constants/categories";
import type { CategoryCount } from "../../lib/api/types";
import { CategoryIcon } from "../../components/documents/CategoryIcon";

interface CategoryFilterBarProps {
  categories: CategoryCount[] | null | undefined;
  selectedCategory: DocumentCategory;
  onSelectCategory: (category: DocumentCategory) => void;
}

export function CategoryFilterBar({ categories, selectedCategory, onSelectCategory }: CategoryFilterBarProps) {
  const countLabel = (category: DocumentCategory) => {
    if (!categories) return null;
    const count = category === "All"
      ? categories.reduce((sum, item) => sum + item.count, 0)
      : categories.find((item) => item.name === category)?.count ?? 0;
    return `${count} ${count === 1 ? "entry" : "entries"}`;
  };

  return (
    <div className="peas-category-filter-bar" role="group" aria-label="Document categories" aria-busy={categories === undefined}>
      <label className="peas-category-filter-select-wrap">
        <span className="sr-only">Document category</span>
        <select
          className="peas-category-filter-select"
          value={selectedCategory}
          aria-label="Document category"
          onChange={(event) => onSelectCategory(event.target.value as DocumentCategory)}
        >
          {CATEGORY_ORDER.map((categoryValue) => {
            const category = getCategoryMeta(categoryValue);
            const count = countLabel(categoryValue);
            return <option value={category.value} key={category.value}>{category.label}{count ? " (" + count + ")" : ""}</option>;
          })}
        </select>
        {categories === undefined ? <InlineSkeleton width="3.5em" /> : null}
      </label>
      {CATEGORY_ORDER.map((categoryValue) => {
        const category = getCategoryMeta(categoryValue);
        const count = countLabel(categoryValue);
        const active = selectedCategory === categoryValue;

        return (
          <button
            className={`peas-category-filter peas-category-tone-${category.tone}${active ? " is-active" : ""}`}
            type="button"
            key={category.value}
            aria-pressed={active}
            aria-label={count ? category.label + ", " + count : category.label}
            onClick={() => onSelectCategory(category.value)}
          >
            <span className="peas-category-filter__icon">
              <CategoryIcon category={category.value} />
            </span>
            <span className="peas-category-filter__copy">
              <span>{category.label}</span>
              {categories === undefined ? <InlineSkeleton width="4.5em" /> : count && <span>{count}</span>}
            </span>
          </button>
        );
      })}
    </div>
  );
}
