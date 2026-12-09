import { useEffect, useState } from 'react';

export interface GamepadCallbacks {
  onGuide?: () => void;
  onBack?: () => void;
  onDirection?: (dir: 'up' | 'down' | 'left' | 'right') => void;
  onConfirm?: () => void;
}

/**
 * Unified 10-foot Console Input Hook:
 * Listens to both HTML5 Gamepad API (Xbox / DualSense / Switch Pro)
 * and keyboard shortcuts (Arrow keys, Enter, Esc, and `G` for Pepper Guide).
 */
export function useConsoleGamepad(callbacks: GamepadCallbacks) {
  const [gamepadName, setGamepadName] = useState<string | null>(null);

  useEffect(() => {
    const onConnect = (e: GamepadEvent) => setGamepadName(e.gamepad.id);
    const onDisconnect = () => setGamepadName(null);
    window.addEventListener('gamepadconnected', onConnect);
    window.addEventListener('gamepaddisconnected', onDisconnect);

    let lastActionAt = 0;
    let rafId = 0;

    const poll = () => {
      const pads = navigator.getGamepads ? navigator.getGamepads() : [];
      const pad = pads.find((p): p is Gamepad => Boolean(p));
      const now = performance.now();
      if (pad && now - lastActionAt > 210) {
        if (pad.buttons[16]?.pressed) {
          callbacks.onGuide?.();
          lastActionAt = now;
        } else if (pad.buttons[0]?.pressed) {
          callbacks.onConfirm?.();
          lastActionAt = now;
        } else if (pad.buttons[1]?.pressed) {
          callbacks.onBack?.();
          lastActionAt = now;
        } else if (pad.buttons[14]?.pressed || (pad.axes[0] ?? 0) < -0.6) {
          callbacks.onDirection?.('left');
          lastActionAt = now;
        } else if (pad.buttons[15]?.pressed || (pad.axes[0] ?? 0) > 0.6) {
          callbacks.onDirection?.('right');
          lastActionAt = now;
        } else if (pad.buttons[12]?.pressed || (pad.axes[1] ?? 0) < -0.6) {
          callbacks.onDirection?.('up');
          lastActionAt = now;
        } else if (pad.buttons[13]?.pressed || (pad.axes[1] ?? 0) > 0.6) {
          callbacks.onDirection?.('down');
          lastActionAt = now;
        }
      }
      rafId = requestAnimationFrame(poll);
    };
    rafId = requestAnimationFrame(poll);

    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      const typing = tag === 'INPUT' || tag === 'TEXTAREA';
      if (typing) return;

      if (e.key === 'g' || e.key === 'G') {
        e.preventDefault();
        callbacks.onGuide?.();
      } else if (e.key === 'Escape') {
        callbacks.onBack?.();
      } else if (e.key === 'ArrowLeft') {
        callbacks.onDirection?.('left');
      } else if (e.key === 'ArrowRight') {
        callbacks.onDirection?.('right');
      } else if (e.key === 'ArrowUp') {
        callbacks.onDirection?.('up');
      } else if (e.key === 'ArrowDown') {
        callbacks.onDirection?.('down');
      } else if (e.key === 'Enter') {
        callbacks.onConfirm?.();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('gamepadconnected', onConnect);
      window.removeEventListener('gamepaddisconnected', onDisconnect);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [callbacks]);

  return { gamepadName };
}
