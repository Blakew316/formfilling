/**
 * Editing state for the open document: what has been placed, form values, selection, and undo history.
 *
 * Edits carry an optional `coalesce` key so a drag or a burst of typing becomes
 * one undo step instead of hundreds.
 */
import { useReducer } from 'react';
import type { Turn } from '../engine/pages';
import type { Item } from '../engine/types';

export interface Content {
  items: Item[];
  formValues: Record<string, string>;
  /** Detected blanks the person chose to leave empty; the check before export does not list them. */
  skipped?: string[];
  /**
   * Each page's turn in the view (PageInfo.turn) when the items were placed, in page order; absent when no page was
   * turned, as in everything saved before pages were turned. alignContent (src/engine/pages.ts) moves items onto a
   * page shown turned another way now.
   */
  turns?: Turn[];
  /**
   * Where each blank this content names (by an item's fieldId or in `skipped`) was when it was stored, by id.
   * Blank ids count blanks in the order detection finds them, so an update to detection can give an id to
   * another blank; reopening finds each blank again by its place (src/ui/rebind.ts). Written with every save
   * (withPlaces) and left out of the editor's own content. Either way reopening shows content as it was stored;
   * in content stored without it, two shapes only older editors wrote are mended (src/ui/relayout.ts).
   */
  places?: Record<string, BlankPlace>;
  /**
   * What `places` were told for (src/state/places.ts stampOf). A build that keeps no places hands them on as they
   * were while it renames blanks; they are read only while this still matches the content.
   */
  placesFor?: string;
  /**
   * In the editor only: the stored places of blanks the content names that this session did not find, by the
   * ids that stand for them here (src/ui/rebind.ts). Their answers and marks stay out of this session's steps,
   * and the places are stored again with the rest (withPlaces), so a session that finds the blanks binds them.
   */
  parked?: Record<string, BlankPlace>;
}

/**
 * A blank's page and box (page units, on the page as it was shown then: see `turns`) when the content naming it
 * was stored; `check` marks a checkbox.
 */
export interface BlankPlace {
  page: number;
  x: number;
  y: number;
  w: number;
  h: number;
  check?: true;
}

/**
 * The content with answers written and form values set. The rest of it stays: the blanks left empty on purpose
 * and the places carried for blanks this session did not find.
 */
export function withFilled(content: Content, items: Item[], formValues: Content['formValues']): Content {
  return { ...content, items, formValues: { ...content.formValues, ...formValues } };
}

export type Tool = 'text' | 'date' | 'check' | 'signature' | 'initials' | MarkupTool;

/** Tools that draw by dragging on the page rather than placing with a click. */
export type MarkupTool = 'strike' | 'highlight' | 'whiteout' | 'redact' | 'pen';
export const MARKUP_TOOLS: readonly MarkupTool[] = ['strike', 'highlight', 'whiteout', 'redact', 'pen'];
export function isMarkupTool(tool: Tool | null): tool is MarkupTool {
  return !!tool && (MARKUP_TOOLS as readonly string[]).includes(tool);
}

export interface EditorState {
  present: Content;
  past: Content[];
  future: Content[];
  lastKey: string | null;
  selectedId: string | null;
  editingId: string | null;
  tool: Tool | null;
}

export type EditorAction =
  | { type: 'reset' }
  | { type: 'edit'; update: (c: Content) => Content; coalesce?: string; select?: string | null; editing?: string | null }
  | { type: 'select'; id: string | null; editing?: boolean }
  /** Ends editing of `id` (if it is still the one being edited) and keeps it selected. */
  | { type: 'finish'; id: string }
  /**
   * Removes an item that was left empty. When the item was added by the latest undo step
   * (a new text box and the typing in it), that step is taken back instead, so undo never
   * brings an empty box back.
   */
  | { type: 'discard'; id: string }
  | { type: 'tool'; tool: Tool | null }
  | { type: 'undo' }
  | { type: 'redo' };

const EMPTY: Content = { items: [], formValues: {} };

export const initialEditor: EditorState = {
  present: EMPTY,
  past: [],
  future: [],
  lastKey: null,
  selectedId: null,
  editingId: null,
  tool: null,
};

const HISTORY_LIMIT = 200;

export function editorReducer(state: EditorState, action: EditorAction): EditorState {
  switch (action.type) {
    case 'reset':
      return initialEditor;
    case 'edit': {
      const present = action.update(state.present);
      if (present === state.present) return state;
      const merge = !!action.coalesce && action.coalesce === state.lastKey;
      return {
        ...state,
        present,
        past: merge ? state.past : [...state.past, state.present].slice(-HISTORY_LIMIT),
        future: [],
        lastKey: action.coalesce ?? null,
        selectedId: action.select !== undefined ? action.select : state.selectedId,
        editingId: action.editing !== undefined ? action.editing : state.editingId,
        // Selecting what was just placed puts the tool down, as the 'select' action does.
        tool: action.select ? null : state.tool,
      };
    }
    case 'finish':
      return state.editingId === action.id ? { ...state, editingId: null, lastKey: null } : state;
    case 'discard': {
      if (!state.present.items.some((it) => it.id === action.id)) return state;
      const previous = state.past[state.past.length - 1];
      const born = !!previous && !previous.items.some((it) => it.id === action.id);
      const deselect = (id: string | null) => (id === action.id ? null : id);
      if (born) {
        return { ...state, present: previous, past: state.past.slice(0, -1), lastKey: null, selectedId: deselect(state.selectedId), editingId: deselect(state.editingId) };
      }
      return {
        ...state,
        present: { ...state.present, items: state.present.items.filter((it) => it.id !== action.id) },
        past: [...state.past, state.present].slice(-HISTORY_LIMIT),
        future: [],
        lastKey: null,
        selectedId: deselect(state.selectedId),
        editingId: deselect(state.editingId),
      };
    }
    case 'select':
      return {
        ...state,
        selectedId: action.id,
        editingId: action.editing ? action.id : null,
        lastKey: null,
        tool: action.id ? null : state.tool,
      };
    case 'tool':
      return { ...state, tool: action.tool, selectedId: null, editingId: null, lastKey: null };
    case 'undo': {
      const previous = state.past[state.past.length - 1];
      if (!previous) return state;
      return {
        ...state,
        present: previous,
        past: state.past.slice(0, -1),
        future: [state.present, ...state.future],
        lastKey: null,
        selectedId: null,
        editingId: null,
      };
    }
    case 'redo': {
      const next = state.future[0];
      if (!next) return state;
      return {
        ...state,
        present: next,
        past: [...state.past, state.present],
        future: state.future.slice(1),
        lastKey: null,
        selectedId: null,
        editingId: null,
      };
    }
  }
}

/** Starts from previously saved content when reopening a document. */
export function useEditor(initial?: Content) {
  return useReducer(editorReducer, initial, (c) => (c ? { ...initialEditor, present: c } : initialEditor));
}

let counter = 0;
/** Ids only need to be unique within one browser session. */
export function newId(): string {
  counter += 1;
  return `i${Date.now().toString(36)}${counter}`;
}
