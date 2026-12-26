export interface ShipSilhouetteIconProps {
  shipClass: string;
  length: number;
  sunk?: boolean;
  compact?: boolean;
}

export function ShipSilhouetteIcon({
  shipClass,
  length,
  sunk = false,
  compact = false
}: ShipSilhouetteIconProps) {
  const width = compact ? Math.max(36, length * 13) : Math.max(54, length * 18);
  const height = compact ? 16 : 22;

  return (
    <svg
      viewBox="0 0 120 30"
      width={width}
      height={height}
      className={`ship-sil-svg ${sunk ? 'is-sunk' : ''}`}
      aria-hidden="true"
    >
      {shipClass === 'CVN' && (
        <g>
          <polygon
            points="6,20 14,10 106,10 116,16 112,24 10,24"
            fill="currentColor"
          />
          <rect x="52" y="3" width="18" height="8" rx="1" fill="currentColor" opacity="0.9" />
          <line x1="60" y1="0" x2="60" y2="4" stroke="currentColor" strokeWidth="1.8" />
        </g>
      )}
      {shipClass === 'BB' && (
        <g>
          <path d="M6,21 L16,14 L96,14 L115,17 L106,24 L10,24 Z" fill="currentColor" />
          <rect x="40" y="7" width="26" height="8" rx="1" fill="currentColor" />
          <rect x="48" y="3" width="10" height="5" fill="currentColor" />
          <line x1="72" y1="12" x2="88" y2="10" stroke="currentColor" strokeWidth="2.2" />
          <line x1="34" y1="12" x2="20" y2="10" stroke="currentColor" strokeWidth="2.2" />
        </g>
      )}
      {shipClass === 'CG' && (
        <g>
          <path d="M8,21 L18,15 L98,15 L114,18 L104,24 L12,24 Z" fill="currentColor" />
          <rect x="44" y="8" width="22" height="7" rx="1" fill="currentColor" />
          <line x1="56" y1="2" x2="56" y2="9" stroke="currentColor" strokeWidth="1.8" />
          <line x1="74" y1="13" x2="88" y2="11" stroke="currentColor" strokeWidth="2" />
        </g>
      )}
      {shipClass === 'SSN' && (
        <g>
          <ellipse cx="60" cy="19" rx="50" ry="5.5" fill="currentColor" />
          <path d="M54,14 L58,6 L70,6 L72,14 Z" fill="currentColor" />
          <line x1="64" y1="2" x2="64" y2="7" stroke="currentColor" strokeWidth="1.8" />
          <polygon points="10,19 4,13 4,25" fill="currentColor" />
        </g>
      )}
      {shipClass === 'DDG' && (
        <g>
          <path d="M10,21 L22,15 L98,15 L114,19 L102,24 L14,24 Z" fill="currentColor" />
          <polygon points="44,15 52,8 68,8 72,15" fill="currentColor" />
          <line x1="60" y1="3" x2="60" y2="9" stroke="currentColor" strokeWidth="1.8" />
          <line x1="78" y1="14" x2="90" y2="12" stroke="currentColor" strokeWidth="1.8" />
        </g>
      )}
    </svg>
  );
}
