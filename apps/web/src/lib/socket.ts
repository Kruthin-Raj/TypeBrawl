import { io, Socket } from 'socket.io-client';
import { ClientToServerEvents, ServerToClientEvents } from '@typefest/shared';

// How long to wait for a reply before telling the player the server can't be reached
export const SERVER_TIMEOUT_MS = 6000;

let socket: Socket<ServerToClientEvents, ClientToServerEvents> | null = null;

export const getSocket = (): Socket<ServerToClientEvents, ClientToServerEvents> => {
  if (!socket) {
    const url = process.env.NEXT_PUBLIC_SERVER_URL || 'http://localhost:4000';
    socket = io(url, {
      autoConnect: true,
      transports: ['websocket', 'polling']
    });
  }
  // The server closes a connection when its seat is taken over by another tab
  if (!socket.active) socket.connect();
  return socket;
};
