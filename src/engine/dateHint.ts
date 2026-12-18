/** Finds a date pattern printed next to a blank, upper-cased: "MM/DD/YYYY", "DD-MM-YY", "YYYY-MM-DD". */
export function dateHintIn(text: string): string | undefined {
  const m = /\b(mm|dd|m|d)([/.-])(mm|dd|m|d)\2(yyyy|yy)\b|\b(yyyy)([/.-])(mm)\6(dd)\b/i.exec(text);
  return m ? m[0].toUpperCase() : undefined;
}
