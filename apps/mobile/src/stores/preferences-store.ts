import AsyncStorage from '@react-native-async-storage/async-storage';
import { create } from 'zustand';

import { DEFAULT_LANGUAGE, type AppLanguage } from '@/i18n';
import type { FishingMode } from '@/types/models';

/**
 * How this member likes the app to open and to read.
 *
 * These are device settings, not account settings: they describe how one phone renders a
 * shared journal, so they never leave the device and are deliberately kept out of the
 * session snapshot. `expo-secure-store` holds credentials, and signing out clears it;
 * a member's choice of units has no reason to be encrypted or forgotten at sign-out.
 */
export type UnitSystem = 'metric' | 'imperial';

/** The profile grid's two ways of reading the same trips. */
export type ProfileView = 'grid' | 'list';

export interface Preferences {
  language: AppLanguage;
  units: UnitSystem;
  /** Pre-selected when a new trip is started; still changeable per trip. */
  defaultFishingMode: FishingMode;
  profileView: ProfileView;
}

export const DEFAULT_PREFERENCES: Preferences = {
  // The association operates in Georgia, so Georgian is deterministic on first launch.
  // A member can explicitly choose English or Russian without the phone locale overriding it.
  language: DEFAULT_LANGUAGE,
  // Georgia is metric, and every stored measurement already is: imperial is a rendering
  // choice for visiting members, never a change to what the API is sent.
  units: 'metric',
  defaultFishingMode: 'shore',
  profileView: 'grid',
};

const STORAGE_KEY = 'geofishing.preferences.v1';

interface PreferencesState extends Preferences {
  /** False until the stored values have been read, so no screen renders a default twice. */
  hydrated: boolean;
  hydrate: () => Promise<void>;
  setPreference: <Key extends keyof Preferences>(key: Key, value: Preferences[Key]) => void;
  reset: () => void;
}

/**
 * Read what was stored, keeping only values this build still understands.
 *
 * A preference removed or renamed in a later build leaves an unknown key behind, and an
 * older build can leave a key absent. Both resolve to the default rather than reaching a
 * screen as `undefined`, so a stale file can never render a blank unit or an empty tab.
 */
export function mergeStoredPreferences(raw: string | null): Preferences {
  if (!raw) return DEFAULT_PREFERENCES;
  let stored: unknown;
  try {
    stored = JSON.parse(raw);
  } catch {
    return DEFAULT_PREFERENCES;
  }
  if (!stored || typeof stored !== 'object') return DEFAULT_PREFERENCES;
  const values = stored as Record<string, unknown>;
  return {
    language: values.language === 'ru' || values.language === 'en'
      ? values.language
      : DEFAULT_PREFERENCES.language,
    units: values.units === 'imperial' ? 'imperial' : DEFAULT_PREFERENCES.units,
    defaultFishingMode: values.defaultFishingMode === 'boat'
      ? 'boat'
      : DEFAULT_PREFERENCES.defaultFishingMode,
    profileView: values.profileView === 'list' ? 'list' : DEFAULT_PREFERENCES.profileView,
  };
}

function persist(preferences: Preferences): void {
  // A preference is a convenience, so a failed write must never interrupt the tap that
  // made it: the change is already live in memory and simply will not survive a restart.
  void AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(preferences)).catch(() => undefined);
}

export const usePreferencesStore = create<PreferencesState>((set, get) => ({
  ...DEFAULT_PREFERENCES,
  hydrated: false,
  hydrate: async () => {
    if (get().hydrated) return;
    let stored: string | null = null;
    try {
      stored = await AsyncStorage.getItem(STORAGE_KEY);
    } catch {
      stored = null;
    }
    set({ ...mergeStoredPreferences(stored), hydrated: true });
  },
  setPreference: (key, value) => {
    set({ [key]: value } as Partial<PreferencesState>);
    const { hydrated: _hydrated, hydrate: _hydrate, setPreference: _set, reset: _reset,
      ...preferences } = get();
    persist(preferences);
  },
  reset: () => {
    set({ ...DEFAULT_PREFERENCES });
    persist(DEFAULT_PREFERENCES);
  },
}));

/** Read one preference. Screens subscribe to the single value they render. */
export function usePreference<Key extends keyof Preferences>(key: Key): Preferences[Key] {
  return usePreferencesStore((state) => state[key]);
}
