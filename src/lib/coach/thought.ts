// How Coach got to an answer: the working card's steps, kept with the answer as "Thought for 28 s" (Restructure canvas,
// section 11 and its desktop boards CKD11). Pure, for the page, the dock and the phones' hub alike.

/** One thing Coach did while answering: its words, the tool's name (for its icon) and what it found. `live` marks the
 *  line on what Coach is doing between tools ("Thinking it through"). */
export interface ThoughtStep { text: string; done: boolean; live?: true; tool?: string; found?: string }

/** How Coach got to an answer, kept with it: "Thought for 28 s", and the steps it opens to. */
export interface CoachThought { seconds: number; steps: { text: string; tool?: string; found?: string }[] }

/** The thought to keep with an answer from the working card's last steps, when there was anything to think about. */
export function thoughtOf(steps: readonly ThoughtStep[], seconds: number): CoachThought | undefined {
  const done = steps.filter((s) => !s.live).map((s) => ({ text: s.text, ...(s.tool ? { tool: s.tool } : {}), ...(s.found ? { found: s.found } : {}) }));
  return done.length || seconds >= 2 ? { seconds: Math.max(1, Math.round(seconds)), steps: done } : undefined;
}
