import { useCallback, useEffect, useRef, useState } from 'react';
import { BattleView } from './components/battle/BattleView.js';
import { LeaderboardModal } from './components/common/LeaderboardModal.js';
import { CicShell } from './components/layout/CicShell.js';
import { LobbyBrowser } from './components/lobby/LobbyBrowser.js';
import { RoomStaging } from './components/lobby/RoomStaging.js';
import { PlacementView } from './components/placement/PlacementView.js';
import { useI18n } from './i18n/LanguageContext.js';
import {
  clearInviteHashFromUrl,
  parseInviteHash,
  type PendingInvite
} from './network/inviteLink.js';
import { hasStoredPlayerName } from './network/sessionToken.js';
import { useGameStore } from './state/useGameStore.js';
import { ArenaThemeProvider } from './themes/arenaThemes.js';
import { VisualEffectsProvider } from './themes/visualEffects.js';

export function App() {
  const { t } = useI18n();
  const store = useGameStore();
  const { roomState } = store;
  const [leaderboardOpen, setLeaderboardOpen] = useState(false);

  // One-click lobby invite link parsing (#join=CODE&pw=PASS)
  const [pendingInvite, setPendingInvite] = useState<PendingInvite | null>(() =>
    parseInviteHash(window.location.hash)
  );
  const [hadSavedNameOnMount] = useState<boolean>(() => hasStoredPlayerName());
  const [prefilledJoinCode, setPrefilledJoinCode] = useState<string | null>(null);
  const autoJoinAttemptedRef = useRef(false);

  // Immediately strip `#join=...&pw=...` from the browser address bar so the password is not left visible
  useEffect(() => {
    if (window.location.hash && window.location.hash.includes('join=')) {
      clearInviteHashFromUrl();
    }
  }, []);

  // If the user is already in a room (e.g. session reconnect), dismiss any stale pending invite
  useEffect(() => {
    if (pendingInvite && roomState) {
      setPendingInvite(null);
    }
  }, [pendingInvite, roomState]);

  const executeInviteJoin = useCallback(
    async (invite: PendingInvite) => {
      const res = await store.joinRoom({
        roomCode: invite.roomCode,
        ...(invite.password ? { password: invite.password } : {})
      });
      setPendingInvite(null);
      if (!res.ok && res.code === 'WRONG_PASSWORD') {
        setPrefilledJoinCode(invite.roomCode);
        store.pushNotice('error', t('invite.wrongPassword'));
      }
      return res;
    },
    [store, t]
  );

  // Returning players with a saved name join automatically once the socket connects
  useEffect(() => {
    if (
      !pendingInvite ||
      !hadSavedNameOnMount ||
      !store.connected ||
      roomState ||
      autoJoinAttemptedRef.current
    ) {
      return;
    }
    autoJoinAttemptedRef.current = true;
    void executeInviteJoin(pendingInvite);
  }, [pendingInvite, hadSavedNameOnMount, store.connected, roomState, executeInviteJoin]);

  const clearPrefilledJoinCode = useCallback(() => {
    setPrefilledJoinCode(null);
  }, []);

  return (
    <VisualEffectsProvider>
      <ArenaThemeProvider syncedThemeId={roomState?.modeConfig.arenaTheme ?? null}>
      <CicShell
        connected={store.connected}
        roomCode={roomState?.roomCode ?? null}
        phase={roomState?.phase ?? null}
        viewerRole={roomState?.viewerRole ?? null}
        notices={store.notices}
        onLeaveRoom={roomState ? store.leaveRoom : undefined}
      >
      {!roomState && (
        <LobbyBrowser
          playerName={store.playerName}
          onChangePlayerName={store.setPlayerName}
          publicRooms={store.publicRooms}
          busy={store.busyAction}
          pendingInvite={pendingInvite && !hadSavedNameOnMount ? pendingInvite : null}
          prefilledJoinCode={prefilledJoinCode}
          onClearPrefilledJoinCode={clearPrefilledJoinCode}
          onCancelInvite={() => setPendingInvite(null)}
          onJoinFromInvite={executeInviteJoin}
          onRefresh={store.refreshLobby}
          onCreateRoom={store.createRoom}
          onJoinRoom={store.joinRoom}
          onOpenLeaderboard={() => setLeaderboardOpen(true)}
        />
      )}

      {roomState?.phase === 'LOBBY' && (
        <RoomStaging
          room={roomState}
          chatMessages={store.chatMessages}
          onSendChatMessage={store.sendChatMessage}
          onSetReady={store.setReady}
          onSelectCommander={store.selectCommander}
          onUpdateConfig={store.updateLobbyConfig}
          onSetTeam={store.setTeam}
          onSwitchRole={store.switchRole}
          onAddBot={store.addBot}
          onRemoveBot={store.removeBot}
          onStartMatch={store.startMatch}
          onOpenLeaderboard={() => setLeaderboardOpen(true)}
        />
      )}

      {roomState?.phase === 'PLACEMENT' && (
        <PlacementView
          room={roomState}
          busy={store.busyAction}
          onLockPlacement={store.lockPlacement}
          onUnlockPlacement={store.unlockPlacement}
        />
      )}

      {(roomState?.phase === 'BATTLE' || roomState?.phase === 'FINISHED') && (
        <BattleView
          room={roomState}
          serverClockOffsetMs={store.serverClockOffsetMs}
          lastEvent={store.lastBattleEvent}
          battleEvents={store.battleEvents}
          mapPings={store.mapPings}
          chatMessages={store.chatMessages}
          onFireShot={store.fireShot}
          onUseAbility={store.useAbility}
          onSendMapPing={store.sendMapPing}
          onSendChatMessage={store.sendChatMessage}
          onVoteRematch={store.voteRematch}
          onReturnToLobby={store.returnToLobby}
          onLeaveRoom={store.leaveRoom}
          onEnemyGateChange={store.setEnemyPresentationGate}
        />
      )}

      <LeaderboardModal
        open={leaderboardOpen}
        playerName={store.playerName}
        onClose={() => setLeaderboardOpen(false)}
      />
      </CicShell>
    </ArenaThemeProvider>
    </VisualEffectsProvider>
  );
}
