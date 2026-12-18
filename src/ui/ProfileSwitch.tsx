/**
 * Switches between saved signer profiles (reps or entities), each with its own details,
 * signature and initials. The details form below it always edits the active profile.
 * App provides the profiles through ProfilesCtx.
 */
import { createContext, useContext, useState } from 'react';
import { activeEntry, profileLabel, type ProfileStore } from '../state/profiles';
import { Icon } from './Icons';

export interface ProfilesApi {
  store: ProfileStore;
  select: (id: string) => void;
  add: () => void;
  remove: (id: string) => void;
}

export const ProfilesCtx = createContext<ProfilesApi | null>(null);

export function ProfileSwitch() {
  const api = useContext(ProfilesCtx);
  const [confirm, setConfirm] = useState(false);
  if (!api) return null;
  const { store, select, add, remove } = api;
  const active = activeEntry(store);

  return (
    <div className="profiles">
      <div className="profiles-row">
        <label className="profiles-pick">
          <Icon name="user" size={16} />
          <select
            className="input"
            aria-label="Profile"
            value={active.id}
            onChange={(e) => {
              setConfirm(false);
              select(e.target.value);
            }}
          >
            {store.profiles.map((p) => (
              <option key={p.id} value={p.id}>
                {profileLabel(p)}
              </option>
            ))}
          </select>
        </label>
        <button
          className="icon-button"
          aria-label="New profile"
          title="New profile"
          onClick={() => {
            setConfirm(false);
            add();
            // Start typing the new profile's name straight away.
            requestAnimationFrame(() => document.querySelector<HTMLInputElement>('.details input')?.focus());
          }}
        >
          <Icon name="plus" />
        </button>
        {store.profiles.length > 1 && (
          <button className="icon-button" aria-label="Delete profile" title="Delete profile" onClick={() => setConfirm(true)}>
            <Icon name="trash" />
          </button>
        )}
      </div>
      {confirm && (
        <div className="profiles-confirm" role="alertdialog" aria-label="Delete profile">
          <span>
            Delete <strong>{profileLabel(active)}</strong>?
          </span>
          <button
            className="button button-danger"
            onClick={() => {
              setConfirm(false);
              remove(active.id);
            }}
          >
            Delete
          </button>
          <button className="button button-quiet button-small" onClick={() => setConfirm(false)}>
            Keep
          </button>
        </div>
      )}
    </div>
  );
}
