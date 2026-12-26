import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  CHAT_MAX_LENGTH,
  type BattleLogEntry,
  type ChatMessageDto,
  type ChatScope
} from '@schiffe/shared';
import { soundEngine } from '../../audio/index.js';

export interface CombatLogProps {
  entries?: ReadonlyArray<BattleLogEntry>;
  chatMessages: ReadonlyArray<ChatMessageDto>;
  teamsEnabled: boolean;
  canSendChat: boolean;
  onSendChatMessage: (text: string, scope?: ChatScope) => Promise<boolean>;
  /** 'overlay' floats sleekly in the battle corner; 'docked' sits inline in the lobby. */
  variant?: 'overlay' | 'docked';
  /** Start collapsed in battle so the 3D ocean stays unobstructed. */
  defaultCollapsed?: boolean;
}

function formatChatTime(timestamp: number): string {
  const d = new Date(timestamp);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

export function CombatLog({
  entries = [],
  chatMessages,
  teamsEnabled,
  canSendChat,
  onSendChatMessage,
  variant = 'overlay',
  defaultCollapsed = true
}: CombatLogProps) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const hasBattleLog = entries.length > 0 || variant === 'overlay';

  const [collapsed, setCollapsed] = useState<boolean>(variant === 'overlay' ? defaultCollapsed : false);
  const [activeTab, setActiveTab] = useState<'chat' | 'log'>('chat');
  const [chatScope, setChatScope] = useState<ChatScope>(teamsEnabled ? 'team' : 'all');
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);

  // Track unread chat messages while collapsed
  const seenChatCountRef = useRef<number>(chatMessages.length);
  const [unreadCount, setUnreadCount] = useState<number>(0);

  useEffect(() => {
    if (!collapsed && activeTab === 'chat') {
      seenChatCountRef.current = chatMessages.length;
      setUnreadCount(0);
    } else if (chatMessages.length > seenChatCountRef.current) {
      setUnreadCount(chatMessages.length - seenChatCountRef.current);
    }
  }, [chatMessages.length, collapsed, activeTab]);

  useEffect(() => {
    if (collapsed) return;
    const el = scrollRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [entries.length, chatMessages.length, activeTab, collapsed]);

  useEffect(() => {
    if (!teamsEnabled && chatScope === 'team') {
      setChatScope('all');
    }
  }, [teamsEnabled, chatScope]);

  const handleOpen = () => {
    soundEngine.uiClick();
    setCollapsed(false);
    setActiveTab('chat');
    seenChatCountRef.current = chatMessages.length;
    setUnreadCount(0);
    window.setTimeout(() => inputRef.current?.focus(), 40);
  };

  const handleClose = () => {
    soundEngine.uiClick();
    setCollapsed(true);
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = draft.trim();
    if (!trimmed || sending || !canSendChat) return;
    setSending(true);
    const ok = await onSendChatMessage(trimmed, teamsEnabled ? chatScope : 'all');
    setSending(false);
    if (ok) {
      setDraft('');
      setActiveTab('chat');
      seenChatCountRef.current = chatMessages.length + 1;
      setUnreadCount(0);
    }
  };

  if (variant === 'overlay' && collapsed) {
    return (
      <div className="chat-overlay-anchor">
        <button
          type="button"
          className={`chat-fab-btn ${unreadCount > 0 ? 'has-unread' : ''}`}
          onClick={handleOpen}
          title="Chat & Gefechtslog öffnen"
        >
          <span className="chat-fab-label">Chat</span>
          {unreadCount > 0 && (
            <span className="chat-unread-badge">{unreadCount > 9 ? '9+' : unreadCount}</span>
          )}
        </button>
      </div>
    );
  }

  return (
    <section
      className={
        variant === 'overlay' ? 'chat-overlay-drawer' : 'naval-panel lobby-chat-panel'
      }
    >
      <div className="chat-panel-head">
        <div className="chat-tabs">
          <button
            type="button"
            className={`chat-tab-btn ${activeTab === 'chat' ? 'is-active' : ''}`}
            onClick={() => {
              soundEngine.uiClick();
              setActiveTab('chat');
              seenChatCountRef.current = chatMessages.length;
              setUnreadCount(0);
            }}
          >
            Chat ({chatMessages.length})
          </button>
          {hasBattleLog && (
            <button
              type="button"
              className={`chat-tab-btn ${activeTab === 'log' ? 'is-active' : ''}`}
              onClick={() => {
                soundEngine.uiClick();
                setActiveTab('log');
              }}
            >
              Gefechtslog ({entries.length})
            </button>
          )}
        </div>

        {variant === 'overlay' && (
          <button
            type="button"
            className="chat-collapse-btn"
            onClick={handleClose}
            aria-label="Chat einklappen"
            title="Einklappen"
          >
            −
          </button>
        )}
      </div>

      <div ref={scrollRef} className="chat-feed">
        {activeTab === 'chat' ? (
          chatMessages.length === 0 ? (
            <div className="chat-empty">Noch keine Nachrichten im Raum.</div>
          ) : (
            chatMessages.map((msg) => (
              <div key={msg.id} className={`chat-line scope-${msg.scope}`}>
                <span className="chat-time">
                  {formatChatTime(msg.timestamp)}
                  {msg.scope === 'team' ? ' · Team' : ''}
                </span>
                <span className="chat-body">
                  <strong style={{ color: msg.accentColor }}>{msg.senderName}</strong>
                  {msg.senderRole === 'spectator' ? ' (Zuschauer)' : ''}: {msg.text}
                </span>
              </div>
            ))
          )
        ) : entries.length === 0 ? (
          <div className="chat-empty">Noch keine Gefechtseinträge.</div>
        ) : (
          entries.map((entry) => (
            <div
              key={entry.id}
              className={`log-entry kind-${entry.kind} ${entry.result ? `res-${entry.result}` : ''}`}
            >
              <span className="log-turn">Z{String(entry.turn).padStart(2, '0')}</span>
              <span className="log-text">{entry.message}</span>
            </div>
          ))
        )}
      </div>

      {canSendChat && (
        <form className="chat-composer" onSubmit={handleSubmit}>
          {teamsEnabled && (
            <div className="chat-scope-switch" role="group" aria-label="Chat-Empfänger">
              <button
                type="button"
                className={`scope-btn ${chatScope === 'all' ? 'is-active' : ''}`}
                onClick={() => setChatScope('all')}
              >
                Alle
              </button>
              <button
                type="button"
                className={`scope-btn ${chatScope === 'team' ? 'is-active' : ''}`}
                onClick={() => setChatScope('team')}
              >
                Team
              </button>
            </div>
          )}
          <input
            ref={inputRef}
            type="text"
            className="chat-input"
            value={draft}
            maxLength={CHAT_MAX_LENGTH}
            placeholder={
              teamsEnabled && chatScope === 'team'
                ? 'An Team schreiben...'
                : 'Nachricht schreiben...'
            }
            onChange={(e) => setDraft(e.target.value)}
          />
          <button
            type="submit"
            className="chat-send-btn"
            disabled={sending || draft.trim().length === 0}
          >
            Senden
          </button>
        </form>
      )}
    </section>
  );
}
