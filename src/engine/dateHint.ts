/** Finds a date pattern printed next to a blank, upper-cased: "MM/DD/YYYY", "DD-MM-YY", "YYYY-MM-DD". */
export function dateHintIn(text: string): string | undefined {
  const m = /\b(mm|dd|m|d)([/.-])(mm|dd|m|d)\2(yyyy|yy)\b|\b(yyyy)([/.-])(mm)\6(dd)\b/i.exec(text);
  return m ? m[0].toUpperCase() : undefined;
}

const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** 1st, 2nd, 3rd, 4th … 11th, 12th, 13th … 21st. */
function ordinal(n: number): string {
  const teen = n % 100 >= 11 && n % 100 <= 13;
  return `${n}${teen ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th')}`;
}

/**
 * Writes a date in a pattern: YYYY, YY, MM, DD, M and D as numbers, MMMM as the month's name and
 * Do as the day with its ordinal ending, as "the 19th day of December" reads.
 */
export function formatDateLike(date: Date, pattern: string): string {
  const y = String(date.getFullYear());
  const mo = date.getMonth() + 1;
  const d = date.getDate();
  return pattern.replace(/YYYY|YY|MMMM|MM|Do|DD|M|D/g, (token) =>
    ({
      YYYY: y,
      YY: y.slice(2),
      MMMM: MONTH_NAMES[mo - 1],
      MM: String(mo).padStart(2, '0'),
      Do: ordinal(d),
      DD: String(d).padStart(2, '0'),
      M: String(mo),
      D: String(d),
    })[token]!,
  );
}
