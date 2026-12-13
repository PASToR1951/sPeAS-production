import { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import { LoadingRows } from "../ui/skeleton";
import { Badge } from "../ui/badge";
import { Input } from "../ui/input";
import { toast } from "../ui/toast";
import { searchTopics, createTopic } from "../../lib/api/upload";
import { getErrorMessage } from "../../lib/api/http";
import { normalizeClassificationTerm } from "../../../../shared/classification";

export interface DocumentClassificationEditorValue {
  topicIds: number[];
  topicNames: string[];
  keywords: string[];
}

export function DocumentClassificationEditor({
  value,
  disabled = false,
  allowCreateTopic = true,
  idPrefix = "classification",
  onChange,
}: {
  value: DocumentClassificationEditorValue;
  disabled?: boolean;
  allowCreateTopic?: boolean;
  idPrefix?: string;
  onChange: (value: DocumentClassificationEditorValue) => void;
}) {
  const topicInputRef = useRef<HTMLInputElement>(null);
  const [topicQuery, setTopicQuery] = useState("");
  const [topicMatches, setTopicMatches] = useState<Array<{ id: number; name: string; status?: string }>>([]);
  const [topicBusy, setTopicBusy] = useState(false);
  const [topicLookup,setTopicLookup]=useState<string|null>(null);
  const lookupReady=topicLookup===topicQuery.trim()&&!topicBusy;
  const [keywordDraft, setKeywordDraft] = useState("");

  useEffect(() => {
    const query = topicQuery.trim();
    if (disabled || query.length < 2) {
      setTopicMatches([]);
      setTopicBusy(false);
      return;
    }
    let active = true;
    setTopicBusy(true);
    setTopicLookup(null);
    setTopicMatches([]);
    const timer = window.setTimeout(() => {
      void searchTopics(query)
        .then((matches) => {
          if (active) {setTopicMatches(matches);setTopicLookup(query);}
        })
        .catch(() => {
          if (active) {setTopicMatches([]);setTopicLookup(null);}
        })
        .finally(() => {
          if (active) setTopicBusy(false);
        });
    }, 180);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [disabled, topicQuery]);

  function addTopic(id: number, name: string) {
    if (value.topicIds.includes(id) || value.topicIds.length >= 5) return;
    onChange({ ...value, topicIds: [...value.topicIds, id], topicNames: [...value.topicNames, name] });
    setTopicQuery("");
    setTopicMatches([]);
    topicInputRef.current?.focus({ preventScroll: true });
  }

  async function createCurrentTopic() {
    const name = topicQuery.trim();
    if (!lookupReady || topicMatches.length || name.length < 2 || value.topicIds.length >= 5) return;
    setTopicBusy(true);
    try {
      const topic = await createTopic(name);
      addTopic(Number(topic.id), topic.name);
    } catch (error) {
      toast.error(getErrorMessage(error));
    } finally {
      setTopicBusy(false);
    }
  }

  function addKeywords(terms: string[]) {
    const keywords = [...value.keywords];
    const existing = new Set(keywords.map(normalizeClassificationTerm));
    for (const raw of terms) {
      const term = raw.trim().replace(/\s+/gu, " ");
      const normalized = normalizeClassificationTerm(term);
      if (!normalized || existing.has(normalized)) continue;
      existing.add(normalized);
      keywords.push(term);
    }
    if (keywords.length !== value.keywords.length) onChange({ ...value, keywords });
  }

  return <div className="peas-classification-editor">
    <div className="peas-classification-editor__group">
      <label htmlFor={`${idPrefix}-topic-search`}>Topics</label>
      <div className="peas-document-tag-editor__input">
        <Input ref={topicInputRef} id={`${idPrefix}-topic-search`} aria-label={allowCreateTopic ? "Search or add topics" : "Search topics"} value={topicQuery} disabled={disabled || value.topicIds.length >= 5} placeholder={allowCreateTopic ? "Search or add topics…" : "Search approved topics…"} onChange={(event) => setTopicQuery(event.currentTarget.value)} onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); if(!lookupReady)return; if (topicMatches[0]) addTopic(topicMatches[0].id, topicMatches[0].name); else if (allowCreateTopic) void createCurrentTopic(); } }} />
        {topicQuery.trim().length >= 2 ? (
          <div className="peas-document-tag-editor__suggestions" role="group" aria-label="Topic suggestions">
            {!lookupReady ? (
              topicBusy ? <LoadingRows label="Searching topics…" rows={1} /> : <span role="status">Search unavailable. Try again.</span>
            ) : topicMatches.map((topic) => (
              <button type="button" key={topic.id} onClick={() => addTopic(topic.id, topic.name)}>{topic.name}</button>
            ))}
            {allowCreateTopic && lookupReady && !topicMatches.length ? (
              <button type="button" onClick={() => void createCurrentTopic()}>Add “{topicQuery.trim()}”</button>
            ) : null}
          </div>
        ) : null}
      </div>
      {value.topicNames.length ? <div className="peas-keyword-input__badges" role="list" aria-label="Selected topics">{value.topicNames.map((name, index) => <Badge key={`${name}-${index}`} tone="blue" role="listitem">{name}<button className="peas-classification-editor__remove" type="button" aria-label={`Remove topic ${name}`} disabled={disabled} onClick={() => onChange({ ...value, topicIds: value.topicIds.filter((_, itemIndex) => itemIndex !== index), topicNames: value.topicNames.filter((_, itemIndex) => itemIndex !== index) })}><X aria-hidden="true" /></button></Badge>)}</div> : null}
      <p>Shared subject headings.</p>
    </div>

    <div className="peas-classification-editor__group">
      <label htmlFor={`${idPrefix}-keyword-input`}>Keywords</label>
      <Input
        id={`${idPrefix}-keyword-input`}
        aria-label="Add keywords"
        value={keywordDraft}
        disabled={disabled}
        placeholder="Add keyword and press Enter"
        onChange={(event) => {
          const parts = event.currentTarget.value.split(";");
          const draft = parts.pop() ?? "";
          if (parts.length) addKeywords(parts);
          setKeywordDraft(parts.length ? draft.trim() : draft);
        }}
        onKeyDown={(event) => {
          if ((event.key === "Enter" || event.key === ";") && keywordDraft.trim()) {
            event.preventDefault();
            addKeywords([keywordDraft]);
            setKeywordDraft("");
          } else if (event.key === "Backspace" && !keywordDraft && value.keywords.length) {
            onChange({ ...value, keywords: value.keywords.slice(0, -1) });
          }
        }}
        onBlur={() => {
          addKeywords([keywordDraft]);
          setKeywordDraft("");
        }}
      />
      {value.keywords.length ? <div className="peas-keyword-input__badges" role="list" aria-label="Selected keywords">{value.keywords.map((keyword, index) => <Badge key={`${keyword}-${index}`} tone="green" role="listitem">{keyword}<button className="peas-classification-editor__remove" type="button" aria-label={`Remove keyword ${keyword}`} disabled={disabled} onClick={() => onChange({ ...value, keywords: value.keywords.filter((_, itemIndex) => itemIndex !== index) })}><X aria-hidden="true" /></button></Badge>)}</div> : null}
    </div>
  </div>;
}
