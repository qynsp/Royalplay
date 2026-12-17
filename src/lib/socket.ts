import { io, type Socket } from 'socket.io-client';
import { getPlayerToken } from './api';

export function connectNamespace(namespace: '/core' | '/bingo' | '/keno' | '/ludo'): Socket | null {
  const token = getPlayerToken();
  if (!token) return null;

  return io(namespace, {
    path: '/socket.io',
    auth: { token },
    transports: ['websocket', 'polling'],
    reconnection: true,
    reconnectionAttempts: 12,
    reconnectionDelay: 1200,
  });
}
