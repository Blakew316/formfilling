/**
 * Values of a PDF's own choice fields (dropdowns and lists).
 *
 * Each option has an export value, which the file stores, and a label, which people see.
 * The editor keeps export values. pdf-lib selects by label, so export maps them back.
 * A list that allows several picks keeps them in one string, one value per line.
 */

export interface ChoiceOption {
  value: string;
  label: string;
}

const SEPARATOR = '\n';

export function splitChoice(stored: string): string[] {
  return stored ? stored.split(SEPARATOR) : [];
}

export function joinChoice(values: string[]): string {
  return values.filter(Boolean).join(SEPARATOR);
}

/**
 * Turns a value read from the file into the option's export value.
 * Some writers store the label instead, and that would otherwise show as no selection.
 */
export function toExportValue(options: ChoiceOption[] | undefined, raw: string): string {
  if (!options?.length || options.some((o) => o.value === raw)) return raw;
  return options.find((o) => o.label === raw)?.value ?? raw;
}

/**
 * Labels to select for a stored value, without repeats.
 * Values that are not options are kept only when `custom` is set (an editable dropdown).
 */
export function choiceLabels(options: ChoiceOption[], stored: string, custom: boolean): string[] {
  const out: string[] = [];
  for (const value of splitChoice(stored)) {
    const option = options.find((o) => o.value === value) ?? options.find((o) => o.label === value);
    const label = option ? option.label : custom ? value : null;
    if (label !== null && !out.includes(label)) out.push(label);
  }
  return out;
}
