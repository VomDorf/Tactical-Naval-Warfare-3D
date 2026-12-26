import crypto from 'node:crypto';

export interface PlayerSessionRecord {
  playerToken: string;
  participantId: string;
  playerName: string;
  roomCode: string | null;
  updatedAt: number;
}

export class SessionRegistry {
  private readonly byToken = new Map<string, PlayerSessionRecord>();
  private readonly tokenByParticipant = new Map<string, string>();

  public resolveOrCreate(rawToken: string | undefined, rawName: string | undefined): PlayerSessionRecord {
    const token =
      rawToken && rawToken.trim().length >= 8 ? rawToken.trim().slice(0, 128) : crypto.randomUUID();
    const cleanName = SessionRegistry.sanitizeName(rawName);

    const existing = this.byToken.get(token);
    if (existing) {
      if (rawName && rawName.trim().length > 0) {
        existing.playerName = cleanName;
      }
      existing.updatedAt = Date.now();
      return existing;
    }

    const participantId = `p_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;
    const created: PlayerSessionRecord = {
      playerToken: token,
      participantId,
      playerName: cleanName,
      roomCode: null,
      updatedAt: Date.now()
    };
    this.byToken.set(token, created);
    this.tokenByParticipant.set(participantId, token);
    return created;
  }

  public getByToken(token: string): PlayerSessionRecord | undefined {
    return this.byToken.get(token);
  }

  public getByParticipantId(participantId: string): PlayerSessionRecord | undefined {
    const token = this.tokenByParticipant.get(participantId);
    return token ? this.byToken.get(token) : undefined;
  }

  public bindRoom(participantId: string, roomCode: string | null): void {
    const record = this.getByParticipantId(participantId);
    if (record) {
      record.roomCode = roomCode;
      record.updatedAt = Date.now();
    }
  }

  public updateName(participantId: string, rawName: string): string {
    const clean = SessionRegistry.sanitizeName(rawName);
    const record = this.getByParticipantId(participantId);
    if (record) {
      record.playerName = clean;
      record.updatedAt = Date.now();
    }
    return clean;
  }

  public static sanitizeName(raw: string | undefined): string {
    const trimmed = (raw ?? '').trim().replace(/\s+/g, ' ').slice(0, 20);
    return trimmed.length >= 2 ? trimmed : `Kommandant-${Math.floor(100 + Math.random() * 900)}`;
  }
}
