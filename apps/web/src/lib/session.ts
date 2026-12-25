const KEY = 'typefest_session';

// A private token for this browser tab. The server uses it to give a player their own
// seat and score back after a refresh, so never show it or share it with other players.
export const getSessionId = (): string => {
  let id = sessionStorage.getItem(KEY);
  if (!id) {
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    id = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
    sessionStorage.setItem(KEY, id);
  }
  return id;
};
