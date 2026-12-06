import { useId, useRef, useState } from "react";
import { Copy } from "lucide-react";
import { Button } from "../../components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "../../components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../../components/ui/select";
import { toast } from "../../components/ui/toast";
import { Textarea } from "../../components/ui/textarea";
import { citationStyles, formatCitation, formatRecordDetails, type citationRecord, type CitationKind, type CitationStyle } from "./citation";

const actionLabels: Record<CitationKind, string> = {
  standalone: "Copy citation",
  issue: "Copy issue citation",
  paper: "Copy paper citation",
};

export function CitationAction({ record, contextualLabel }: {
  record: ReturnType<typeof citationRecord>;
  contextualLabel?: string;
}) {
  const label = actionLabels[record.kind];
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button variant="outline" aria-label={contextualLabel ? `${label} for ${contextualLabel}` : undefined}>
          <Copy aria-hidden="true" />{label}
        </Button>
      </DialogTrigger>
      <DialogContent className="peas-citation-dialog" aria-describedby={undefined}>
        <DialogHeader><DialogTitle>{label}</DialogTitle></DialogHeader>
        <CitationPreview record={record} />
      </DialogContent>
    </Dialog>
  );
}

function CitationPreview({ record }: { record: ReturnType<typeof citationRecord> }) {
  const [style, setStyle] = useState<CitationStyle>("APA");
  const [manualCopy, setManualCopy] = useState("");
  const formatLabelId = useId();
  const previewId = useId();
  const previewRef = useRef<HTMLParagraphElement>(null);
  const parts = formatCitation(record, style);

  async function copy(text: string, label: string, html?: string) {
    setManualCopy("");
    try {
      if (html && navigator.clipboard?.write && typeof ClipboardItem === "function") {
        const item = new ClipboardItem({
          "text/plain": new Blob([text], { type: "text/plain" }),
          "text/html": new Blob([html], { type: "text/html" }),
        });
        await navigator.clipboard.write([item]).catch(() => navigator.clipboard.writeText(text));
      } else {
        await navigator.clipboard.writeText(text);
      }
      toast.success(`${label} copied.`, { id: "public-citation-copy", closeButton: false });
    } catch {
      setManualCopy(text);
    }
  }

  return <>
    <div className="peas-citation-dialog__field">
      <span id={formatLabelId}>Format</span>
      <Select value={style} onValueChange={(value) => {
        setStyle(value as CitationStyle);
        setManualCopy("");
      }}>
        <SelectTrigger className="peas-citation-dialog__format" aria-labelledby={formatLabelId}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent className="peas-citation-dialog__format-menu" aria-labelledby={formatLabelId} align="start" collisionPadding={12}>
          {citationStyles.map((name) => <SelectItem key={name} value={name}>{name}</SelectItem>)}
        </SelectContent>
      </Select>
    </div>
    <div className="peas-citation-dialog__field" role="group" aria-labelledby={previewId}>
      <span id={previewId}>Preview</span>
      <p className="peas-citation-dialog__preview" ref={previewRef}>
        {parts.map(({ text, italic }, index) => italic ? <em key={index}>{text}</em> : text)}
      </p>
    </div>
    <DialogFooter>
      <Button onClick={() => void copy(parts.map(({ text }) => text).join(""), "Citation", previewRef.current?.innerHTML)}>Copy citation</Button>
      <Button variant="outline" onClick={() => void copy(formatRecordDetails(record), "Record details")}>Copy record details</Button>
    </DialogFooter>
    {manualCopy ? <>
      <p className="peas-citation-dialog__status" role="status">Clipboard unavailable. Select and copy the text below.</p>
      <Textarea readOnly aria-label="Text to copy" value={manualCopy} onFocus={(event) => event.currentTarget.select()} />
    </> : null}
  </>;
}
