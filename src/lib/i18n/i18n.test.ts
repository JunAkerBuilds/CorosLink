import { afterEach, describe, expect, it } from "vitest";
import { isValidElement, type ReactElement } from "react";
import { isLang, LANGUAGES, languageFor, locale, setLanguageWords, t, tx } from "./index";
import { tr } from "./react";
import ptPT from "./catalogs/pt-PT";

afterEach(() => setLanguageWords("en", {}));

describe("languageFor", () => {
  it("keeps a picked language", () => expect(languageFor("es", ["zh-CN"])).toBe("es"));
  it("follows the system's first language the app has", () => {
    expect(languageFor("system", ["it-IT", "es-MX", "en-US"])).toBe("es");
    expect(languageFor("system", ["zh-CN"])).toBe("zh-Hans");
    expect(languageFor("system", ["zh-TW"])).toBe("zh-Hans");
    expect(languageFor("system", ["en-GB", "es"])).toBe("en");
  });
  it("maps German, French and Portuguese tags", () => {
    expect(languageFor("system", ["de-AT"])).toBe("de");
    expect(languageFor("system", ["de"])).toBe("de");
    expect(languageFor("system", ["fr"])).toBe("fr");
    expect(languageFor("system", ["fr-FR"])).toBe("fr");
    expect(languageFor("system", ["fr-CA"])).toBe("fr");
    expect(languageFor("system", ["fr-CH"])).toBe("fr");
    expect(languageFor("system", ["it-IT", "fr-BE", "en-US"])).toBe("fr");
    expect(languageFor("system", ["pt-PT"])).toBe("pt-PT");
    expect(languageFor("system", ["pt-pt"])).toBe("pt-PT");
    expect(languageFor("system", ["pt-PT-u-nu-latn"])).toBe("pt-PT");
    expect(languageFor("system", ["pt"])).toBe("pt-BR");
    expect(languageFor("system", ["pt-AO"])).toBe("pt-BR");
    expect(languageFor("system", ["it-IT", "pt-PT", "pt-BR"])).toBe("pt-PT");
    expect(languageFor("system", ["it-IT", "pt-BR", "de-DE"])).toBe("pt-BR");
    expect(languageFor("de", ["pt-BR"])).toBe("de");
    expect(languageFor("fr", ["de-DE"])).toBe("fr");
    expect(languageFor("pt-PT", ["pt-BR"])).toBe("pt-PT");
  });
  it("maps Vietnamese tags", () => {
    expect(languageFor("system", ["vi"])).toBe("vi");
    expect(languageFor("system", ["vi-VN"])).toBe("vi");
    expect(languageFor("system", ["it-IT", "vi-VN", "en-US"])).toBe("vi");
  });
  it("falls back to English", () => expect(languageFor("system", ["ja", "it"])).toBe("en"));
});

describe("t", () => {
  it("is the English, filled, with no catalog", () => expect(t("Synced {time}", { time: "07:12" })).toBe("Synced 07:12"));
  it("uses the catalog and falls back per line", () => {
    setLanguageWords("es", { "Synced {time}": "Sincronizado {time}" });
    expect(t("Synced {time}", { time: "07:12" })).toBe("Sincronizado 07:12");
    expect(t("Not translated")).toBe("Not translated");
  });
  it("leaves a placeholder with no value", () => expect(t("{a} and {b}", { a: 1 })).toBe("1 and {b}"));
  it("English ignores a catalog", () => {
    setLanguageWords("en", { Hello: "Hola" });
    expect(t("Hello")).toBe("Hello");
  });
});

describe("tx", () => {
  it("prefers the context's line, then the plain one", () => {
    setLanguageWords("es", { "sport|Run": "Carrera", Run: "Ejecutar" });
    expect(tx("sport", "Run")).toBe("Carrera");
    expect(tx("button", "Run")).toBe("Ejecutar");
  });
});

describe("tr", () => {
  it("puts elements where the placeholders are, in the translation's order", () => {
    setLanguageWords("zh-Hans", { "Plug in {watch} now": "现在插入{watch}" });
    const out = tr("Plug in {watch} now", { watch: "手表" }) as ReactElement<{ children: unknown[] }>;
    expect(isValidElement(out)).toBe(true);
    expect(out.props.children).toEqual(["现在插入", "手表", ""]);
  });
});

describe("locale", () => {
  it("keeps the English tag in English", () => expect(locale("en-US")).toBe("en-US"));
  it("is the language's tag otherwise", () => {
    setLanguageWords("es", {});
    expect(locale("en-US")).toBe("es-ES");
    setLanguageWords("zh-Hans", {});
    expect(locale()).toBe("zh-CN");
    setLanguageWords("de", {});
    expect(locale()).toBe("de-DE");
    setLanguageWords("fr", {});
    expect(locale()).toBe("fr-FR");
    expect(locale("en-US")).toBe("fr-FR");
    setLanguageWords("pt-BR", {});
    expect(locale("en-US")).toBe("pt-BR");
    setLanguageWords("pt-PT", {});
    expect(locale("en-US")).toBe("pt-PT");
    setLanguageWords("vi", {});
    expect(locale("en-US")).toBe("vi-VN");
  });
});

describe("pt-PT catalog", () => {
  it("reads a count of one connection and the watch key's saved date with agreement", () => {
    setLanguageWords("pt-PT", ptPT);
    expect(t("{n} connected", { n: 1 })).toBe("Ligadas: 1");
    expect(tx("watchKey", "Saved")).toBe("Guardada");
    expect(t("Saved")).toBe("Guardado");
  });
});

describe("isLang", () => {
  it("knows every language on offer", () => {
    for (const l of LANGUAGES) expect(isLang(l.id)).toBe(true);
    expect(LANGUAGES.map((l) => l.id)).toEqual(["en", "es", "de", "fr", "pt-BR", "pt-PT", "vi", "zh-Hans"]);
    expect(new Set(LANGUAGES.map((l) => l.label)).size).toBe(LANGUAGES.length);
  });
  it("refuses the rest", () => {
    for (const v of ["pt", "vi-VN", "de-DE", "fr-FR", "it", "", null, undefined, 1]) expect(isLang(v)).toBe(false);
  });
});
