import { useMemo, useState } from "react";
import { findAbstractDraftSuggestions } from "../../../../shared/abstractDraftFormatting";
import { Button } from "../../components/ui/button";

export function AbstractDraftChecks({ title, text, onChange, disabled }: {
  title: string;
  text: string;
  onChange?: (text: string) => void;
  disabled?: boolean;
}) {
  const [dismissed, setDismissed] = useState<string[]>([]);
  const suggestions = useMemo(() => findAbstractDraftSuggestions(text, title), [text, title]);
  const visible = suggestions.map((item) => ({ ...item, id: `${item.start}:${item.excerpt}` }))
    .filter((item) => !dismissed.includes(item.id));
  if (!visible.length) return null;

  return <details className="peas-abstract-review-reference">
    <summary>Formatting checks ({visible.length})</summary>
    <ul>
      {visible.map((item) => <li key={item.id}>
        <p>{item.message}</p>
        <blockquote style={{ whiteSpace: "pre-wrap" }}>{text.slice(Math.max(0, item.start - 24), item.start + item.excerpt.length + 24)}</blockquote>
        {item.replacement !== undefined && onChange ? <Button type="button" size="sm" variant="outline" disabled={disabled} onClick={() => {
          const changed = text.slice(0, item.start) + item.replacement + text.slice(item.start + item.excerpt.length);
          onChange(changed.trim());
        }}>Apply suggestion</Button> : null}
        <Button type="button" size="sm" variant="ghost" disabled={disabled} onClick={() => setDismissed((current) => [...current, item.id])}>Dismiss</Button>
      </li>)}
    </ul>
  </details>;
}
