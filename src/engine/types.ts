/**
 * Shared data shapes for the detection and export engine.
 *
 * Every coordinate here is in "page units": PDF points measured from the page's
 * top-left corner as it is displayed (rotation already applied, y grows downward).
 * The engine never touches the DOM or pdf.js, so these types are also what the
 * tests build by hand. The pdf.js glue that produces them lives in src/pdf/.
 */

/** Affine transform in PDF order: x' = a*x + c*y + e, y' = b*x + d*y + f. */
export type Matrix = [number, number, number, number, number, number];

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface PageInfo {
  index: number;
  width: number;
  height: number;
  /** Maps PDF user space to page units; captured from the viewer so export and display always agree. */
  viewTransform: Matrix;
  /**
   * Clockwise turn the app adds to the file's own rotation so the page's text reads upright (src/pdf/orient.ts).
   * In the view only: every render of the page uses it, and the file keeps its rotation.
   */
  turn?: 90 | 180 | 270;
}

/** One run of text as the viewer reports it; `y` is the baseline. */
export interface RawTextItem {
  str: string;
  x: number;
  y: number;
  width: number;
  fontSize: number;
  fontName: string;
}

/** Lines and small boxes drawn on a page, in page units. Table borders are what make grid forms readable. */
export interface Rules {
  /** Horizontal lines: y is the line's centre. */
  h: { x1: number; x2: number; y: number }[];
  /** Vertical lines: x is the line's centre. */
  v: { y1: number; y2: number; x: number }[];
  /** Small squares, typically checkboxes. */
  boxes: Rect[];
  /** Other small rectangles (up to 30pt a side), typically comb boxes that take one character each. */
  cells?: Rect[];
  /** Text set on its side, such as a narrow column's heading; read only to name the cells it sits in. */
  sideways?: SidewaysText[];
  /**
   * Filled areas in drawing order (a later one paints over an earlier one), only on pages with a dark fill:
   * an area last painted dark (a black section band, a grey heading cell) is ink, not paper to write on.
   */
  fills?: Fill[];
}

/** A filled area of the page and whether it is dark enough that nothing is written on it. */
export interface Fill {
  rect: Rect;
  dark: boolean;
}

/** A run of text turned a quarter turn (see src/engine/sideways.ts). */
export interface SidewaysText {
  text: string;
  /** Where its letters sit on the page. */
  rect: Rect;
  fontSize: number;
  /** Reads up the page (its first line is the leftmost); otherwise down the page (its first line is the rightmost). */
  up: boolean;
}

/** Advance width of one character in a given font, in any unit that is consistent per font. */
export type CharWidthLookup = (fontName: string, ch: string) => number | undefined;

export type FieldKind =
  | 'fullName'
  | 'firstName'
  | 'lastName'
  | 'middleInitial'
  | 'company'
  | 'title'
  | 'email'
  | 'phone'
  | 'address'
  | 'street'
  | 'city'
  | 'state'
  | 'zip'
  | 'cityStateZip'
  | 'date'
  | 'signature'
  | 'initials'
  | 'check'
  /** A Social Security number. */
  | 'ssn'
  /** A driver license or ID number. */
  | 'license'
  /** An amount of money, often printed after a "$". */
  | 'money'
  /** A count or measure: an age, a weight, a number of months. */
  | 'number'
  | 'unknown';

/** `auto` is filled by Auto-fill, `suggest` is a guess the person accepts with one click, `none` has no guess. */
export type Confidence = 'auto' | 'suggest' | 'none';

/** Details already printed in a signature block, used to tell whose block it is. */
export interface BlockFacts {
  name?: string;
  email?: string;
  title?: string;
  /** Its signature line already holds a signature: someone has signed this block. */
  signed?: boolean;
}

export interface SignatureBlock {
  id: string;
  page: number;
  facts: BlockFacts;
}

/** A space in a template printed in a blank that takes one part of the answer. */
export interface Slot {
  x: number;
  w: number;
  /** Nothing printed closes it on the right, so its part starts at `x` instead of being centred. */
  open?: boolean;
  /** Boxes that take one character each (comb boxes), left to right. */
  boxes?: { x: number; w: number }[];
}

/** A blank on a flat page that can take text or a signature. */
export interface Field {
  id: string;
  page: number;
  rect: Rect;
  baseline: number;
  fontSize: number;
  kind: FieldKind;
  /** Short human label such as "Name" or "Company"; empty when nothing nearby names the blank. */
  label: string;
  confidence: Confidence;
  source: 'underscore' | 'label' | 'cell' | 'line' | 'box' | 'comb';
  blockId?: string;
  /** Shared by blanks that sit at the same spot on several pages, such as a running header. */
  repeatKey?: string;
  /**
   * Spaces in a template printed in the blank, left to right: inside "(   )", between the
   * slashes of "/   /", or groups of comb boxes. Each takes one part of the answer.
   */
  slots?: Slot[];
  /** The template's printed separators in order, such as "()-" or "//". */
  marks?: string;
  /** A mark printed before the answer, such as "$", that the answer should not repeat. */
  prefix?: string;
  /** Date pattern printed with the blank, such as "MM/DD/YYYY". */
  dateHint?: string;
  /** The caption asks for a two-letter state ("ST"). */
  shortState?: boolean;
  /**
   * A term the parties settle together, such as the agreement's effective date: only suggested, and
   * not among the signer's own blanks in the check before export.
   */
  shared?: boolean;
  /**
   * Writing or ink already sits on the printed blank: a copy filled earlier, or the other side's
   * answers or signature. Still a blank (it can be clicked and typed into, to correct an earlier
   * answer), but nothing writes into it on its own and it is not listed as empty.
   */
  filled?: boolean;
  /**
   * Printed for someone else to fill in: a block set aside "For Landlord's Use", a "Received on" stamp,
   * another party's signature line and the lines of its block, a co-signer's line under the signer's own
   * ("Tenant", "Tenant") and the date on it. Shown and tappable like any blank, but left out of Step by
   * step, Auto-fill, the batch sheet and the check before export.
   */
  otherParty?: boolean;
  /**
   * Set with otherParty on another signer's line of the signer's own role ("Tenant", "Tenant") and on the date
   * on it. Still one of the rows when repeated rows are numbered, so what is left to fill on its row keeps its
   * name ("Title · Authorized Signature 2"), and no line of the other side of the agreement: offered to a
   * signing partner, never picked for them.
   */
  coSigner?: boolean;
  /**
   * One of several cells under one heading: a table's rows (occupants, references, past landlords). Asked like
   * any blank, but never filled with the signer's saved details or answers, and never saved from.
   */
  tableRow?: boolean;
  /**
   * The printed words that name the blank, whole ("Move-in Date", "Driver License No. and State"), for the
   * guide's title; absent when nothing printed names it. `label` stays the short name autofill and captions use.
   */
  caption?: string;
  /** Where those printed words sit on the page, in the units of `rect`, so the guide can show them with the blank. */
  captionRect?: Rect;
  /**
   * For a checkbox that is one of the choices set in a sentence ("Applicant ❑ has ❑ has not viewed the Property"),
   * the words the sentence goes on with after the last choice ("viewed the Property"), so the guide can say each
   * choice whole ("Has not viewed the Property").
   */
  rest?: string;
  /** The heading or row the blank sits under ("Co-Applicant", "Previous Address"), told when its caption repeats. */
  section?: string;
}

/** A form field's type; 'signature' is a signature field (/Sig), signed with the app's own ink, never typed in. */
export type WidgetType = 'text' | 'checkbox' | 'radio' | 'select' | 'signature';

/** An interactive form field that the PDF itself defines. */
export interface FormWidget {
  id: string;
  page: number;
  rect: Rect;
  name: string;
  type: WidgetType;
  kind: FieldKind;
  label: string;
  value: string;
  /** For checkboxes and radio buttons: the value this particular widget stands for. */
  exportValue?: string;
  options?: { value: string; label: string }[];
  /** A list that takes several picks; the value holds one export value per line (see choice.ts). */
  multiple?: boolean;
  multiline?: boolean;
  maxLength?: number;
  /** One character per cell across the field (the PDF's comb flag, with maxLength cells). */
  comb?: boolean;
  readOnly?: boolean;
  fontSize?: number;
  /** Text colour from the field's /DA, as CSS. */
  color?: string;
  /** The field's own frame and fill from its /MK, as CSS; the frame's width is in points. */
  borderColor?: string;
  borderWidth?: number;
  background?: string;
  /**
   * The words printed on the page that name this field, whole ("Name (as shown on your income tax return)"),
   * read from the page text around the widget; absent when nothing printed names it. Step by step titles the
   * field with it, ahead of the tooltip (`label`) and the field's name.
   */
  caption?: string;
  /** Where those printed words sit on the page, in the units of `rect`, so the guide can frame them with the field. */
  captionRect?: Rect;
  /** The heading or row the field sits under ("Part II", "Co-applicant"), told when its caption repeats. */
  section?: string;
}

export interface TextItem {
  id: string;
  type: 'text';
  page: number;
  x: number;
  /** Top of the text box; the baseline is derived from the font metrics. */
  y: number;
  fontSize: number;
  /** May hold line breaks; each line sits one line height (fontSize * 1.2) below the last. */
  text: string;
  fieldId?: string;
  /**
   * Pieces drawn at their own offsets from `x`, such as a phone number laid into a printed
   * "(   )   -" or one character per comb box. `text` still holds the whole answer.
   */
  spans?: { dx: number; text: string; fontSize?: number }[];
  /** Ink colour as #rrggbb; absent means the default near-black. */
  color?: string;
  /** Set once the person moves or sizes the item by hand; reopening the document then leaves it exactly where it is. */
  placed?: 'user';
}

export interface ImageItem {
  id: string;
  type: 'image';
  page: number;
  x: number;
  y: number;
  w: number;
  h: number;
  /** PNG data URL. */
  src: string;
  role: 'signature' | 'initials';
  fieldId?: string;
  /** When it was put on the page (ms since epoch); absent on items placed before this was recorded. */
  placedAt?: number;
  /** Name of the person whose signature or initials these are, when known. */
  signer?: string;
  /** Set once the person moves or resizes the ink by hand; reopening the document then leaves it exactly where it is. */
  placed?: 'user';
}

export interface CheckItem {
  id: string;
  type: 'check';
  page: number;
  x: number;
  y: number;
  size: number;
  fieldId?: string;
  /** Ink colour as #rrggbb; absent means the default near-black. */
  color?: string;
}

/**
 * Contract markup: a translucent highlighter band, an opaque white patch over printed text, or a
 * redaction. A redaction exports as solid black and its page is replaced by an image of itself, so
 * nothing under the box survives in the file (src/engine/redact.ts).
 */
export interface BoxItem {
  id: string;
  type: 'box';
  page: number;
  x: number;
  y: number;
  w: number;
  h: number;
  style: 'highlight' | 'whiteout' | 'redact';
  /** Markup never belongs to a blank; declared so code can read `fieldId` on any item. */
  fieldId?: undefined;
}

/** A straight pen line, used to strike a clause. Runs from (x, y) to (x + dx, y + dy). */
export interface LineItem {
  id: string;
  type: 'line';
  page: number;
  x: number;
  y: number;
  dx: number;
  dy: number;
  /** Stroke width in page units. */
  width: number;
  color?: string;
  /** Markup never belongs to a blank; declared so code can read `fieldId` on any item. */
  fieldId?: undefined;
}

/** Freehand pen strokes. Points are [x0, y0, x1, y1, ...] relative to (x, y); w and h span them. */
export interface PenItem {
  id: string;
  type: 'pen';
  page: number;
  x: number;
  y: number;
  w: number;
  h: number;
  strokes: number[][];
  /** Base stroke width in page units; a stylus stroke swells and thins around it with pressure. */
  width: number;
  color?: string;
  /**
   * Stylus pressure (0–1) per point, one list per stroke in the order of `strokes`; an empty list
   * is a stroke drawn without pressure (mouse, finger). Absent on drawings with no pressure at all,
   * including every drawing saved before pressure was recorded. See src/engine/penInk.ts.
   */
  pressure?: number[][];
  /** Markup never belongs to a blank; declared so code can read `fieldId` on any item. */
  fieldId?: undefined;
}

export type Item = TextItem | ImageItem | CheckItem | BoxItem | LineItem | PenItem;

export interface Detection {
  fields: Field[];
  blocks: SignatureBlock[];
}
