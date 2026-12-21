/**
 * Saved signer profiles: one set of details, signature and initials per rep or entity,
 * with one of them active. The editor keeps working with a single `Saved` value; it is
 * the active profile projected into that shape (activeSaved), and edits go back into it
 * (patchActive).
 *
 * Kept in localStorage under 'suitup.profiles'. A browser that only has the older single
 * profile ('suitup.v1', or 'formfill.v1' before that) is migrated on first read, and the
 * active profile is mirrored back to 'suitup.v1' so an older build still finds it.
 *
 * Everything above the storage helpers at the bottom is pure, so it is unit tested.
 */
import { cleanAnswers, type SavedAnswers } from '../engine/details';
import { EMPTY_PROFILE, type DateFormat, type Profile } from '../engine/profile';
import type { InkId, Saved, SavedInk } from './storage';

export interface SignerProfile {
  id: string;
  profile: Profile;
  signature: SavedInk | null;
  initials: SavedInk | null;
  /** Pen colour for new text, marks and signatures; absent means black. Saved ink is repainted to match. */
  inkColor?: InkId;
  /** Answers saved at the end of Step by step, by question; absent when none. */
  answers?: SavedAnswers;
  /** Last change, ms since epoch. Decides which copy wins when backups are merged. */
  updatedAt: number;
}

export interface ProfileStore {
  activeId: string;
  profiles: SignerProfile[];
}

const DATE_FORMATS: DateFormat[] = ['long', 'us', 'iso'];

function newProfileId(): string {
  return globalThis.crypto?.randomUUID?.() ?? `p${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

function cleanInk(raw: unknown): SavedInk | null {
  const ink = raw as Partial<SavedInk> | null | undefined;
  if (!ink || typeof ink.src !== 'string' || !ink.src.startsWith('data:image/') || !(Number(ink.aspect) > 0)) return null;
  return { src: ink.src, aspect: Number(ink.aspect) };
}

function cleanProfile(raw: unknown): Profile {
  const p = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const out: Profile = { ...EMPTY_PROFILE };
  for (const key of Object.keys(EMPTY_PROFILE) as (keyof Profile)[]) {
    if (key === 'dateFormat') continue;
    if (typeof p[key] === 'string') out[key] = p[key] as string;
  }
  if (DATE_FORMATS.includes(p.dateFormat as DateFormat)) out.dateFormat = p.dateFormat as DateFormat;
  return out;
}

/** Brings one stored profile (or anything shaped like the old single `Saved`) into the current shape. */
function cleanEntry(raw: unknown, makeId: () => string): SignerProfile {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const entry: SignerProfile = {
    id: typeof r.id === 'string' && r.id ? r.id : makeId(),
    profile: cleanProfile(r.profile),
    signature: cleanInk(r.signature),
    initials: cleanInk(r.initials),
    updatedAt: Number(r.updatedAt) || 0,
  };
  if (r.inkColor === 'blue') entry.inkColor = 'blue';
  const answers = cleanAnswers(r.answers);
  if (answers) entry.answers = answers;
  return entry;
}

export function emptyEntry(makeId: () => string = newProfileId, now = Date.now()): SignerProfile {
  return { id: makeId(), profile: { ...EMPTY_PROFILE }, signature: null, initials: null, updatedAt: now };
}

/** True when a profile holds nothing worth keeping. */
export function isBlank(p: SignerProfile): boolean {
  return !p.signature && !p.initials && !p.answers && Object.entries(p.profile).every(([k, v]) => k === 'dateFormat' || !String(v).trim());
}

/** Makes any stored value a valid store: at least one profile, the active id pointing at one of them, no repeated ids. */
export function normalizeStore(raw: unknown, makeId: () => string = newProfileId): ProfileStore | null {
  const r = raw as Partial<ProfileStore> | null;
  if (!r || typeof r !== 'object' || !Array.isArray(r.profiles)) return null;
  const seen = new Set<string>();
  const profiles: SignerProfile[] = [];
  for (const item of r.profiles) {
    const entry = cleanEntry(item, makeId);
    if (seen.has(entry.id)) continue;
    seen.add(entry.id);
    profiles.push(entry);
  }
  if (!profiles.length) profiles.push(emptyEntry(makeId));
  const activeId = profiles.some((p) => p.id === r.activeId) ? (r.activeId as string) : profiles[0].id;
  return { activeId, profiles };
}

/**
 * Builds the profile store from whatever this browser has saved: the current store if present,
 * otherwise the single profile from 'suitup.v1', otherwise the legacy 'formfill.v1', otherwise one empty profile.
 * Arguments are the parsed JSON values (or null) of those keys.
 */
export function migrateProfiles(store: unknown, v1: unknown, legacy: unknown, makeId: () => string = newProfileId, now = Date.now()): ProfileStore {
  const current = normalizeStore(store, makeId);
  if (current) return current;
  const single = v1 ?? legacy;
  if (single && typeof single === 'object') {
    const entry = cleanEntry({ ...(single as object), id: undefined, updatedAt: now }, makeId);
    return { activeId: entry.id, profiles: [entry] };
  }
  const entry = emptyEntry(makeId, now);
  return { activeId: entry.id, profiles: [entry] };
}

export function activeEntry(store: ProfileStore): SignerProfile {
  return store.profiles.find((p) => p.id === store.activeId) ?? store.profiles[0];
}

/** The active profile in the shape the editor uses. Ink carries the signer's name so placed signatures record who signed. */
export function activeSaved(store: ProfileStore): Saved {
  const p = activeEntry(store);
  const signer = p.profile.fullName.trim() || undefined;
  const saved: Saved = {
    profile: p.profile,
    signature: p.signature && { ...p.signature, signer },
    initials: p.initials && { ...p.initials, signer },
  };
  if (p.inkColor) saved.inkColor = p.inkColor;
  if (p.answers) saved.answers = p.answers;
  return saved;
}

/**
 * Applies an edit to the active profile. Details the patch leaves out are kept, so a copy of the app that knows
 * fewer of them (an older iPhone build) never clears the rest. `answers` replaces the remembered answers.
 */
export function patchActive(store: ProfileStore, patch: Partial<Saved>, now = Date.now()): ProfileStore {
  const active = activeEntry(store);
  const next: SignerProfile = { ...active, updatedAt: now };
  if (patch.profile) next.profile = cleanProfile({ ...active.profile, ...patch.profile });
  if ('answers' in patch) {
    const answers = cleanAnswers(patch.answers);
    if (answers) next.answers = answers;
    else delete next.answers;
  }
  if ('signature' in patch) next.signature = cleanInk(patch.signature);
  if ('initials' in patch) next.initials = cleanInk(patch.initials);
  if ('inkColor' in patch) {
    if (patch.inkColor === 'blue') next.inkColor = 'blue';
    else delete next.inkColor;
  }
  return { ...store, profiles: store.profiles.map((p) => (p.id === active.id ? next : p)) };
}

/** Adds an empty profile and makes it active. */
export function addProfile(store: ProfileStore, makeId: () => string = newProfileId, now = Date.now()): ProfileStore {
  const entry = emptyEntry(makeId, now);
  return { activeId: entry.id, profiles: [...store.profiles, entry] };
}

export function setActive(store: ProfileStore, id: string): ProfileStore {
  return store.profiles.some((p) => p.id === id) ? { ...store, activeId: id } : store;
}

/** Removes a profile. The last one is emptied rather than removed, so there is always an active profile. */
export function removeProfile(store: ProfileStore, id: string, makeId: () => string = newProfileId, now = Date.now()): ProfileStore {
  const rest = store.profiles.filter((p) => p.id !== id);
  if (!rest.length) {
    const entry = emptyEntry(makeId, now);
    return { activeId: entry.id, profiles: [entry] };
  }
  return { activeId: store.activeId === id ? rest[0].id : store.activeId, profiles: rest };
}

/** Short name for the profile switcher: "Name · Company", whichever parts are filled. */
export function profileLabel(p: SignerProfile): string {
  const name = p.profile.fullName.trim();
  const company = p.profile.company.trim();
  if (name && company) return `${name} · ${company}`;
  return name || company || p.profile.email.trim() || 'New profile';
}

/** Remembered answers in a fixed order, to compare two copies. */
function answersKey(p: SignerProfile): string {
  return JSON.stringify(Object.entries(p.answers ?? {}).sort(([x], [y]) => (x < y ? -1 : x > y ? 1 : 0)));
}

function sameContent(a: SignerProfile, b: SignerProfile): boolean {
  return JSON.stringify([a.profile, a.signature?.src ?? null, a.initials?.src ?? null]) === JSON.stringify([b.profile, b.signature?.src ?? null, b.initials?.src ?? null]);
}

export interface ProfileMerge {
  store: ProfileStore;
  added: number;
  updated: number;
}

/**
 * Merges profiles from a backup into this browser's store without duplicates:
 * - same id: the copy changed more recently wins (pen colour included);
 * - different id but identical details and ink: already here, skipped;
 * - otherwise added.
 * Empty profiles are dropped once there is a real one. The active profile stays as it was,
 * unless it was empty, in which case the backup's active profile takes over.
 */
export function mergeProfiles(local: ProfileStore, incoming: ProfileStore): ProfileMerge {
  const profiles = [...local.profiles];
  let added = 0;
  let updated = 0;
  for (const theirs of incoming.profiles) {
    if (isBlank(theirs)) continue;
    const at = profiles.findIndex((p) => p.id === theirs.id);
    if (at >= 0) {
      const differs =
        !sameContent(theirs, profiles[at]) || (theirs.inkColor ?? null) !== (profiles[at].inkColor ?? null) || answersKey(theirs) !== answersKey(profiles[at]);
      if (theirs.updatedAt > profiles[at].updatedAt && differs) {
        profiles[at] = theirs;
        updated++;
      }
      continue;
    }
    if (profiles.some((p) => sameContent(p, theirs))) continue;
    profiles.push(theirs);
    added++;
  }
  const kept = profiles.some((p) => !isBlank(p)) ? profiles.filter((p) => !isBlank(p)) : profiles.slice(0, 1);
  const localActive = kept.find((p) => p.id === local.activeId);
  const incomingActive = kept.find((p) => p.id === incoming.activeId) ?? kept.find((p) => sameContent(p, activeEntry(incoming)));
  const activeId = (localActive ?? incomingActive ?? kept[0]).id;
  return { store: { activeId, profiles: kept }, added, updated };
}

// Storage. Reads and writes never throw: private windows and full storage only mean nothing is remembered.

const KEY = 'suitup.profiles';
const V1_KEY = 'suitup.v1';
const LEGACY_KEY = 'formfill.v1';

function readJson(key: string): unknown {
  try {
    return JSON.parse(localStorage.getItem(key) ?? 'null');
  } catch {
    return null;
  }
}

export function loadProfiles(): ProfileStore {
  const raw = readJson(KEY);
  const store = migrateProfiles(raw, readJson(V1_KEY), readJson(LEGACY_KEY));
  if (!raw) storeProfiles(store);
  return store;
}

/** Saves the store. Returns false when the browser refused (storage full or blocked). */
export function storeProfiles(store: ProfileStore): boolean {
  try {
    localStorage.setItem(KEY, JSON.stringify(store));
    const { profile, signature, initials, inkColor, answers } = activeEntry(store);
    localStorage.setItem(V1_KEY, JSON.stringify({ profile, signature, initials, inkColor, answers }));
    return true;
  } catch {
    return false;
  }
}
