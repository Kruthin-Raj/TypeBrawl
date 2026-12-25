'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';

interface LeaveGameGuardProps {
  active: boolean; // true while there is a game that would be lost
  message: string;
  onPrompt?: () => void; // e.g. pause the game while the question is open
  onStay?: () => void;
}

const BACK = Symbol('back');

// The link this click would follow away from the current page, if any
const getLeavingHref = (e: MouseEvent): string | null => {
  if (e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return null;
  const link = (e.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null;
  if (!link || (link.target && link.target !== '_self') || link.origin !== window.location.origin) return null;
  return link.pathname === window.location.pathname ? null : link.pathname + link.search + link.hash;
};

// Asks before a menu link, the browser Back button or a tab close throws away a live game.
export const LeaveGameGuard: React.FC<LeaveGameGuardProps> = ({ active, message, onPrompt, onStay }) => {
  const router = useRouter();
  const [pending, setPending] = useState<string | typeof BACK | null>(null);
  const lastFocus = useRef<HTMLElement | null>(null);
  const latest = useRef({ active, onPrompt });
  latest.current = { active, onPrompt };

  // Back can't be cancelled, so an extra history entry for this same page absorbs the first press
  const hasBackEntry = useRef(false);
  const addBackEntry = useCallback(() => {
    if (!window.history.state?.leaveGuard) {
      window.history.pushState({ ...window.history.state, leaveGuard: true }, '');
    }
    hasBackEntry.current = true;
  }, []);

  const ask = useCallback((target: string | typeof BACK) => {
    lastFocus.current = document.activeElement as HTMLElement | null;
    setPending(target);
    latest.current.onPrompt?.();
  }, []);

  useEffect(() => {
    const onPopState = (e: PopStateEvent) => {
      if (e.state?.leaveGuard) {
        hasBackEntry.current = true;
        return;
      }
      if (!hasBackEntry.current) return;
      hasBackEntry.current = false;
      if (latest.current.active) ask(BACK);
      else window.history.back(); // nothing to lose: let the press do what the player expected
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [ask]);

  useEffect(() => {
    if (!active) return;
    addBackEntry();

    // Keep focus in the game's input when a guarded link is pressed
    const onMouseDown = (e: MouseEvent) => {
      if (getLeavingHref(e)) e.preventDefault();
    };
    const onClick = (e: MouseEvent) => {
      const href = getLeavingHref(e);
      if (!href) return;
      e.preventDefault();
      e.stopPropagation();
      ask(href);
    };
    const onBeforeUnload = (e: BeforeUnloadEvent) => e.preventDefault();

    window.addEventListener('mousedown', onMouseDown, true);
    window.addEventListener('click', onClick, true);
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => {
      window.removeEventListener('mousedown', onMouseDown, true);
      window.removeEventListener('click', onClick, true);
      window.removeEventListener('beforeunload', onBeforeUnload);
    };
  }, [active, addBackEntry, ask]);

  if (pending === null) return null;

  const stay = () => {
    if (pending === BACK) addBackEntry();
    setPending(null);
    onStay?.();
    setTimeout(() => lastFocus.current?.focus(), 50);
  };

  const leave = () => {
    setPending(null);
    if (pending === BACK) window.history.back();
    else router.push(pending);
  };

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="leave-game-title"
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.preventDefault();
            stay();
          }
        }}
        className="w-full max-w-sm bg-slate-950 border-2 border-amber-400 rounded-2xl p-6 text-center font-mono shadow-retro"
      >
        <h2 id="leave-game-title" className="text-xl font-black text-amber-400 uppercase tracking-wider">
          Leave this game?
        </h2>
        <p className="text-xs text-slate-300 mt-2 mb-5">{message}</p>
        <div className="grid grid-cols-2 gap-3">
          <button
            autoFocus
            onClick={stay}
            className="py-3 px-3 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 text-xs font-black uppercase border-2 border-black shadow-retro-sm"
          >
            Keep playing
          </button>
          <button
            onClick={leave}
            className="py-3 px-3 rounded-xl bg-rose-950/40 hover:bg-rose-900/60 text-rose-300 text-xs font-bold uppercase border-2 border-rose-900"
          >
            Leave game
          </button>
        </div>
      </div>
    </div>
  );
};
