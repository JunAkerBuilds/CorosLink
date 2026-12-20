import type { LanguageCatalogs } from "../locale";
import { coreVietnamese } from "./core";
import { trainingVietnamese } from "./training";
import { watchfacesVietnamese } from "./watchfaces";
import { toolsVietnamese } from "./tools";

/** Loaded on demand by `loadLanguage`; nothing else should import this module. */
const catalogs: LanguageCatalogs = { core: coreVietnamese, training: trainingVietnamese, watchfaces: watchfacesVietnamese, tools: toolsVietnamese };
export default catalogs;
