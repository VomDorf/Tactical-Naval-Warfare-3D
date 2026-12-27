import type { Coord } from './common.js';
import type { CommanderId, TeamId } from './extensions.js';
import type { ParticipantRole } from './room.js';

export type MapPingKind = 'attack' | 'defend' | 'danger' | 'intel' | 'assist';

export interface MapPingDto {
  id: string;
  senderId: string;
  senderName: string;
  teamId: TeamId | null;
  boardOwnerId: string;
  coord: Coord;
  kind: MapPingKind;
  createdAtMs: number;
  expiresAtMs: number;
}

export type ChatScope = 'all' | 'team';

export interface ChatSendPayload {
  text: string;
  scope?: ChatScope;
}

export interface ChatMessageDto {
  id: string;
  senderId: string;
  senderName: string;
  senderRole: ParticipantRole;
  senderIsBot?: boolean;
  commanderId: CommanderId | null;
  accentColor: string;
  teamId: TeamId | null;
  scope: ChatScope;
  text: string;
  timestamp: number;
}
