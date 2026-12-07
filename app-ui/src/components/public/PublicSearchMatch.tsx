const strokeCount = 20;

export function PublicSearchMatch({ text, query = "" }: { text: string; query?: string }) {
  const term = query.trim();
  if (!term) return text;

  const literal = term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const parts = text.split(new RegExp(`(${literal})`, "iu"));
  if (parts.length === 1) return text;

  // Start at a stable stroke for this text, then vary successive matches.
  let seed = 0;
  for (let index = 0; index < text.length; index++) {
    seed = (Math.imul(31, seed) + text.charCodeAt(index)) >>> 0;
  }

  return parts.map((part, index) => {
    if (index % 2 === 0) return part;

    const stroke = (seed + (index - 1) / 2) % strokeCount;
    return (
      <mark
        className="peas-public-search-match"
        key={index}
        style={{
          backgroundSize: `100% ${strokeCount * 100}%`,
          backgroundPositionY: `${100 * stroke / (strokeCount - 1)}%`,
        }}
      >
        {part}
      </mark>
    );
  });
}
