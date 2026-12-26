import { useEffect, useId, useState } from 'react';
import { COMMANDER_BY_ID, type CommanderId } from '@schiffe/shared';
import { useI18n } from '../../i18n/LanguageContext.js';
import type { TranslationKey } from '../../i18n/index.js';

export interface CommanderPortraitProps {
  commanderId: CommanderId;
  size?: 'xs' | 'sm' | 'md' | 'lg';
  active?: boolean;
  eliminated?: boolean;
  className?: string;
}

const SIZE_PX: Record<NonNullable<CommanderPortraitProps['size']>, number> = {
  xs: 36,
  sm: 48,
  md: 68,
  lg: 92
};

export function CommanderPortrait({
  commanderId,
  size = 'md',
  active = false,
  eliminated = false,
  className = ''
}: CommanderPortraitProps) {
  const { t } = useI18n();
  const uid = useId().replace(/:/g, '');
  const [imgFailed, setImgFailed] = useState(false);
  const meta = COMMANDER_BY_ID[commanderId];
  const localizedName = meta ? t(`cmd.${commanderId}.name` as TranslationKey) : commanderId;
  const accent = meta?.accentColor ?? '#38bdf8';
  const px = SIZE_PX[size];
  const portraitSrc = `${import.meta.env.BASE_URL}portraits/${commanderId}.jpeg`;

  useEffect(() => {
    setImgFailed(false);
  }, [commanderId]);

  return (
    <div
      className={`cmd-portrait size-${size} ${active ? 'is-active' : ''} ${eliminated ? 'is-eliminated' : ''} ${className}`}
      style={{
        width: px,
        height: px,
        borderColor: accent,
        boxShadow: active
          ? `0 0 14px ${accent}88, 0 4px 14px rgba(0, 0, 0, 0.55)`
          : undefined
      }}
      title={meta ? `${localizedName} (${meta.codename})` : commanderId}
    >
      {!imgFailed ? (
        <img
          src={portraitSrc}
          alt={meta ? `${localizedName} (${meta.codename})` : commanderId}
          width={px}
          height={px}
          className="cmd-portrait-img object-cover object-top"
          draggable={false}
          onError={() => setImgFailed(true)}
        />
      ) : (
        <svg
          viewBox="0 0 100 100"
          width={px}
          height={px}
          className="cmd-portrait-svg"
          aria-hidden="true"
        >
        <defs>
          <radialGradient id={`bg-${uid}`} cx="25%" cy="22%" r="82%">
            <stop offset="0%" stopColor={accent} stopOpacity="0.42" />
            <stop offset="48%" stopColor="#122033" stopOpacity="0.96" />
            <stop offset="100%" stopColor="#070d16" stopOpacity="1" />
          </radialGradient>

          <linearGradient id={`rim-${uid}`} x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#ffffff" stopOpacity="0.95" />
            <stop offset="38%" stopColor={accent} stopOpacity="0.95" />
            <stop offset="100%" stopColor={accent} stopOpacity="0.12" />
          </linearGradient>

          <linearGradient id={`sil-${uid}`} x1="15%" y1="5%" x2="85%" y2="95%">
            <stop offset="0%" stopColor="#1e2d40" />
            <stop offset="45%" stopColor="#0f1824" />
            <stop offset="100%" stopColor="#060b12" />
          </linearGradient>

          <pattern
            id={`scan-${uid}`}
            width="4"
            height="4"
            patternUnits="userSpaceOnUse"
          >
            <line x1="0" y1="0" x2="4" y2="0" stroke="rgba(255,255,255,0.06)" strokeWidth="1" />
          </pattern>
        </defs>

        {/* Dramatic Lit Tactical Background */}
        <rect x="0" y="0" width="100" height="100" fill={`url(#bg-${uid})`} />

        {/* Commander-Specific Tactical Emblem Backdrop */}
        {commanderId === 'ironclad' && (
          <g opacity="0.28" stroke={accent} fill="none" strokeWidth="1.4">
            <polygon points="50,8 84,22 80,62 50,88 20,62 16,22" />
            <polygon points="50,15 76,26 73,58 50,78 27,58 24,26" strokeDasharray="4 3" />
          </g>
        )}

        {commanderId === 'valkyrie' && (
          <g opacity="0.32" stroke={accent} fill="none" strokeWidth="1.2">
            <circle cx="50" cy="48" r="38" strokeDasharray="6 4" />
            <circle cx="50" cy="48" r="26" />
            <line x1="50" y1="10" x2="50" y2="86" opacity="0.45" />
            <line x1="12" y1="48" x2="88" y2="48" opacity="0.45" />
          </g>
        )}

        {commanderId === 'kraken' && (
          <g opacity="0.32" stroke={accent} fill="none" strokeWidth="1.4">
            <circle cx="50" cy="46" r="34" />
            <line x1="50" y1="6" x2="50" y2="24" />
            <line x1="50" y1="68" x2="50" y2="86" />
            <line x1="10" y1="46" x2="28" y2="46" />
            <line x1="72" y1="46" x2="90" y2="46" />
          </g>
        )}

        {commanderId === 'mirage' && (
          <g opacity="0.32" stroke={accent} fill="none" strokeWidth="1.3">
            <polygon points="50,10 88,76 12,76" />
            <polygon points="50,24 76,68 24,68" strokeDasharray="3 3" />
          </g>
        )}

        {commanderId === 'aegis' && (
          <g opacity="0.32" stroke={accent} fill="none" strokeWidth="1.3">
            <polygon points="50,10 82,28 82,66 50,84 18,66 18,28" />
            <circle cx="50" cy="47" r="22" strokeDasharray="3 3" />
          </g>
        )}

        {/* High-Contrast Rim-Lit Silhouette Portraits */}
        {commanderId === 'ironclad' && (
          <g>
            {/* Shoulders & Admiral Greatcoat */}
            <path
              d="M10,100 L16,76 C22,68 34,64 42,62 L42,54 L58,54 L58,62 C66,64 78,68 84,76 L90,100 Z"
              fill={`url(#sil-${uid})`}
              stroke={`url(#rim-${uid})`}
              strokeWidth="1.8"
            />
            {/* Epaulettes with 4 Admiral Stars */}
            <path d="M17,74 L33,68 L35,74 L19,80 Z" fill="#0b1320" stroke="#e2b455" strokeWidth="1.2" />
            <path d="M83,74 L67,68 L65,74 L81,80 Z" fill="#0b1320" stroke="#e2b455" strokeWidth="1.2" />
            <circle cx="24" cy="75" r="1.4" fill="#fde047" />
            <circle cx="29" cy="73" r="1.4" fill="#fde047" />
            <circle cx="76" cy="75" r="1.4" fill="#fde047" />
            <circle cx="71" cy="73" r="1.4" fill="#fde047" />
            {/* Head Silhouette */}
            <path
              d="M36,36 C36,49 41,58 50,58 C59,58 64,49 64,36 Z"
              fill={`url(#sil-${uid})`}
              stroke={`url(#rim-${uid})`}
              strokeWidth="1.6"
            />
            {/* Peaked Naval Admiral Cap */}
            <path
              d="M27,31 L34,17 L66,17 L73,31 L65,36 L35,36 Z"
              fill="#0c1522"
              stroke={`url(#rim-${uid})`}
              strokeWidth="1.6"
            />
            <path d="M32,33 Q50,39 68,33 L64,37 Q50,42 36,37 Z" fill="#060a10" />
            {/* Gold Cap Crest */}
            <polygon points="50,21 54,26 50,29 46,26" fill="#f5c45e" />
            {/* Dramatic Jaw Rim Highlight */}
            <path d="M38,40 C39,49 43,55 49,56" fill="none" stroke={accent} strokeWidth="1.6" opacity="0.85" />
          </g>
        )}

        {commanderId === 'valkyrie' && (
          <g>
            {/* Tactical Flight/Bridge Jacket */}
            <path
              d="M12,100 L19,77 C26,69 36,65 43,63 L43,55 L57,55 L57,63 C64,65 74,69 81,77 L88,100 Z"
              fill={`url(#sil-${uid})`}
              stroke={`url(#rim-${uid})`}
              strokeWidth="1.8"
            />
            {/* High Collar & Rank Bars */}
            <path d="M36,64 L50,74 L64,64" fill="none" stroke={accent} strokeWidth="1.6" />
            {/* Swept Hair & Head Silhouette */}
            <path
              d="M34,36 C33,22 42,16 53,17 C64,18 70,27 68,42 C67,50 64,55 60,57 L58,53 C56,57 52,58 49,58 C41,58 36,49 34,36 Z"
              fill={`url(#sil-${uid})`}
              stroke={`url(#rim-${uid})`}
              strokeWidth="1.6"
            />
            {/* Glowing Cyan Tactical Recon Visor */}
            <path
              d="M36,36 L63,34 L61,42 L39,43 Z"
              fill={accent}
              fillOpacity="0.82"
              stroke="#ffffff"
              strokeWidth="1"
            />
            {/* Comms Headset Mic Boom */}
            <path d="M64,39 L67,46 L55,51" fill="none" stroke="#e0f2fe" strokeWidth="1.5" />
            <circle cx="54" cy="51" r="1.8" fill={accent} />
          </g>
        )}

        {commanderId === 'kraken' && (
          <g>
            {/* Heavy Upturned Storm Coat */}
            <path
              d="M8,100 L14,74 L28,60 L38,63 L43,55 L57,55 L62,63 L72,60 L86,74 L92,100 Z"
              fill={`url(#sil-${uid})`}
              stroke={`url(#rim-${uid})`}
              strokeWidth="1.8"
            />
            {/* Crossed Chest Harness */}
            <line x1="25" y1="68" x2="72" y2="96" stroke={accent} strokeWidth="1.5" opacity="0.7" />
            {/* Rugged Head & Storm Cap */}
            <path
              d="M35,34 C35,48 40,58 50,59 C60,58 65,48 65,34 C65,22 58,17 50,17 C42,17 35,22 35,34 Z"
              fill={`url(#sil-${uid})`}
              stroke={`url(#rim-${uid})`}
              strokeWidth="1.6"
            />
            {/* Diagonal Eye-Patch Strap & Glowing Tactical Eye */}
            <line x1="36" y1="29" x2="64" y2="41" stroke="#05080f" strokeWidth="3.2" />
            <circle cx="56" cy="38" r="4.5" fill="#05080f" stroke={accent} strokeWidth="1.2" />
            <path d="M41,37 L47,37" stroke="#fed7aa" strokeWidth="2" strokeLinecap="round" />
            {/* Rim Light on Coat Collar */}
            <path d="M16,74 L28,61 L37,64" fill="none" stroke={accent} strokeWidth="2" />
          </g>
        )}

        {commanderId === 'mirage' && (
          <g>
            {/* Sleek Stealth Engineer Suit */}
            <path
              d="M14,100 L20,76 C27,68 37,64 43,62 L43,55 L57,55 L57,62 C63,64 73,68 80,76 L86,100 Z"
              fill={`url(#sil-${uid})`}
              stroke={`url(#rim-${uid})`}
              strokeWidth="1.8"
            />
            {/* Prism Collar Lines */}
            <polygon points="50,64 60,76 50,86 40,76" fill="none" stroke={accent} strokeWidth="1.3" opacity="0.85" />
            {/* Angular Hair / Head Silhouette */}
            <path
              d="M35,35 C35,21 43,16 50,16 C59,16 66,22 66,36 L63,50 C60,56 55,58 50,58 C44,58 38,53 36,44 Z"
              fill={`url(#sil-${uid})`}
              stroke={`url(#rim-${uid})`}
              strokeWidth="1.6"
            />
            {/* Glowing Holographic Optic Glasses */}
            <polygon
              points="37,35 48,34 47,41 38,41"
              fill={accent}
              fillOpacity="0.88"
              stroke="#ffffff"
              strokeWidth="0.9"
            />
            <polygon
              points="52,34 63,35 62,41 53,41"
              fill={accent}
              fillOpacity="0.35"
              stroke={accent}
              strokeWidth="1"
            />
            <line x1="48" y1="37" x2="52" y2="37" stroke="#f5d0fe" strokeWidth="1.2" />
          </g>
        )}

        {commanderId === 'aegis' && (
          <g>
            {/* Armored Tactical Rig & High Comms Collar */}
            <path
              d="M10,100 L16,74 C23,66 34,63 42,61 L42,54 L58,54 L58,61 C66,63 77,66 84,74 L90,100 Z"
              fill={`url(#sil-${uid})`}
              stroke={`url(#rim-${uid})`}
              strokeWidth="1.8"
            />
            {/* Tactical Armor Chest Plates */}
            <path d="M28,74 L50,82 L72,74" fill="none" stroke={accent} strokeWidth="1.4" opacity="0.8" />
            {/* Structured Helmet / Tactician Head */}
            <path
              d="M35,34 C35,21 42,16 50,16 C58,16 65,21 65,34 L63,49 C61,56 56,58 50,58 C44,58 39,56 37,49 Z"
              fill={`url(#sil-${uid})`}
              stroke={`url(#rim-${uid})`}
              strokeWidth="1.6"
            />
            {/* Tactical Brow Rim & Emerald HUD Lens */}
            <path d="M35,31 Q50,26 65,31" fill="none" stroke={accent} strokeWidth="1.8" />
            <rect x="39" y="35" width="9" height="4.5" rx="1" fill={accent} fillOpacity="0.85" />
            <rect x="52" y="35" width="9" height="4.5" rx="1" fill={accent} fillOpacity="0.85" />
          </g>
        )}

        {/* Naval Rank Insignia Badge (bottom-right) */}
        <g transform="translate(75, 76)">
          <rect x="0" y="0" width="20" height="18" rx="2.5" fill="rgba(6, 12, 22, 0.88)" stroke={accent} strokeWidth="1" />
          <path d="M4,12 L10,7 L16,12" fill="none" stroke={accent} strokeWidth="1.6" strokeLinecap="round" />
          <path d="M4,15.5 L10,10.5 L16,15.5" fill="none" stroke="#f8fafc" strokeWidth="1.2" strokeLinecap="round" opacity="0.8" />
        </g>

        {/* Subtle Tactical Scanline Overlay */}
        <rect x="0" y="0" width="100" height="100" fill={`url(#scan-${uid})`} />

        {/* Corner Frame Accents */}
        <g stroke={accent} strokeWidth="2" fill="none" opacity="0.75">
          <path d="M2,12 L2,2 L12,2" />
          <path d="M88,2 L98,2 L98,12" />
          <path d="M2,88 L2,98 L12,98" />
        </g>
        </svg>
      )}
    </div>
  );
}
