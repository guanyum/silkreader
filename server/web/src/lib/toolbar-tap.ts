import type { PointerEvent } from 'react';

type Tap = { target: EventTarget; type: string; x: number; y: number; at: number };
const distance = (tap: Tap, event: PointerEvent) => Math.hypot(tap.x - event.clientX, tap.y - event.clientY);

// Touch browsers don't consistently emit dblclick. Track completed taps, never
// count a press on a control inside the toolbar as a tap on its background.
export function toolbarTopGesture(onDoubleTap: () => void) {
  let press: (Tap & { id: number }) | undefined;
  let previous: Tap | undefined;
  function reset() {
    press = previous = undefined;
  }
  return {
    onPointerDownCapture(event: PointerEvent<HTMLElement>) {
      const target = event.target as Element;
      if (!event.isPrimary || event.button !== 0 || event.currentTarget.dataset.toolbarHidden === 'true' ||
          !target.hasAttribute?.('data-toolbar-blank')) return reset();
      press = { id: event.pointerId, type: event.pointerType, target, x: event.clientX, y: event.clientY, at: event.timeStamp };
    },
    onPointerMoveCapture(event: PointerEvent<HTMLElement>) {
      if (press?.id === event.pointerId && distance(press, event) > 10) reset();
    },
    onPointerCancelCapture: reset,
    onPointerUpCapture(event: PointerEvent<HTMLElement>) {
      const start = press;
      press = undefined;
      if (!start || start.id !== event.pointerId || start.target !== event.target ||
          event.timeStamp - start.at > 350 || distance(start, event) > 10) return reset();
      if (previous?.target === start.target && previous.type === start.type &&
          event.timeStamp - previous.at <= 350 && distance(previous, event) <= 24) {
        reset();
        onDoubleTap();
      } else {
        previous = { ...start, at: event.timeStamp };
      }
    },
  };
}
