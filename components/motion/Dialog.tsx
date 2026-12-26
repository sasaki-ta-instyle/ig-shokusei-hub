'use client';
import {
  createContext,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { useMotionTokens } from './MotionThemeProvider';

type DialogContextValue = { close: () => void; titleId: string; descriptionId: string };

const DialogContext = createContext<DialogContextValue | null>(null);

export type DialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  children: ReactNode;
  /** パネル（白い面）の className / style */
  className?: string;
  style?: CSSProperties;
  /** 背景クリックで閉じるか（既定 true） */
  closeOnBackdrop?: boolean;
  /** aria-label（DialogTitle を置かない場合は必須） */
  label?: string;
};

/**
 * dialog: ネイティブ <dialog> + showModal()。
 * - フォーカスの閉じ込め・背面の inert・閉じた後のフォーカス復帰はブラウザ標準に任せる
 * - Esc（cancel イベント）で onOpenChange(false)
 * - パネルは scale .95→1 + opacity。liquid = spring（bounce .3）/ flat = ease-out
 * - 閉じるときは exit（220/180ms）の ease-out。終わってから close() する
 */
export function Dialog({
  open,
  onOpenChange,
  children,
  className,
  style,
  closeOnBackdrop = true,
  label,
}: DialogProps) {
  const tokens = useMotionTokens();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [isPresent, setIsPresent] = useState(open);
  const baseId = useId();
  const titleId = `${baseId}-title`;
  const descriptionId = `${baseId}-description`;

  if (open && !isPresent) setIsPresent(true);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (isPresent && !dialog.open) dialog.showModal();
  }, [isPresent]);

  const close = () => onOpenChange(false);
  const panelScaleFrom = tokens.reduced ? 1 : 0.95;
  const exitTransition = { duration: tokens.durationExit, ease: tokens.easeOut };

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={label ? undefined : titleId}
      aria-label={label}
      aria-describedby={descriptionId}
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
      style={dialogResetStyle}
      data-ig-motion-dialog=""
    >
      <style>{backdropResetCss}</style>
      <DialogContext.Provider value={{ close, titleId, descriptionId }}>
        <AnimatePresence
          onExitComplete={() => {
            dialogRef.current?.close();
            setIsPresent(false);
          }}
        >
          {open && (
            <motion.div
              key="backdrop"
              aria-hidden="true"
              onClick={closeOnBackdrop ? close : undefined}
              style={backdropStyle}
              initial={{ opacity: 0 }}
              animate={{ opacity: 1, transition: { duration: tokens.durationUi, ease: tokens.easeOut } }}
              exit={{ opacity: 0, transition: exitTransition }}
            />
          )}
          {open && (
            <motion.div
              key="panel"
              className={className}
              style={{ ...panelStyle, ...style }}
              initial={{ opacity: 0, scale: panelScaleFrom }}
              animate={{ opacity: 1, scale: 1, transition: tokens.spring }}
              exit={{ opacity: 0, scale: panelScaleFrom, transition: exitTransition }}
            >
              {children}
            </motion.div>
          )}
        </AnimatePresence>
      </DialogContext.Provider>
    </dialog>
  );
}

function useDialogContext(): DialogContextValue {
  const context = useContext(DialogContext);
  if (!context) throw new Error('Dialog 系コンポーネントは <Dialog> の中で使う');
  return context;
}

export function DialogTitle({ children, className, style }: { children: ReactNode; className?: string; style?: CSSProperties }) {
  const { titleId } = useDialogContext();
  return (
    <h2 id={titleId} className={className} style={style}>
      {children}
    </h2>
  );
}

export function DialogDescription({ children, className, style }: { children: ReactNode; className?: string; style?: CSSProperties }) {
  const { descriptionId } = useDialogContext();
  return (
    <p id={descriptionId} className={className} style={style}>
      {children}
    </p>
  );
}

export function DialogClose({
  children,
  className,
  style,
  ariaLabel,
}: {
  children: ReactNode;
  className?: string;
  style?: CSSProperties;
  ariaLabel?: string;
}) {
  const { close } = useDialogContext();
  return (
    <button type="button" onClick={close} className={className} style={style} aria-label={ariaLabel}>
      {children}
    </button>
  );
}

/** ネイティブ dialog の既定スタイルを消し、全面のレイヤーにする */
const dialogResetStyle: CSSProperties = {
  position: 'fixed',
  inset: 0,
  width: '100%',
  height: '100%',
  maxWidth: '100%',
  maxHeight: '100%',
  margin: 0,
  padding: 0,
  border: 'none',
  background: 'transparent',
  overflow: 'hidden',
  color: 'inherit',
};

/* ::backdrop はインライン style で触れないので、ネイティブ側は透明にして motion の背景を使う */
const backdropResetCss =
  '[data-ig-motion-dialog]::backdrop{background:transparent}[data-ig-motion-dialog][open]{display:grid;place-items:center}';

const backdropStyle: CSSProperties = {
  position: 'absolute',
  inset: 0,
  background: 'var(--color-overlay, rgba(0, 0, 0, 0.32))',
};

const panelStyle: CSSProperties = {
  position: 'relative',
  width: 'min(480px, calc(100% - 32px))',
  maxHeight: 'calc(100% - 64px)',
  overflow: 'auto',
  padding: 24,
  borderRadius: 'var(--radius-lg, 16px)',
  background: 'var(--color-surface, #ffffff)',
  color: 'var(--color-text, #1a1a1a)',
  transformOrigin: 'center',
};
