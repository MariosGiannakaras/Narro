export type Tag = { id: string; name: string; color: string; emoji: string };
export const tagKey = (name: string) =>
  name.trim().replace(/\s+/gu, " ").normalize("NFKC").toLowerCase().replace(/ς/g, "σ");

export function tagQuery(text: string, caret: number) {
  const match = /(?:^|\s)#([^#\s]*)$/u.exec(text.slice(0, caret));
  if (!match || (caret < text.length && !/\s/u.test(text[caret]))) return null;
  return { start: caret - match[1].length - 1, end: caret, value: match[1] };
}

export function tagChoices(catalog: Tag[], chosen: Tag[], search: string, color = "#627bd6", emoji = "") {
  const name = search.trim().replace(/^#+/u, "").trim();
  const key = tagKey(name);
  const known = [...catalog, ...chosen].some(t => tagKey(t.name) === key);
  const available = catalog.filter(t => tagKey(t.name).includes(key)
    && !chosen.some(s => s.id === t.id || tagKey(s.name) === tagKey(t.name)));
  if (key && !known) available.push({ id: "", name, color, emoji });
  return available;
}

export function acceptTag(text: string, token: NonNullable<ReturnType<typeof tagQuery>>) {
  const prefix = text.slice(0, token.start);
  const tail = text.slice(token.end).replace(/^\s/u, "");
  return { text: prefix + tail, caret: prefix.length };
}
