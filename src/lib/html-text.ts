/** Texto para JSX, NO HTML: nunca introducir metadatos remotos con un bridge nativo. */
export function htmlDescriptionText(html: string): string {
  const named: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
  return html
    .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, "")
    .replace(/<br\s*\/?\s*>|<\/p\s*>/gi, "\n")
    .replace(/<[^>]*>/g, "")
    .replace(/&([a-z]+);/gi, (entity, name: string) => named[name.toLowerCase()] ?? entity)
    .replace(/&#(x[0-9a-f]+|[0-9]+);/gi, (_, value: string) => {
      const point = value.toLowerCase().startsWith("x") ? parseInt(value.slice(1), 16) : parseInt(value, 10);
      return point > 0 && point <= 0x10ffff ? String.fromCodePoint(point) : "�";
    })
    .trim();
}
