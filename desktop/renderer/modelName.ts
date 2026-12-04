// How a model's name reads in the AI pickers: the names providers and programs send, made short and human.
import { t } from "@/lib/i18n";

/** "opus" → "Opus". */
const cap = (w: string) => `${w.charAt(0).toUpperCase()}${w.slice(1)}`;
/**
 * "" → "Default", "gpt-6.1-sol" → "GPT-6.1 Sol", "gpt-5.4-mini" → "GPT-5.4 Mini", "opus" → "Opus",
 * "claude-opus-4-7[1m]" → "Opus 4.7", "claude-sonnet-4-5-20250929" → "Sonnet 4.5", "gemini-2.5-pro" → "Gemini 2.5 Pro";
 * anything else as it is.
 */
export const modelName = (model: string) => {
  if (!model) return t("Default");
  const gpt = /^gpt-([\d.]+)(?:-(.+))?$/i.exec(model);
  if (gpt) return `GPT-${gpt[1]}${gpt[2] ? ` ${gpt[2].split("-").map(cap).join(" ")}` : ""}`;
  const claude = /^claude-([a-z]+)((?:-\d{1,2})+)(?:-\d{8})?(?:\[[^\]]*\])?$/i.exec(model);
  if (claude) return `${cap(claude[1])} ${claude[2].slice(1).split("-").join(".")}`;
  const gemini = /^gemini-([\d.]+)((?:-[a-z]+)*)$/i.exec(model);
  if (gemini) return `Gemini ${gemini[1]}${gemini[2] ? ` ${gemini[2].slice(1).split("-").map(cap).join(" ")}` : ""}`;
  return /^[a-z]+$/.test(model) ? cap(model) : model;
};
