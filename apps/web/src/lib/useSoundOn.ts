import { useSyncExternalStore } from 'react';
import { sound } from './sound';

const subscribe = (listener: () => void) => sound.subscribe(listener);

// Live sound on/off state, so every sound button on screen agrees
export const useSoundOn = (): boolean =>
  useSyncExternalStore(subscribe, () => sound.isEnabled(), () => true);
