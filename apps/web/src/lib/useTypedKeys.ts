import React, { useRef } from 'react';
import { flushSync } from 'react-dom';

// Props for a game's hidden typing input. Real keyboards are read key by key. Phone keyboards
// often report "Unidentified" keys, so for those the change in the input's text is used instead.
// onKey receives one character, 'Backspace' or 'Enter' at a time.
export const useTypedKeys = (onKey: (key: string) => void) => {
  const latest = useRef(onKey);
  latest.current = onKey;
  const lastText = useRef('');

  return {
    type: 'text',
    autoComplete: 'off',
    autoCorrect: 'off',
    autoCapitalize: 'none',
    spellCheck: false,
    'aria-label': 'Type here to play',
    onKeyDown: (e: React.KeyboardEvent<HTMLInputElement>) => {
      if (e.nativeEvent.isComposing || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key.length !== 1 && e.key !== 'Backspace' && e.key !== 'Enter') return;
      e.preventDefault(); // handled here, so it must not also arrive through onInput
      latest.current(e.key);
    },
    onInput: (e: React.FormEvent<HTMLInputElement>) => {
      const before = lastText.current;
      const after = e.currentTarget.value;
      lastText.current = after;

      let same = 0;
      while (same < before.length && before[same] === after[same]) same++;
      const keys = [...Array(before.length - same).fill('Backspace'), ...after.slice(same)];
      // A swipe or suggestion can add a whole word at once: apply it one key at a time
      keys.forEach((key) => flushSync(() => latest.current(key)));
    }
  };
};
