import { Dispatch, SetStateAction, useEffect, useRef } from 'react';

// Moves a run's start time forward by however long it was paused, so time spent
// on the pause menu doesn't count towards WPM or rival progress.
export const usePausableStart = (
  isPaused: boolean,
  setStartTime: Dispatch<SetStateAction<number | null>>
): void => {
  const pausedAt = useRef<number | null>(null);

  useEffect(() => {
    if (isPaused) {
      pausedAt.current = Date.now();
      return;
    }
    if (pausedAt.current === null) return;
    const pausedMs = Date.now() - pausedAt.current;
    pausedAt.current = null;
    setStartTime((start) => (start === null ? null : start + pausedMs));
  }, [isPaused, setStartTime]);
};
