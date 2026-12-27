import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode
} from 'react';
import { createPortal } from 'react-dom';

export interface MarineTooltipProps {
  content: string;
  children: ReactNode;
  className?: string;
}

interface TooltipCoords {
  top: number;
  left: number;
  placement: 'top' | 'bottom';
  arrowLeft: number;
}

const VIEWPORT_PADDING = 12;
const VERTICAL_GAP = 8;

export function MarineTooltip({ content, children, className }: MarineTooltipProps) {
  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState<TooltipCoords | null>(null);
  const triggerRef = useRef<HTMLSpanElement | null>(null);
  const tooltipRef = useRef<HTMLDivElement | null>(null);
  const tooltipId = useId();

  const updatePosition = useCallback(() => {
    const triggerEl = triggerRef.current;
    const tipEl = tooltipRef.current;
    if (!triggerEl || !tipEl) return;

    const triggerRect = triggerEl.getBoundingClientRect();
    const tipRect = tipEl.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    const triggerCenterX = triggerRect.left + triggerRect.width / 2;
    let left = triggerCenterX - tipRect.width / 2;
    left = Math.max(VIEWPORT_PADDING, Math.min(left, vw - tipRect.width - VIEWPORT_PADDING));

    const spaceAbove = triggerRect.top - VIEWPORT_PADDING;
    const spaceBelow = vh - triggerRect.bottom - VIEWPORT_PADDING;
    const preferTop = spaceAbove >= tipRect.height + VERTICAL_GAP || spaceAbove >= spaceBelow;

    let top: number;
    let placement: 'top' | 'bottom';
    if (preferTop) {
      placement = 'top';
      top = Math.max(VIEWPORT_PADDING, triggerRect.top - tipRect.height - VERTICAL_GAP);
    } else {
      placement = 'bottom';
      top = Math.min(
        vh - tipRect.height - VIEWPORT_PADDING,
        triggerRect.bottom + VERTICAL_GAP
      );
    }

    const arrowLeft = Math.max(14, Math.min(tipRect.width - 14, triggerCenterX - left));
    setCoords({ top, left, placement, arrowLeft });
  }, []);

  useLayoutEffect(() => {
    if (!open) return;
    updatePosition();
  }, [open, content, updatePosition]);

  useEffect(() => {
    if (!open) return;
    const onScrollOrResize = () => updatePosition();
    window.addEventListener('scroll', onScrollOrResize, true);
    window.addEventListener('resize', onScrollOrResize);
    return () => {
      window.removeEventListener('scroll', onScrollOrResize, true);
      window.removeEventListener('resize', onScrollOrResize);
    };
  }, [open, updatePosition]);

  return (
    <span
      ref={triggerRef}
      className={`marine-tooltip-trigger ${className ?? ''}`}
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
      onFocus={() => setOpen(true)}
      onBlur={() => setOpen(false)}
      aria-describedby={open ? tooltipId : undefined}
    >
      {children}
      {open &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={tooltipRef}
            id={tooltipId}
            role="tooltip"
            className={`marine-tooltip-box is-${coords?.placement ?? 'top'}`}
            style={{
              top: coords ? `${coords.top}px` : '-9999px',
              left: coords ? `${coords.left}px` : '-9999px',
              visibility: coords ? 'visible' : 'hidden'
            }}
          >
            <span className="marine-tooltip-text">{content}</span>
            {coords && (
              <span
                className="marine-tooltip-arrow"
                style={{ left: `${coords.arrowLeft}px` }}
                aria-hidden="true"
              />
            )}
          </div>,
          document.body
        )}
    </span>
  );
}

export interface SettingLabelWithTooltipProps {
  label: string;
  tooltip: string;
}

export function SettingLabelWithTooltip({ label, tooltip }: SettingLabelWithTooltipProps) {
  return (
    <span className="cic-label setting-label-row">
      <span>{label}</span>
      <MarineTooltip content={tooltip}>
        <span className="marine-info-badge" tabIndex={0} role="img" aria-label={tooltip}>
          ?
        </span>
      </MarineTooltip>
    </span>
  );
}
