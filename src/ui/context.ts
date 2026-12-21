/**
 * What every workspace component can reach: the open document, the editing state,
 * the saved details, and the handful of actions that change them.
 * Workspace.tsx provides it; components read it instead of receiving long prop lists.
 */
import { createContext, useContext, type Dispatch } from 'react';
import type { Field, ImageItem, SignatureBlock, FormWidget, PageInfo } from '../engine/types';
import type { EditorAction, EditorState } from '../state/editor';
import type { Saved, SavedInk } from '../state/storage';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import type { GuideFocusStore } from './guideFocus';

export interface OpenDocument {
  /** Key of the saved copy in the document library. */
  id: string;
  name: string;
  bytes: Uint8Array;
  proxy: PDFDocumentProxy;
  pages: PageInfo[];
  fields: Field[];
  blocks: SignatureBlock[];
  widgets: FormWidget[];
  /** Digitally signed: editing voids the signature (src/pdf/seal.ts). Adobe usage rights do not count. */
  sealed: boolean;
  /** Set for an encrypted file: the password that opened it, or '' when it needs none. Kept in memory only. */
  password?: string;
  /** An XFA-only form: its fields cannot be read here, and its pages show Adobe's "Please wait..." */
  xfaOnly?: boolean;
}

export interface WorkspaceContext {
  doc: OpenDocument;
  state: EditorState;
  dispatch: Dispatch<EditorAction>;
  saved: Saved;
  updateSaved: (patch: Partial<Saved>) => void;
  zoom: number;
  /** Id of the blank to draw attention to after "Next blank". */
  pulseId: string | null;
  fillField: (field: Field) => void;
  /**
   * Settles a text item after editing: drops empty text, lays the value out to its blank and copies
   * it to the blanks that repeat that blank on other pages (a running header). Workspace runs it whenever
   * editing ends; `before` skips untouched text, and `quiet` leaves saying an answer is too long to the caller.
   */
  commitText: (id: string, before?: string, quiet?: boolean) => void;
  placeAt: (page: number, x: number, y: number) => void;
  /** Starts a text box at a point on the page; used when the page is clicked with no tool chosen. */
  typeAt: (page: number, x: number, y: number) => void;
  /** Starts a blank's text with a typed character; used when a blank reached with Tab is typed on. */
  typeInto: (field: Field, text: string) => void;
  /**
   * Finishes the text being typed and focuses the next empty blank in reading order (the one before with `back`), as Tab does
   * in a form. With `open` (Next on a phone), opens the next of the person's empty blanks for typing instead.
   */
  tabFrom: (id: string, back: boolean, open?: boolean) => void;
  /** Opens the signature dialog; `then` runs with the new ink once it is saved. */
  requestInk: (role: ImageItem['role'], then?: (ink: SavedInk) => void) => void;
  /**
   * Step by step while it is open (src/ui/Guide.tsx), else null: the blank it is on and the answer being typed
   * (`focus`), which the page marks, and `go`, which makes a blank tapped on the page the step shown.
   */
  guide: { focus: GuideFocusStore; go: (id: string) => void } | null;
}

export const Ctx = createContext<WorkspaceContext | null>(null);

export function useWorkspace(): WorkspaceContext {
  const value = useContext(Ctx);
  if (!value) throw new Error('useWorkspace must be used inside the workspace');
  return value;
}
