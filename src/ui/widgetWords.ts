/**
 * Words for a fillable PDF's own fields in Step by step (src/ui/widgetSteps.ts): a field's name or tooltip made
 * into a title, and an option's export value read as words. The words printed round a field on the page are
 * src/ui/printedNames.ts. Pure, so all of it is tested on made-up names and tooltips.
 *
 * A tooltip is often an instruction ("Enter your name as shown on your income tax return"); its title is the
 * thing it names ("Name as shown on your income tax return"). A field's name says something only when it holds
 * words ("legalName", "Body Type"); "f1_01[0]", "Text18" and "Check Box3" say nothing.
 */
import { calmCaps } from '../engine/classify';
import { upperFirst } from '../engine/rowText';

/** Words that name nothing on their own in a field's name. */
const GENERIC = new Set([
  'text', 'txt', 'field', 'fld', 'fill', 'fillin', 'check', 'checkbox', 'chk', 'cb', 'box', 'button', 'btn', 'radio', 'group',
  'choice', 'dropdown', 'drop', 'down', 'list', 'listbox', 'combo', 'combobox', 'page', 'form', 'topmostsubform', 'subform',
  'row', 'line', 'cell', 'item', 'input', 'entry', 'value', 'option', 'opt', 'undefined', 'untitled', 'new', 'copy',
]);

/** Words that cannot end a name ("numberOf33" is cut short) or make one alone ("1Are26"). */
const FUNCTION = new Set(['of', 'for', 'to', 'the', 'a', 'an', 'and', 'or', 'in', 'on', 'at', 'by', 'if', 'is', 'are', 'do', 'does', 'with', 'from', 'per']);

/**
 * A field's name as words ("legalName" is "Legal name", "OldPrior_Bank Name" is "Old prior bank name"), or null when it
 * holds none ("topmostSubform[0].Page1[0].f1_01[0]", "Text18", "Check Box3"). `weak` when it reads cut short ("Number of")
 * or is a single short word: printed words name the field better when there are any.
 */
export function nameWords(name: string): { text: string; weak: boolean } | null {
  // An e-signing service's tag ("Signature1_es_:signer:signature") says who signs, not what the field is.
  const last = (name.split('.').pop() ?? name).replace(/_es_:.*$/i, '');
  const spaced = last
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .replace(/([A-Za-z])(\d)/g, '$1 $2')
    .replace(/(\d)([A-Za-z])/g, '$1 $2')
    .replace(/[_\-.#:/\\]+/g, ' ');
  const tokens = spaced.split(/\s+/).filter((w) => w && !/^\d+$/.test(w));
  const loud = !/\p{Ll}/u.test(tokens.join(''));
  // A letter alone is an item letter or a piece of "f1", but "a" between words of a name written as a phrase is a word:
  // "REGISTER A VEHICLE" is "Register a vehicle".
  const phrase = /\S\s+\S/.test(last.replace(/\[[^\]]*\]/g, ' ').trim());
  const words = tokens.filter((w, i) => !/^\p{L}$/u.test(w) || (phrase && i > 0 && i < tokens.length - 1 && (w === 'a' || (loud && w === 'A'))));
  if (!words.some((w) => !GENERIC.has(w.toLowerCase()) && !FUNCTION.has(w.toLowerCase()) && /\p{L}{2}/u.test(w))) return null;
  // A name all in capitals ("PRIMARY REGISTRANT SEX") reads in sentence case; otherwise each word in small letters but a
  // short form ("usgContact" is "USG contact") or a word its writer put in capitals ("SSN").
  const text = loud
    ? calmCaps(words.join(' '))
    : upperFirst(words.map((w) => (SHORT_FORMS.has(w.toLowerCase()) && !/^(?:us|apt)$/i.test(w) ? w.toUpperCase() : /^\p{Lu}{2,4}$/u.test(w) ? w : w.toLowerCase())).join(' '));
  const letters = text.replace(/[^\p{L}]/gu, '').length;
  return { text: upperFirst(text), weak: FUNCTION.has(words[words.length - 1].toLowerCase()) || letters < 3 };
}

/**
 * Sentences of a run of words: split after ". ", "? " or "! ", not after a short form ("apt.", "no.", "e.g.") or inside
 * brackets, and after a bracket that closes on a sentence's end when a capital follows.
 */
export function sentences(text: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '(') depth++;
    else if (c === ')') {
      depth = Math.max(0, depth - 1);
      // "(This form is not valid unless you sign it.) Employer’s name": a bracket closing on a sentence's end ends one.
      if (depth === 0 && /[.?!]$/.test(text.slice(0, i)) && /^\s+\p{Lu}/u.test(text.slice(i + 1))) {
        out.push(text.slice(start, i + 1).trim());
        start = i + 1;
      }
    } else if ((c === '.' || c === '?' || c === '!') && depth === 0 && (i + 1 === text.length || /\s/.test(text[i + 1]))) {
      const word = /(\S+)$/.exec(text.slice(start, i))?.[1] ?? '';
      // "apt.", "no.", "Inc.", "U.S." and an item number ("1a.", "9.") do not end a sentence.
      if (c === '.' && (/^(?:apt|no|nos|inc|st|ste|jr|sr|dr|mr|mrs|ms|etc|vs|e\.g|i\.e|u\.s|co|corp|ltd)$/i.test(word) || /^(?:\p{L}\.)+\p{L}?$/u.test(word) || /^\(?\d{1,3}[a-z]?\)?$/i.test(word) || /^[A-Z]$/.test(word))) continue;
      out.push(text.slice(start, i + 1).trim());
      start = i + 1;
    }
  }
  const rest = text.slice(start).trim();
  if (rest) out.push(rest);
  return out.filter(Boolean);
}

/** "Page 1.", an item number ("1a.", "9", "(b)", "A.", "Line 5:"), "Part II", "Step 1:" before the words. */
export const LEAD = /^(?:page\s+\d+[.:]?\s*)?(?:(?:part|section|step)\s+[ivx\d]+[a-z]?[.:)]?\s+)?(?:(?:line|item|box|question|no\.?)\s*(?=\(?\d))?(?:\(?\d{1,3}[a-z]?\)?[.:)]?\s+|\(?[a-z]\)\s+|[A-Z][.)]\s+)?/i;

/** Sentences that say how to fill a form, not what a field is. */
export const SKIP = /^(?:note|caution|important|warning|attention|instructions?)\b|^see\b|^sign here\b|^do not\b|^(?:required|optional|if applicable)$/i;

/**
 * The words that name what an instruction asks for: "Enter your name as shown on…" names "name as shown on…";
 * "If a joint return, enter spouse's name" names "spouse's name"; "Check the appropriate box for federal tax
 * classification of the entity whose name is…" names "federal tax classification of the entity"; "check this box if
 * you have any foreign partners" names "any foreign partners".
 */
export function namedThing(text: string): string {
  let t = text.trim();
  const asked = /^(?:please\s+)?(?:enter|print|type|provide|list|write|fill\s+in|insert|input|give|state|indicate|specify|show)\s+(?:(?:your|the|a|an|any|each|all|his|her|their)\s+)?/i;
  const ticked = /^(?:(?:check|mark|tick|select|choose)\s+)?(?:(?:the|this|here|one|all|any)\s+)?(?:appropriate\s+|applicable\s+)?(?:box(?:es)?\s+)?(?:that\s+apply\s+)?(?:for|if|to\s+indicate|below\s+for)\s+(?:(?:you|it)\s+(?:have|has|are|is|were|was|do)\s+)?/i;
  // "If a joint return, enter spouse's name": the condition goes when an instruction follows it; "If yes, explain" stays.
  const rest = t.replace(/^if\b[^,]{1,80},\s*/i, '');
  if (rest !== t && asked.test(rest)) t = rest;
  const was = t;
  t = t.replace(asked, '');
  if (t === was && /^(?:check|mark|tick|select|choose|this\s+box|the\s+box)\b/i.test(t)) t = t.replace(ticked, '');
  if (t !== was) t = t.replace(/\s+whose\s.*$/i, '').replace(/\s+\([^()]*\)\s*$/, '').replace(/\s+(?:here|below|above)$/i, '');
  return t.trim() || was;
}

/**
 * Words made a title: brackets that say how ("(see instructions)", "(if any)") go, as do leader dots, a closing colon,
 * asterisk or dollar sign ("Account number $"), a rule typed as underscores, a bullet from a symbol font, and an "or"
 * printed between two fields before the second one's name; words in capitals read in sentence case.
 */
export function asTitle(text: string): string {
  const t = text
    .replace(/(?:\s*\.){3,}.*$/, '')
    .replace(/\s+\([^()]*\)/g, '')
    .replace(/[•●○◦▪☐□\p{Co}]/gu, ' ')
    .replace(/_{2,}/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/[\s:;,.*\-–$]+$/, '')
    .replace(/^[\s:;,.*\-–]+/, '')
    .replace(/^(?:or|and)\s+(?=\p{L}{2})/iu, '')
    .trim();
  return t && /\p{L}{2}/u.test(t) ? upperFirst(calmWords(t)) : '';
}

/** Short forms kept in capitals when the words round them are calmed. */
const SHORT_FORMS = new Set(['nys', 'ssn', 'zip', 'id', 'dob', 'ein', 'fein', 'tin', 'itin', 'vin', 'llc', 'usa', 'us', 'usg', 'ach', 'irs', 'po', 'dl', 'mi', 'apt', 'dba']);

/**
 * Capitals calmed: words printed all in capitals read in sentence case ("PRIMARY REGISTRANT FORMER NAME"), also among
 * words in small letters ("NYS driver license ID number of PRIMARY REGISTRANT"), short forms (ID, NYS) kept.
 */
function calmWords(text: string): string {
  if (!/\p{Ll}/u.test(text)) return calmCaps(text);
  const loud = text.match(/\b\p{Lu}{3,}\b/gu)?.filter((w) => !SHORT_FORMS.has(w.toLowerCase())) ?? [];
  if (loud.length < 2) return text;
  return text.replace(/\p{L}+(?:['’]\p{L}+)*/gu, (w) => (w.length >= 3 && w === w.toUpperCase() && !SHORT_FORMS.has(w.toLowerCase()) ? w.toLowerCase() : w));
}

/** Tooltips a form's maker left as a placeholder ("undefined", "Text1", "Check Box3"), which name nothing. */
const BARE_TIP = /^(?:undefined|untitled|null|none|text(?:\s*field)?|field|fill\s*in|check\s*box|checkbox|button|radio(?:\s*button)?|choice|list\s*box|combo\s*box|drop\s*down)[\s-]*\d*$/i;

/**
 * A tooltip as a title: its first sentence that names something (a note, a caution, "See instructions" and a heading
 * such as "Sign Here" passed over), the thing an instruction asks for taken from it. Empty when nothing is left.
 */
export function tooltipWords(tooltip: string): string {
  // A copy's index a form tool appended ("Date received [2]") numbers the title the way the guide numbers rows.
  const index = /\s*\[(\d+)\]\s*$/.exec(tooltip);
  const words = index ? tooltip.slice(0, index.index) : tooltip;
  for (const raw of sentences(words.replace(/_/g, ' ').replace(/\s+/g, ' ').trim())) {
    const s = raw.replace(LEAD, '').replace(/[.?!]+$/, '').trim();
    if (!s || SKIP.test(s) || BARE_TIP.test(s) || !/\p{L}{2}/u.test(s)) continue;
    const title = asTitle(namedThing(s));
    if (title) return index ? `${title} · ${index[1]}` : title;
  }
  return '';
}

/** A tooltip that names one part of an answer ("2 digit month", "Area code", "Last 4"), not the answer ("Year or period requested"). */
export function namesPart(title: string): boolean {
  return /^(?:\d+[\s-]*digits?(?:\s+(?:month|day|year|number))?|(?:month|day|year|mm|dd|yy|yyyy|area\s+code|prefix|suffix|extension|ext)|(?:first|middle|last)\s+\d+(?:\s+digits?)?)\.?$/i.test(title.trim());
}

/** Export values that say nothing about the option ("1", "Choice2", "On"). */
const BARE_VALUE = /^(?:\d+|on|off|yes|true|choice\s*\d*|option\s*\d*|item\s*\d*|value\s*\d*|button\s*\d*|radio\s*\d*|check\s*(?:box)?\s*\d*|box\s*\d*)$/i;

/**
 * An option's export value read as words: some writers encode spaces and punctuation in it
 * ("8:percentage:28a:percentage:29:plus:Contract" is "8(a) Contract"). Empty when it says nothing ("1", "On", "Choice2");
 * `yesNo` keeps "Yes" and "No", which do say something as one of a pair.
 */
export function valueWords(value: string, yesNo = false): string {
  let t = value.replace(/:plus:/gi, ' ').replace(/:percentage:/gi, '%').replace(/#([0-9a-f]{2})/gi, '%$1');
  if (/%[0-9a-f]{2}/i.test(t)) {
    try {
      t = decodeURIComponent(t);
    } catch {
      // Not an encoding after all: kept as written.
    }
  }
  t = t.replace(/_+/g, ' ').replace(/\s+/g, ' ').trim();
  // "Yes 5" and "No 5": a writer numbering the pairs of a page.
  if (yesNo && /^(?:yes|no)(?:[\s-]*\d+)?$/i.test(t)) return upperFirst(t.replace(/[\s-]*\d+$/, '').toLowerCase());
  if (!t || BARE_VALUE.test(t) || !/\p{L}/u.test(t)) return '';
  return upperFirst(t);
}
