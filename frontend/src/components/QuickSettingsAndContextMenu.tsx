import React, { useEffect } from 'react';
import { FlaskConical, Moon, Play, Search, Settings2, Sun, X } from 'lucide-react';
import { useTheme } from '../lib/ThemeContext';

interface SettingsPopoverProps {
  open: boolean;
  onClose: () => void;
  onReplaySplash?: () => void;
}

export function SettingsPopover({
  open,
  onClose,
  onReplaySplash,
}: SettingsPopoverProps): React.ReactElement | null {
  const { theme, setTheme } = useTheme();

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-label="Görünüm ve tema ayarları"
      data-testid="liquid-settings-popover"
      className="absolute bottom-14 left-2.5 w-[220px] z-40 surface-popover p-3.5 space-y-3 animate-scene-in"
      onClick={(e) => e.stopPropagation()}
    >
      <div className="flex items-center justify-between border-b border-[var(--border-subtle)] pb-2">
        <span className="text-xs font-semibold text-[var(--text-primary)] inline-flex items-center gap-1.5">
          <Settings2 className="w-3.5 h-3.5 text-[var(--accent-ink)]" />
          Görünüm Ayarları
        </span>
        <button
          type="button"
          onClick={onClose}
          aria-label="Ayarları kapat"
          className="p-1 rounded-md text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      <div className="space-y-1.5">
        <div className="text-[11px] font-medium text-[var(--text-secondary)]">Renk Teması</div>
        <div className="grid grid-cols-2 gap-1.5 p-1 rounded-lg surface-subtle">
          <button
            type="button"
            data-testid="theme-light-btn"
            aria-pressed={theme === 'light'}
            onClick={() => setTheme('light')}
            className={`px-2.5 py-1.5 rounded-md text-xs font-medium inline-flex items-center justify-center gap-1.5 transition ${
              theme === 'light'
                ? 'bg-[var(--accent-primary)] text-white font-semibold'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            <Sun className="w-3.5 h-3.5" />
            <span>Açık</span>
          </button>
          <button
            type="button"
            data-testid="theme-dark-btn"
            aria-pressed={theme === 'dark'}
            onClick={() => setTheme('dark')}
            className={`px-2.5 py-1.5 rounded-md text-xs font-medium inline-flex items-center justify-center gap-1.5 transition ${
              theme === 'dark'
                ? 'bg-[var(--accent-primary)] text-white font-semibold'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            <Moon className="w-3.5 h-3.5" />
            <span>Koyu</span>
          </button>
        </div>
      </div>

      <div className="pt-2 border-t border-[var(--border-subtle)] space-y-1.5 text-[11px] text-[var(--text-muted)]">
        <div className="flex items-center justify-between">
          <span>Tema Değiştir</span>
          <kbd className="font-mono px-1.5 py-0.5 rounded surface-subtle text-[var(--text-secondary)]">
            Alt + T
          </kbd>
        </div>
        <div className="flex items-center justify-between">
          <span>Plaka / Hat Ara</span>
          <kbd className="font-mono px-1.5 py-0.5 rounded surface-subtle text-[var(--text-secondary)]">
            Ctrl + K
          </kbd>
        </div>
      </div>

      {onReplaySplash && (
        <button
          type="button"
          data-testid="settings-replay-splash-btn"
          onClick={() => {
            onReplaySplash();
            onClose();
          }}
          className="w-full px-2.5 py-1.5 rounded-md text-xs font-semibold surface-subtle hover:border-[var(--accent-primary)] text-[var(--text-primary)] inline-flex items-center justify-center gap-1.5 transition"
        >
          <Play className="w-3.5 h-3.5 text-[var(--accent-ink)]" />
          <span>Açılış Sahnesini Oynat</span>
        </button>
      )}
    </div>
  );
}

export interface ContextMenuCoords {
  x: number;
  y: number;
}

interface LiquidContextMenuProps {
  coords: ContextMenuCoords | null;
  onClose: () => void;
  onOpenSearch: () => void;
  onOpenTestStudio?: () => void;
  onReplaySplash?: () => void;
}

export function LiquidContextMenu({
  coords,
  onClose,
  onOpenSearch,
  onOpenTestStudio,
  onReplaySplash,
}: LiquidContextMenuProps): React.ReactElement | null {
  const { theme, toggleTheme } = useTheme();

  useEffect(() => {
    if (!coords) return;
    const handleDismiss = (): void => onClose();
    const handleEsc = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('click', handleDismiss);
    window.addEventListener('scroll', handleDismiss, true);
    window.addEventListener('keydown', handleEsc);
    return () => {
      window.removeEventListener('click', handleDismiss);
      window.removeEventListener('scroll', handleDismiss, true);
      window.removeEventListener('keydown', handleEsc);
    };
  }, [coords, onClose]);

  if (!coords) return null;

  const safeX =
    typeof window !== 'undefined' ? Math.min(coords.x, window.innerWidth - 236) : coords.x;
  const safeY =
    typeof window !== 'undefined' ? Math.min(coords.y, window.innerHeight - 160) : coords.y;

  return (
    <div
      role="menu"
      aria-label="Hızlı işlemler menüsü"
      data-testid="liquid-context-menu"
      style={{ left: `${Math.max(8, safeX)}px`, top: `${Math.max(8, safeY)}px` }}
      onClick={(e) => e.stopPropagation()}
      className="fixed z-50 w-56 surface-popover p-1.5 space-y-0.5 text-xs animate-scene-in"
    >
      <button
        type="button"
        role="menuitem"
        data-testid="ctx-toggle-theme"
        onClick={() => {
          toggleTheme();
          onClose();
        }}
        className="w-full px-3 py-2 rounded-md flex items-center justify-between text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition"
      >
        <span className="inline-flex items-center gap-2 font-medium">
          {theme === 'light' ? (
            <>
              <Moon className="w-3.5 h-3.5 text-[var(--accent-ink)]" />
              Koyu Temaya Geç
            </>
          ) : (
            <>
              <Sun className="w-3.5 h-3.5 text-[var(--accent-ink)]" />
              Açık Temaya Geç
            </>
          )}
        </span>
        <kbd className="text-[10px] font-mono text-[var(--text-muted)]">Alt+T</kbd>
      </button>

      <button
        type="button"
        role="menuitem"
        onClick={() => {
          onOpenSearch();
          onClose();
        }}
        className="w-full px-3 py-2 rounded-md flex items-center justify-between text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition"
      >
        <span className="inline-flex items-center gap-2 font-medium">
          <Search className="w-3.5 h-3.5 text-[var(--accent-ink)]" />
          Plaka veya Hat Ara
        </span>
        <kbd className="text-[10px] font-mono text-[var(--text-muted)]">Ctrl+K</kbd>
      </button>

      <div className="my-1 border-t border-[var(--border-subtle)]" />

      {onReplaySplash && (
        <button
          type="button"
          role="menuitem"
          data-testid="ctx-replay-splash"
          onClick={() => {
            onReplaySplash();
            onClose();
          }}
          className="w-full px-3 py-2 rounded-md flex items-center gap-2 text-[var(--text-primary)] hover:bg-[var(--bg-hover)] font-medium transition"
        >
          <Play className="w-3.5 h-3.5 text-[var(--accent-ink)]" />
          Açılış Animasyonunu Oynat
        </button>
      )}

      {onOpenTestStudio && (
        <button
          type="button"
          role="menuitem"
          onClick={() => {
            onOpenTestStudio();
            onClose();
          }}
          className="w-full px-3 py-2 rounded-md flex items-center gap-2 text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] font-medium transition"
        >
          <FlaskConical className="w-3.5 h-3.5 text-[var(--text-muted)]" />
          Test ve Tutarlılık Stüdyosu
        </button>
      )}
    </div>
  );
}
