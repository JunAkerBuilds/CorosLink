// Training data C-LINK's phone app sends with a Coach question ("Ask Coach about this"). It rides in the message
// text after the question, in a `<context>` block (CorosKit's `CoachContext.messageText`). Coach reads the whole
// text; the screen shows the question and the block's label. Pure.

const OPEN = '<context source="C-LINK" label="';
const CLOSE = "</context>";

export interface CoachContext { label: string; content: string }

/** A message's question and the context the phone folded in after it, if any. Same cut as CorosKit's `split`. */
export function splitContext(message: string): { text: string; context: CoachContext | null } {
  const open = message.lastIndexOf(OPEN);
  const labelEnd = open < 0 ? -1 : message.indexOf('">', open + OPEN.length);
  if (labelEnd < 0) return { text: message, context: null };
  let body = message.slice(labelEnd + 2);
  const end = body.lastIndexOf(CLOSE);
  if (end >= 0) body = body.slice(0, end);
  return { text: message.slice(0, open).trim(), context: { label: message.slice(open + OPEN.length, labelEnd), content: body.trim() } };
}

/** What a message asks, for a title or a preview: its question, or the context's label when it came alone. */
export function askedText(message: string): string {
  const { text, context } = splitContext(message);
  if (text) return text;
  if (context) return context.label.trim() || context.content;
  return message;
}

/** A saved title without the start of a context block, which older titles were cut from mid-tag. */
export function titleWithoutContext(title: string): string {
  const full = title.lastIndexOf(OPEN);
  const at = full >= 0 ? full : title.lastIndexOf("<");
  if (at < 0) return title;
  const tail = title.slice(at).replace(/…$/, "");
  if (tail.length < 2 || !(OPEN.startsWith(tail) || tail.startsWith(OPEN))) return title;
  const label = tail.startsWith(OPEN) ? tail.slice(OPEN.length).split('"')[0].trim() : "";
  return title.slice(0, at).trim() || label || title;
}
