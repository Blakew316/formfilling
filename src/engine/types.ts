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
  | 'unknown';

/** `auto` is filled by Auto-fill, `suggest` is a guess the person accepts with one click, `none` has no guess. */
export type Confidence = 'auto' | 'suggest' | 'none';

/** Details already printed in a signature block, used to tell whose block it is. */
export interface BlockFacts {
  name?: string;
  email?: string;
  title?: string;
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
}

export type WidgetType = 'text' | 'checkbox' | 'radio' | 'select';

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
}

export interface TextItem {
  id: string;
  type: 'text';
  page: number;
  x: number;
  /** Top of the text box; the baseline is derived from the font metrics. */
  y: number;
  fontSize: number;
  text: string;
  fieldId?: string;
  /**
   * Pieces drawn at their own offsets from `x`, such as a phone number laid into a printed
   * "(   )   -" or one character per comb box. `text` still holds the whole answer.
   */
  spans?: { dx: number; text: string; fontSize?: number }[];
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
}

export interface CheckItem {
  id: string;
  type: 'check';
  page: number;
  x: number;
  y: number;
  size: number;
  fieldId?: string;
}

export type Item = TextItem | ImageItem | CheckItem;

export interface Detection {
  fields: Field[];
  blocks: SignatureBlock[];
}
