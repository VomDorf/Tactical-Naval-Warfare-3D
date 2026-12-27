import type { ClientToServerEvents, ServerToClientEvents } from '@schiffe/shared';
import { io, type Socket } from 'socket.io-client';
import { getSocketIoPath } from '../config/runtimeConfig.js';
import { getOrCreatePlayerToken, getStoredPlayerName } from './sessionToken.js';

export type TypedClientSocket = Socket<ServerToClientEvents, ClientToServerEvents>;

let sharedSocket: TypedClientSocket | null = null;

export function getSocketClient(): TypedClientSocket {
  if (!sharedSocket) {
    sharedSocket = io({
      path: getSocketIoPath(),
      autoConnect: true,
      reconnection: true,
      reconnectionAttempts: Infinity,
      reconnectionDelay: 500,
      reconnectionDelayMax: 4000,
      auth: {
        playerToken: getOrCreatePlayerToken(),
        playerName: getStoredPlayerName()
      }
    });
  }
  return sharedSocket;
}

export function updateSocketAuthName(playerName: string): void {
  const socket = getSocketClient();
  socket.auth = {
    playerToken: getOrCreatePlayerToken(),
    playerName
  };
}

export function reconnectSocketWithToken(playerName?: string): void {
  const socket = getSocketClient();
  socket.auth = {
    playerToken: getOrCreatePlayerToken(),
    playerName: playerName ?? getStoredPlayerName()
  };
  if (socket.connected) {
    socket.disconnect();
  }
  socket.connect();
}
