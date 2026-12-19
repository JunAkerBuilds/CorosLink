import { describe, expect, it } from "vitest";
import { conversationsFrom, groupOf, holdReplySlot, lightForHistory, messageItemId, questionSlot, stampOf, type CoachMessage } from "./coach";
import { dateToRef } from "./sync/native";

const NOW = new Date(2026, 10, 20, 14, 10);
const ref = (d: number, h: number) => dateToRef(new Date(2026, 10, d, h, 5));

describe("Where a question is saved", () => {
  // The Coach page left and opened again while an answer streams forgets it's busy; a second question then took the
  // slot the first reply was about to be saved in, and one of the two messages was lost.
  it("goes after a reply still on its way, and back to the thread's end once it's saved", () => {
    const release = holdReplySlot("A", 1);
    expect(questionSlot("A", [{ n: 0 }])).toBe(2);
    expect(questionSlot("B", [{ n: 0 }])).toBe(1);
    const second = holdReplySlot("A", 3);
    release();
    expect(questionSlot("A", [{ n: 0 }, { n: 1 }, { n: 2 }])).toBe(4);
    second();
    expect(questionSlot("A", [{ n: 0 }, { n: 1 }, { n: 2 }, { n: 3 }])).toBe(4);
    expect(questionSlot("A", [])).toBe(0);
  });
});

describe("Coach conversations from the account", () => {
  it("orders messages by their number and conversations by their last change", () => {
    const list = conversationsFrom(
      [
        { id: "A", body: { title: "Tempo", startedAt: ref(12, 9), updatedAt: ref(12, 9) } },
        { id: "B", body: { title: "Today", startedAt: ref(20, 9), updatedAt: ref(20, 9), suggestions: ["Next?"], sources: [{ title: "Health", detail: "Today", href: "/health" }] } },
        { id: "C", body: { title: "Empty", startedAt: ref(20, 10), updatedAt: ref(20, 10) } },
      ],
      [
        { id: messageItemId("B", 1), body: { conversationId: "B", n: 1, at: 0, message: { id: "b2", from: "coach", blocks: [{ kind: "text", text: "Fine." }] } } },
        { id: messageItemId("B", 0), body: { conversationId: "B", n: 0, at: 0, message: { id: "b1", from: "you", text: "How is today?" } } },
        { id: messageItemId("A", 0), body: { conversationId: "A", n: 0, at: 0, message: { id: "a1", from: "you", text: "Tempo?" } } },
        { id: "junk", body: { conversationId: "A", n: 1, at: 0, message: { nope: true } } },
      ],
      NOW,
    );
    expect(list.map((c) => [c.id, c.group, c.stamp])).toEqual([["B", "Today", "09:05"], ["A", "Earlier", "12 Nov"]]);
    expect(list[0].messages.map((m) => m.id)).toEqual(["b1", "b2"]);
    expect(list[0].suggestions).toEqual(["Next?"]);
    expect(list[1].messages).toHaveLength(1);
  });
  it("leaves out what isn't a card and a thought that isn't one, so neither takes the Coach page down", () => {
    const list = conversationsFrom(
      [{ id: "D", body: { title: "Odd", startedAt: ref(20, 9), updatedAt: ref(20, 9) } }],
      [
        { id: messageItemId("D", 0), body: { conversationId: "D", n: 0, at: 0, message: { id: "d1", from: "coach", blocks: [null, 3, { text: "no kind" }, { kind: "text", text: "Kept." }], thought: { seconds: 5 } } } },
        { id: messageItemId("D", 1), body: { conversationId: "D", n: 1, at: 0, message: { id: "d2", from: "coach", blocks: [{ kind: "text", text: "Fine." }], thought: { seconds: 3, steps: [{ text: "Read your runs" }] } } } },
      ],
      NOW,
    );
    expect(list[0].messages).toEqual([
      { id: "d1", from: "coach", blocks: [{ kind: "text", text: "Kept." }] },
      { id: "d2", from: "coach", blocks: [{ kind: "text", text: "Fine." }], thought: { seconds: 3, steps: [{ text: "Read your runs" }] } },
    ]);
  });
  it("shows a conversation from Coach on a phone as the phone sends it", () => {
    // What C-LINK's phones send for their own Coach chats (CorosKit SyncCoach, contract §5.14).
    const id = "phone-6F1C2B9A-0000-4000-8000-000000000001";
    const list = conversationsFrom(
      [{ id, body: { title: "Plan my week", startedAt: ref(20, 9), updatedAt: ref(20, 9) } }],
      [
        { id: messageItemId(id, 0), body: { conversationId: id, n: 0, at: ref(20, 9), message: { id: `${id}.0000`, from: "you", text: "Plan my week", files: ["plan.pdf"] } } },
        { id: messageItemId(id, 1), body: { conversationId: id, n: 1, at: ref(20, 9), message: { id: `${id}.0001`, from: "coach", blocks: [
          { kind: "note", id: `${id}.0001.0`, note: "read", text: "Read your calendar" },
          { kind: "text", text: "Here it is.\n\n**Tempo Tuesday**\n\n6 × 1 km" },
          { kind: "question", id: "p1", title: "Long run day?", options: [{ id: "sat", title: "Saturday", detail: "" }], answered: { text: "Saturday", at: 0 } },
        ] } } },
      ],
      NOW,
    );
    expect(list.map((c) => c.id)).toEqual([id]);
    expect(list[0].messages.map((m) => m.from)).toEqual(["you", "coach"]);
    const answer = list[0].messages[1];
    expect(answer.from === "coach" && answer.blocks.map((b) => b.kind)).toEqual(["note", "text", "question"]);
  });
  it("turns plan drafts into notes without tripping over malformed blocks", () => {
    const malformed = { id: "m", from: "coach", blocks: [null, { kind: "planDraft", id: "p", draft: null }] } as unknown as CoachMessage;
    expect(lightForHistory(malformed)).toMatchObject({ id: "m", blocks: [{ kind: "note", text: "Built a new plan." }] });
    const good = { id: "g", from: "coach", blocks: [{ kind: "planDraft", id: "p", draft: { name: "5K", weeks: 4, workouts: [{ day: "2026-11-20" }], start: "2026-11-20" } }] } as unknown as CoachMessage;
    expect(lightForHistory(good)).toMatchObject({ blocks: [{ kind: "note", text: "Built a new plan “5K”: 4 weeks, 1 workouts from 2026-11-20; not saved yet" }] });
  });
  it("groups by how many days ago and writes item ids that sort", () => {
    expect(groupOf(new Date(2026, 10, 17, 23).getTime(), NOW)).toBe("This week");
    expect(stampOf(new Date(2026, 10, 20, 7, 3).getTime(), NOW)).toBe("07:03");
    expect(messageItemId("ABC", 7)).toBe("ABC.0007");
  });
});
