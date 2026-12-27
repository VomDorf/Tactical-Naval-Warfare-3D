import { useState } from 'react';
import { BattleView } from './components/battle/BattleView.js';
import { LeaderboardModal } from './components/common/LeaderboardModal.js';
import { CicShell } from './components/layout/CicShell.js';
import { LobbyBrowser } from './components/lobby/LobbyBrowser.js';
import { RoomStaging } from './components/lobby/RoomStaging.js';
import { PlacementView } from './components/placement/PlacementView.js';
import { useGameStore } from './state/useGameStore.js';
import { ArenaThemeProvider } from './themes/arenaThemes.js';
import { VisualEffectsProvider } from './themes/visualEffects.js';

export function App() {
  const store = useGameStore();
  const { roomState } = store;
  const [leaderboardOpen, setLeaderboardOpen] = useState(false);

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
