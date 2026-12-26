import type { Server as HttpServer } from 'node:http';
import type {
  ClientToServerEvents,
  InterServerEvents,
  ServerToClientEvents,
  SocketData
} from '@schiffe/shared';
import { Server as SocketIOServer, type Socket } from 'socket.io';
import type { ServerConfig } from '../config.js';
import type { RoomManager } from '../rooms/RoomManager.js';

type TypedIOServer = SocketIOServer<
  ClientToServerEvents,
  ServerToClientEvents,
  InterServerEvents,
  SocketData
>;

type TypedSocket = Socket<
  ClientToServerEvents,
  ServerToClientEvents,
  InterServerEvents,
  SocketData
>;

const LOBBY_BROWSERS_ROOM = '__lobby_browsers__';
const roomChannel = (roomCode: string): string => `room:${roomCode}`;

export function attachSocketServer(
  httpServer: HttpServer,
  config: ServerConfig,
  roomManager: RoomManager
): TypedIOServer {
  const socketPath =
    config.basePath === '/' ? '/socket.io' : `${config.basePath}/socket.io`;

  const io: TypedIOServer = new SocketIOServer(httpServer, {
    path: socketPath,
    cors: {
      origin: true,
      credentials: true
    },
    pingInterval: 25_000,
    pingTimeout: 20_000
  });

  roomManager.setHooks({
    sendStateToSocket(socketId, state) {
      io.to(socketId).emit('room:state', state);
    },
    sendEventToSocket(socketId, event) {
      io.to(socketId).emit('battle:event', event);
    },
    sendPingToSocket(socketId, ping) {
      io.to(socketId).emit('comms:ping', ping);
    },
    sendChatMessageToSocket(socketId, message) {
      io.to(socketId).emit('chat:message', message);
    },
    broadcastEventToRoom(roomCode, event) {
      io.to(roomChannel(roomCode)).emit('battle:event', event);
    },
    broadcastNoticeToRoom(roomCode, notice) {
      io.to(roomChannel(roomCode)).emit('room:notice', notice);
    },
    broadcastLobbyList(rooms) {
      io.to(LOBBY_BROWSERS_ROOM).emit('lobby:updated', rooms);
    }
  });

  io.use((socket, next) => {
    const auth = socket.handshake.auth as Record<string, unknown> | undefined;
    const rawToken = typeof auth?.playerToken === 'string' ? auth.playerToken : undefined;
    const rawName = typeof auth?.playerName === 'string' ? auth.playerName : undefined;

    const session = roomManager.sessions.resolveOrCreate(rawToken, rawName);
    socket.data.playerToken = session.playerToken;
    socket.data.participantId = session.participantId;
    socket.data.playerName = session.playerName;
    next();
  });

  io.on('connection', (socket: TypedSocket) => {
    const { playerToken, participantId } = socket.data;
    const reconnectInfo = roomManager.tryReconnectSession(
      playerToken,
      socket.data.playerName,
      socket.id
    );

    if (reconnectInfo.reconnectedRoom) {
      const code = reconnectInfo.reconnectedRoom.roomCode;
      void socket.join(roomChannel(code));
      socket.emit('session:welcome', {
        participantId,
        reconnectedRoomCode: code
      });
      socket.emit(
        'room:state',
        reconnectInfo.reconnectedRoom.getSanitizedStateFor(participantId)
      );
    } else {
      void socket.join(LOBBY_BROWSERS_ROOM);
      socket.emit('session:welcome', {
        participantId,
        reconnectedRoomCode: null
      });
      socket.emit('lobby:updated', roomManager.listPublicRooms());
    }

    const switchSocketToRoom = (newRoomCode: string | null): void => {
      for (const joined of socket.rooms) {
        if (joined !== socket.id) {
          void socket.leave(joined);
        }
      }
      if (newRoomCode) {
        void socket.join(roomChannel(newRoomCode));
      } else {
        void socket.join(LOBBY_BROWSERS_ROOM);
      }
    };

    socket.on('lobby:list', (ack) => {
      if (typeof ack === 'function') {
        ack({ ok: true, data: roomManager.listPublicRooms() });
      }
    });

    socket.on('room:create', (payload, ack) => {
      if (typeof ack !== 'function') return;
      if (!payload || typeof payload !== 'object') {
        ack({ ok: false, code: 'INVALID_PAYLOAD', message: 'Ungültige Raum-Parameter.' });
        return;
      }

      switchSocketToRoom(null);
      const res = roomManager.createRoom({
        participantId,
        playerToken,
        socketId: socket.id,
        options: payload
      });

      if (res.ok) {
        switchSocketToRoom(res.data.roomCode);
        const room = roomManager.getRoom(res.data.roomCode);
        if (room) {
          socket.emit('room:state', room.getSanitizedStateFor(participantId));
        }
      }
      ack(res);
    });

    socket.on('room:join', (payload, ack) => {
      if (typeof ack !== 'function') return;
      if (!payload || typeof payload.roomCode !== 'string') {
        ack({ ok: false, code: 'INVALID_PAYLOAD', message: 'Bitte gültigen Raumcode angeben.' });
        return;
      }

      const res = roomManager.joinRoom({
        participantId,
        playerToken,
        socketId: socket.id,
        options: payload
      });

      if (res.ok) {
        switchSocketToRoom(res.data.roomCode);
        const room = roomManager.getRoom(res.data.roomCode);
        if (room) {
          socket.emit('room:state', room.getSanitizedStateFor(participantId));
        }
      }
      ack(res);
    });

    socket.on('room:leave', (ack) => {
      const room = roomManager.getRoomForParticipant(participantId);
      if (room) {
        room.leaveRoom(participantId);
      }
      switchSocketToRoom(null);
      socket.emit('lobby:updated', roomManager.listPublicRooms());
      if (typeof ack === 'function') {
        ack({ ok: true, data: undefined });
      }
    });

    socket.on('lobby:updateConfig', (payload, ack) => {
      if (typeof ack !== 'function') return;
      const room = roomManager.getRoomForParticipant(participantId);
      if (!room) {
        ack({ ok: false, code: 'ROOM_NOT_FOUND', message: 'Kein aktiver Raum.' });
        return;
      }
      ack(room.updateLobbyConfig(participantId, payload ?? {}));
    });

    socket.on('lobby:ready', (payload, ack) => {
      if (typeof ack !== 'function') return;
      const room = roomManager.getRoomForParticipant(participantId);
      if (!room) {
        ack({ ok: false, code: 'ROOM_NOT_FOUND', message: 'Kein aktiver Raum.' });
        return;
      }
      ack(room.setPlayerReady(participantId, Boolean(payload?.ready)));
    });

    socket.on('lobby:selectCommander', (payload, ack) => {
      if (typeof ack !== 'function') return;
      const room = roomManager.getRoomForParticipant(participantId);
      if (!room) {
        ack({ ok: false, code: 'ROOM_NOT_FOUND', message: 'Kein aktiver Raum.' });
        return;
      }
      ack(room.selectCommander(participantId, String(payload?.commanderId ?? '')));
    });

    socket.on('lobby:setTeam', (payload, ack) => {
      if (typeof ack !== 'function') return;
      const room = roomManager.getRoomForParticipant(participantId);
      if (!room) {
        ack({ ok: false, code: 'ROOM_NOT_FOUND', message: 'Kein aktiver Raum.' });
        return;
      }
      ack(room.setTeam(participantId, payload?.teamId, payload?.targetPlayerId));
    });

    socket.on('lobby:switchRole', (payload, ack) => {
      if (typeof ack !== 'function') return;
      const room = roomManager.getRoomForParticipant(participantId);
      if (!room) {
        ack({ ok: false, code: 'ROOM_NOT_FOUND', message: 'Kein aktiver Raum.' });
        return;
      }
      ack(room.switchRole(participantId, payload?.role));
    });

    socket.on('lobby:addBot', (payloadOrAck, maybeAck) => {
      const ack = typeof payloadOrAck === 'function' ? payloadOrAck : maybeAck;
      const payload = typeof payloadOrAck === 'function' ? undefined : payloadOrAck;
      if (typeof ack !== 'function') return;
      const room = roomManager.getRoomForParticipant(participantId);
      if (!room) {
        ack({ ok: false, code: 'ROOM_NOT_FOUND', message: 'Kein aktiver Raum.' });
        return;
      }
      ack(room.addBot(participantId, payload));
    });

    socket.on('lobby:removeBot', (payload, ack) => {
      if (typeof ack !== 'function') return;
      const room = roomManager.getRoomForParticipant(participantId);
      if (!room) {
        ack({ ok: false, code: 'ROOM_NOT_FOUND', message: 'Kein aktiver Raum.' });
        return;
      }
      ack(room.removeBot(participantId, String(payload?.botId ?? '')));
    });

    socket.on('lobby:start', (ack) => {
      if (typeof ack !== 'function') return;
      const room = roomManager.getRoomForParticipant(participantId);
      if (!room) {
        ack({ ok: false, code: 'ROOM_NOT_FOUND', message: 'Kein aktiver Raum.' });
        return;
      }
      ack(room.startMatchFromLobby(participantId));
    });

    socket.on('placement:lock', (payload, ack) => {
      if (typeof ack !== 'function') return;
      const room = roomManager.getRoomForParticipant(participantId);
      if (!room) {
        ack({ ok: false, code: 'ROOM_NOT_FOUND', message: 'Kein aktiver Raum.' });
        return;
      }
      ack(
        room.lockPlacement(
          participantId,
          Array.isArray(payload?.ships) ? payload.ships : [],
          payload?.decoyCoord ?? null
        )
      );
    });

    socket.on('placement:unlock', (ack) => {
      if (typeof ack !== 'function') return;
      const room = roomManager.getRoomForParticipant(participantId);
      if (!room) {
        ack({ ok: false, code: 'ROOM_NOT_FOUND', message: 'Kein aktiver Raum.' });
        return;
      }
      ack(room.unlockPlacement(participantId));
    });

    socket.on('battle:fire', (payload, ack) => {
      if (typeof ack !== 'function') return;
      const room = roomManager.getRoomForParticipant(participantId);
      if (!room) {
        ack({ ok: false, code: 'ROOM_NOT_FOUND', message: 'Kein aktiver Raum.' });
        return;
      }
      ack(
        room.fireShot(
          participantId,
          String(payload?.targetPlayerId ?? ''),
          payload?.coord
        )
      );
    });

    socket.on('battle:ability', (payload, ack) => {
      if (typeof ack !== 'function') return;
      const room = roomManager.getRoomForParticipant(participantId);
      if (!room) {
        ack({ ok: false, code: 'ROOM_NOT_FOUND', message: 'Kein aktiver Raum.' });
        return;
      }
      ack(room.useAbility(participantId, payload ?? {}));
    });

    socket.on('comms:ping', (payload, ack) => {
      if (typeof ack !== 'function') return;
      const room = roomManager.getRoomForParticipant(participantId);
      if (!room) {
        ack({ ok: false, code: 'ROOM_NOT_FOUND', message: 'Kein aktiver Raum.' });
        return;
      }
      ack(room.sendMapPing(participantId, payload));
    });

    socket.on('chat:send', (payload, ack) => {
      if (typeof ack !== 'function') return;
      const room = roomManager.getRoomForParticipant(participantId);
      if (!room) {
        ack({ ok: false, code: 'ROOM_NOT_FOUND', message: 'Kein aktiver Raum.' });
        return;
      }
      ack(room.sendChatMessage(participantId, payload));
    });

    socket.on('room:rematch', (ack) => {
      if (typeof ack !== 'function') return;
      const room = roomManager.getRoomForParticipant(participantId);
      if (!room) {
        ack({ ok: false, code: 'ROOM_NOT_FOUND', message: 'Kein aktiver Raum.' });
        return;
      }
      ack(room.voteRematch(participantId));
    });

    socket.on('room:returnToLobby', (ack) => {
      if (typeof ack !== 'function') return;
      const room = roomManager.getRoomForParticipant(participantId);
      if (!room) {
        ack({ ok: false, code: 'ROOM_NOT_FOUND', message: 'Kein aktiver Raum.' });
        return;
      }
      ack(room.returnToLobby(participantId));
    });

    socket.on('disconnect', () => {
      const room = roomManager.getRoomForParticipant(participantId);
      if (room) {
        room.handleSocketDisconnect(participantId, socket.id);
      }
    });
  });

  return io;
}
