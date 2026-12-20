import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { coreSpanish } from '../src/i18n/es/core.ts';
import { trainingSpanish } from '../src/i18n/es/training.ts';
import { toolsSpanish } from '../src/i18n/es/tools.ts';
import { watchfacesSpanish } from '../src/i18n/es/watchfaces.ts';
import { coreVietnamese } from '../src/i18n/vi/core.ts';
import { trainingVietnamese } from '../src/i18n/vi/training.ts';
import { toolsVietnamese } from '../src/i18n/vi/tools.ts';
import { watchfacesVietnamese } from '../src/i18n/vi/watchfaces.ts';
import { vietnameseMessages } from '../src/i18n/allCatalogs.ts';
import { LANGUAGES, initializeLanguage, getLanguage, getLocale, setLanguage, translate, t, subscribeLanguage, formatDate, formatNumber, LANGUAGE_STORAGE_KEY } from '../src/i18n/locale.ts';
import { nativeVietnamese } from '../electron/localizationVietnamese.ts';
import { preferredLanguage, resolveLanguage } from '../electron/appLanguage.ts';
import { t as trainingT } from '../src/i18n/trainingLocale.ts';
import { t as toolsT } from '../src/i18n/toolsLocale.ts';
import { localizedText, renderLocalizedText } from '../src/i18n/messages.ts';

const storage = new Map();
const nativeCalls = [];
globalThis.window = { localStorage: { getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value) }, corosLink: { setLanguage: async value => nativeCalls.push(value) } };
globalThis.document = { documentElement: { lang: '' } };
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { languages: ['vi-VN', 'en-US'], language: 'vi-VN' } });

// One Vietnamese catalog serves every vi locale.
for (const locale of ['vi', 'VI', 'vi-VN', 'vi_VN', 'vi-vn']) assert.equal(resolveLanguage(locale), 'vi', locale);
for (const locale of ['vic', 'vie', 'vls-BE', 'en-VN', 'fr-VN']) assert.notEqual(resolveLanguage(locale), 'vi', locale);
assert.equal(preferredLanguage(['it-IT', 'vi-VN', 'zh-CN']), 'vi');
assert.equal(preferredLanguage(['zh-CN', 'vi-VN']), 'zh-CN');
assert.deepEqual(LANGUAGES.filter(entry => entry.value.startsWith('vi')).map(entry => [entry.value, entry.label]), [['vi', 'Tiếng Việt']]);

initializeLanguage();
assert.equal(getLanguage(), 'vi', 'a Vietnamese system gets Vietnamese');
assert.equal(getLocale(), 'vi-VN');
assert.equal(storage.get(LANGUAGE_STORAGE_KEY), 'vi');
assert.equal(document.documentElement.lang, 'vi');
assert.ok(nativeCalls.includes('vi'));
assert.equal(t('Settings'), 'Cài đặt');
assert.equal(formatNumber(12345.5), '12.345,5');
assert.match(formatDate(new Date(2026, 9, 15), { month: 'long' }), /^[Tt]háng 10$/);
assert.notEqual(trainingT('Open'), toolsT('Open'));
for (const value of ['constructor', '__proto__', 'toString', 'Back $& bài tập.fit']) assert.equal(t(value), value);
assert.equal(translate('{{name}}/{{name}}/{{missing}}', 'vi', { name: '$& {{literal}}' }), '$& {{literal}}/$& {{literal}}/{{missing}}');
assert.equal(translate('No translation', 'vi'), 'No translation');

// Live switching re-renders feedback without rebuilding it.
const feedback = localizedText(() => t('Settings saved.'));
let notifications = 0;
const unsubscribe = subscribeLanguage(() => notifications++);
setLanguage('vi');
assert.equal(notifications, 0);
assert.equal(renderLocalizedText(feedback), vietnameseMessages['Settings saved.']);
setLanguage('en');
assert.equal(renderLocalizedText(feedback), 'Settings saved.');
setLanguage('vi');
assert.equal(renderLocalizedText(feedback), vietnameseMessages['Settings saved.']);
unsubscribe();
assert.equal(notifications, 2);

// A saved choice wins over the system.
storage.set(LANGUAGE_STORAGE_KEY, 'en');
initializeLanguage();
assert.equal(getLanguage(), 'en', 'saved English wins over a Vietnamese system');
storage.set(LANGUAGE_STORAGE_KEY, 'vi');
navigator.languages = ['fr-FR'];
initializeLanguage();
assert.equal(getLanguage(), 'vi', 'saved Vietnamese wins over a French system');
storage.set(LANGUAGE_STORAGE_KEY, 'vi-VN');
initializeLanguage();
assert.equal(getLanguage(), 'vi', 'a saved vi-VN preference resolves to vi');

// Vietnamese covers every key Spanish does (Spanish is a superset of French).
for (const [domain, spanish, catalog] of [['core', coreSpanish, coreVietnamese], ['training', trainingSpanish, trainingVietnamese], ['tools', toolsSpanish, toolsVietnamese], ['watchfaces', watchfacesSpanish, watchfacesVietnamese]]) {
  for (const key of Object.keys(spanish)) assert.ok(Object.hasOwn(catalog, key), `Missing ${domain} message: ${key}`);
  for (const [key, text] of Object.entries(catalog)) {
    assert.ok(text.trim() || !key.trim(), `Empty ${domain} message: ${key}`);
    assert.equal(text, text.normalize('NFC'), `Decomposed Unicode in Vietnamese text: ${key}`);
    assert.ok(!/ZXQ|QXZ|⟪\d+⟫/.test(text), `Translation artifact: ${key}`);
    // Vietnamese uses “…”, never German „ or Spanish «».
    assert.ok(!/[„«»]/.test(text), `Foreign quotation marks in Vietnamese text: ${key}`);
    // A copied Spanish sentence, not a shared name or a placeholder-only template like "{{p0}} {{p1}} GPS".
    assert.ok(text !== spanish[key] || text === key.replace(/^[a-z][A-Za-z]*:(?=\S)/, '') || text.replace(/\{\{\w+\}\}/g, '').trim().split(/\s+/).length < 3, `Spanish text left in Vietnamese: ${key}`);
    const parameters = [...text.matchAll(/\{\{(\w+)\}\}/g)].map(match => match[1]);
    const sourceParameters = [...key.matchAll(/\{\{(\w+)\}\}/g)].map(match => match[1]);
    // Vietnamese has no plural inflection, so English plural suffix placeholders may be dropped.
    const pluralSuffixes = [...key.matchAll(/\b(?:track|download|workout|item|plan|file|PNG|label|sprite|state|group|time|song|set|digit|route|minute|hour|step|week|day|exercise|model|book|session|activit(?:y|ie)|record|run|lap|ride|layer|image|episode|podcast|playlist|key|font|face|color|value|account|entr(?:y|ie)|change|match|second|mile|kilometer|meter|stage|race|sport|shoe|bike|gear)\{\{(\w+)\}\}/gi)].map(match => match[1]);
    if (key === '{{value1}} {{value2}}{{value3}} refreshed.') pluralSuffixes.push('value3');
    for (const parameter of sourceParameters) assert.ok(parameters.includes(parameter) || pluralSuffixes.includes(parameter), `Lost content interpolation ${parameter}: ${key}`);
    for (const parameter of parameters) assert.ok(sourceParameters.includes(parameter), `Unknown interpolation ${parameter}: ${key}`);
    const values = Object.fromEntries(sourceParameters.map(parameter => [parameter, '$& Back bài tập']));
    assert.ok(!/\{\{\w+\}\}/.test(translate(key, 'vi', values, catalog)), `Unresolved interpolation: ${key}`);
  }
}

const nativeSource = fs.readFileSync(new URL('../electron/localization.ts', import.meta.url), 'utf8');
const nativeCatalog = ts.createSourceFile('localization.ts', nativeSource, ts.ScriptTarget.Latest, true);
function nativeCoverage(node) {
  if (ts.isVariableDeclaration(node) && node.name.getText(nativeCatalog) === 'french' && node.initializer && ts.isObjectLiteralExpression(node.initializer)) {
    for (const property of node.initializer.properties) {
      if (ts.isPropertyAssignment(property) && ts.isStringLiteral(property.name)) assert.ok(Object.hasOwn(nativeVietnamese, property.name.text), `Missing Vietnamese native message: ${property.name.text}`);
    }
  }
  ts.forEachChild(node, nativeCoverage);
}
nativeCoverage(nativeCatalog);
assert.equal((nativeSource.match(/\bvi: `/g) ?? []).length, 3, 'Vietnamese watch-removal, bulk-removal and file-type dialogs');
const packageConfig = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
assert.ok(packageConfig.build.mac.extraResources.some(resource => resource.from === 'build/vi.lproj' && resource.to === 'vi.lproj'));
const permissions = fs.readFileSync(new URL('../build/vi.lproj/InfoPlist.strings', import.meta.url), 'utf8');
for (const key of ['NSBluetoothAlwaysUsageDescription', 'NSBluetoothPeripheralUsageDescription', 'NSLocalNetworkUsageDescription', 'NSLocationUsageDescription']) assert.ok(permissions.includes(`"${key}" = "`), key);

// Traverse actual source calls so a new reachable screen cannot silently ship
// English in Vietnamese while catalog-parity tests continue to pass.
let translatedCalls = 0;
function assertCovered(key, filename, context) {
  const contextualKey = context ? `${context}:${key}` : key;
  assert.ok(!/[A-Za-z]{2}/.test(key) || Object.hasOwn(vietnameseMessages, contextualKey) || Object.hasOwn(vietnameseMessages, key), `Untranslated Vietnamese message ${filename}: ${contextualKey}`);
}
function audit(directory) {
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const filename = path.join(directory, entry.name);
    if (entry.isDirectory()) { if (entry.name !== 'i18n') audit(filename); continue; }
    if (!/\.tsx?$/.test(filename)) continue;
    const source = ts.createSourceFile(filename, fs.readFileSync(filename, 'utf8'), ts.ScriptTarget.Latest, true);
    function visit(node) {
      if (ts.isCallExpression(node) && node.expression.getText(source) === 't' && node.arguments[0] && ts.isStringLiteral(node.arguments[0])) {
        const context = node.arguments[2];
        assertCovered(node.arguments[0].text, filename, context && ts.isStringLiteral(context) ? context.text : undefined);
        translatedCalls++;
      }
      ts.forEachChild(node, visit);
    }
    visit(source);
  }
}
audit(new URL('../src', import.meta.url).pathname);
// These labels are read through t(variable), so literal-call coverage cannot see them.
for (const [filename, declarations] of [
  ['src/maps/routes/routeMakeupModel.ts', ['WAY_GROUPS', 'SURFACE_ROWS']],
  ['src/maps/routes/constants.ts', ['routeSurfaceOptions']],
  ['src/overview/OverviewBriefing.tsx', ['VERDICTS']],
  ['src/training/components/ActivityChannels.tsx', ['buildChannelSpecs']],
  ['src/onboarding/OnboardingTour.tsx', ['CHAPTERS']],
  ['src/training/sportColors.ts', ['SPORT_COLOR_LABELS']],
  ['src/calendar/weekSportBreakdown.ts', ['WEEK_SPORT_FAMILY_META']],
  ['src/training/components/PersonalRecordsPanel.tsx', ['PERIOD_LABELS', 'BOARD_LABELS']]
]) {
  const source = ts.createSourceFile(filename, fs.readFileSync(new URL(`../${filename}`, import.meta.url), 'utf8'), ts.ScriptTarget.Latest, true);
  const allProperties = declarations.includes('VERDICTS') || declarations.includes('SPORT_COLOR_LABELS') || declarations.includes('PERIOD_LABELS');
  function labels(node) {
    if (ts.isPropertyAssignment(node) && ts.isStringLiteral(node.initializer) &&
        (allProperties || ['label', 'hint', 'foot', 'bike', 'body', 'title', 'eyebrow', 'lede'].includes(node.name.getText(source)))) {
      assertCovered(node.initializer.text, filename, declarations.includes('CHAPTERS') ? 'onboarding' : undefined);
    }
    if (ts.isCallExpression(node) && ['plain', 'runPace'].includes(node.expression.getText(source)) && node.arguments[1] && ts.isStringLiteral(node.arguments[1])) {
      assertCovered(node.arguments[1].text, filename);
    }
    ts.forEachChild(node, labels);
  }
  function declarationsWithLabels(node) {
    if ((ts.isVariableDeclaration(node) || ts.isFunctionDeclaration(node)) && node.name && declarations.includes(node.name.getText(source))) labels(node);
    else ts.forEachChild(node, declarationsWithLabels);
  }
  declarationsWithLabels(source);
}
console.log(`Vietnamese localization passed: ${Object.keys(vietnameseMessages).length} catalog keys, ${translatedCalls} source calls, locale matching, saved preferences, live switching, interpolation, native menus and permission prompts.`);
