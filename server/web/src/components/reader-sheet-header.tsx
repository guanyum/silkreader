import type { ReactNode } from 'react';
import { Maximize2, Minimize2, X } from 'lucide-react';

const actionClass = 'grid size-8 place-items-center rounded-full text-muted-foreground transition hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';

// The grip and action buttons are shared by the BaseUI detail and article reader.
export function ReaderSheetHeader({ label, expandLabel, expanded, onExpand, onClose, closeLabel, actions, children }: {
  label: string; expandLabel?: string; expanded?: boolean; onExpand?: () => void;
  onClose?: () => void; closeLabel?: string; actions?: ReactNode; children?: ReactNode;
}) {
  return <div data-reader-sheet-handle className="sticky top-0 z-20 flex h-10 min-h-10 w-full shrink-0 touch-none select-none items-center justify-center bg-popover/95 backdrop-blur-sm cursor-grab active:cursor-grabbing" aria-label={label}>
    <span className="h-1.5 w-12 rounded-full bg-muted-foreground/35" />
    <div className="absolute right-3 top-1 flex items-center gap-1">
      {actions}
      {onExpand && <button type="button" className={actionClass} aria-label={expandLabel} title={expandLabel} aria-expanded={expanded} onClick={onExpand}>
        {expanded ? <Minimize2 className="size-5" /> : <Maximize2 className="size-5" />}
      </button>}
      {onClose && <button type="button" className={actionClass} aria-label={closeLabel} title={closeLabel} onClick={onClose}><X className="size-5" /></button>}
    </div>
    {children}
  </div>;
}
