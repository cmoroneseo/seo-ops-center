'use client';

import { useEffect, useId, useRef, type ReactNode } from 'react';
import { Check, TrendingDown, TrendingUp, Minus, X, type LucideIcon } from 'lucide-react';
import { formatPct } from '@/lib/home-prototype/logic';

/** Lucide outline icon at the design-rule stroke (1.75) and sizes (12/16/20). Decorative by default. */
export function I({ icon: Icon, size = 16, label }: { icon: LucideIcon; size?: 12 | 16 | 20; label?: string }) {
    return <Icon size={size} strokeWidth={1.75} aria-hidden={label ? undefined : true} aria-label={label} className="shrink-0" />;
}

export function Segmented<T extends string>({
    label,
    value,
    options,
    onChange,
}: {
    label: string;
    value: T;
    options: ReadonlyArray<{ value: T; label: string }>;
    onChange: (value: T) => void;
}) {
    return (
        <div className="hp-seg" role="group" aria-label={label}>
            {options.map(option => (
                <button key={option.value} type="button" aria-pressed={option.value === value} onClick={() => onChange(option.value)}>
                    {option.label}
                </button>
            ))}
        </div>
    );
}

export function Badge({ tone, icon, children }: { tone: 'danger' | 'warning' | 'success' | 'info' | 'neutral'; icon?: LucideIcon; children: ReactNode }) {
    return (
        <span className={`hp-badge hp-badge-${tone}`}>
            {icon ? <I icon={icon} size={12} /> : null}
            {children}
        </span>
    );
}

/** Change with arrow + sign + word-free number. Position: lower is better, so `invert`. */
export function Delta({ change, invert = false, format }: { change: number | null; invert?: boolean; format?: (value: number) => string }) {
    if (change == null) return <span className="hp-delta hp-delta-flat">—</span>;
    const better = invert ? change < 0 : change > 0;
    const flat = Math.abs(change) < 0.0005;
    const tone = flat ? 'flat' : better ? 'up' : 'down';
    const icon = flat ? Minus : (invert ? change < 0 : change > 0) ? TrendingUp : TrendingDown;
    const text = format ? format(change) : formatPct(change);
    return (
        <span className={`hp-delta hp-delta-${tone}`}>
            <I icon={icon} size={12} />
            {text}
            <span className="hp-sr">{flat ? 'no change' : better ? 'improved' : 'declined'}</span>
        </span>
    );
}

export function Sparkline({
    values,
    previous,
    width = 64,
    height = 20,
    tone = 'accent',
    label,
}: {
    values: number[];
    previous?: number[];
    width?: number;
    height?: number;
    tone?: 'accent' | 'danger' | 'success';
    label?: string;
}) {
    if (values.length < 2) return <span className="hp-muted" aria-hidden="true">—</span>;
    const all = [...values, ...(previous ?? [])];
    const max = Math.max(...all);
    const min = Math.min(...all);
    const span = max - min || 1;
    const path = (list: number[]) =>
        list
            .map((value, index) => {
                const x = (index / (list.length - 1)) * width;
                const y = height - 2 - ((value - min) / span) * (height - 4);
                return `${index === 0 ? 'M' : 'L'}${x.toFixed(1)} ${y.toFixed(1)}`;
            })
            .join(' ');
    const stroke = tone === 'danger' ? '#C5293A' : tone === 'success' ? '#087444' : '#104CFA';
    return (
        <svg className="hp-spark" viewBox={`0 0 ${width} ${height}`} height={height} preserveAspectRatio="none" role={label ? 'img' : undefined} aria-label={label} aria-hidden={label ? undefined : true}>
            {previous && previous.length > 1 ? (
                <path d={path(previous)} fill="none" stroke="#708ACE" strokeWidth={1.5} strokeDasharray="4 3" vectorEffect="non-scaling-stroke" />
            ) : null}
            <path d={path(values)} fill="none" stroke={stroke} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
        </svg>
    );
}

export function Checkbox({ checked, label, onChange }: { checked: boolean; label: string; onChange: () => void }) {
    return (
        <button type="button" role="checkbox" aria-checked={checked} aria-label={label} className="hp-check" onClick={onChange}>
            <span className="hp-check-box">{checked ? <I icon={Check} size={12} /> : null}</span>
        </button>
    );
}

export function Skeleton({ width, height = 16 }: { width: number | string; height?: number }) {
    return <span className="hp-skel" style={{ width, height }} aria-hidden="true" />;
}

/** Link that would leave the prototype. Shows where it goes instead of navigating into unmocked screens. */
export function NavLink({ href, onNavigate, children, className = 'hp-link' }: { href: string; onNavigate: (href: string) => void; children: ReactNode; className?: string }) {
    return (
        <a
            href={href}
            className={className}
            onClick={event => {
                event.preventDefault();
                onNavigate(href);
            }}
        >
            {children}
        </a>
    );
}

// ---------- overlays ----------

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

function useOverlay(open: boolean, onClose: () => void) {
    const panel = useRef<HTMLDivElement>(null);
    const onCloseRef = useRef(onClose);
    onCloseRef.current = onClose;

    useEffect(() => {
        if (!open) return;
        const previous = document.activeElement as HTMLElement | null;
        const node = panel.current;
        const first = node?.querySelector<HTMLElement>('[data-autofocus]') ?? node?.querySelector<HTMLElement>(FOCUSABLE);
        first?.focus();
        const overflow = document.body.style.overflow;
        document.body.style.overflow = 'hidden';

        const onKey = (event: KeyboardEvent) => {
            if (event.key === 'Escape') {
                event.stopPropagation();
                onCloseRef.current();
                return;
            }
            if (event.key !== 'Tab' || !node) return;
            const items = Array.from(node.querySelectorAll<HTMLElement>(FOCUSABLE));
            if (items.length === 0) return;
            const head = items[0];
            const tail = items[items.length - 1];
            if (event.shiftKey && document.activeElement === head) {
                event.preventDefault();
                tail.focus();
            } else if (!event.shiftKey && document.activeElement === tail) {
                event.preventDefault();
                head.focus();
            }
        };
        document.addEventListener('keydown', onKey);
        return () => {
            document.removeEventListener('keydown', onKey);
            document.body.style.overflow = overflow;
            if (previous && document.contains(previous)) previous.focus();
        };
    }, [open]);

    return panel;
}

export function Overlay({
    kind,
    open,
    title,
    subtitle,
    onClose,
    footer,
    children,
}: {
    kind: 'drawer' | 'dialog';
    open: boolean;
    title: ReactNode;
    subtitle?: ReactNode;
    onClose: () => void;
    footer?: ReactNode;
    children: ReactNode;
}) {
    const panel = useOverlay(open, onClose);
    const titleId = useId();
    if (!open) return null;
    return (
        <>
            <div className="hp-scrim" onClick={onClose} aria-hidden="true" />
            <div ref={panel} className={kind === 'drawer' ? 'hp-drawer' : 'hp-dialog'} role="dialog" aria-modal="true" aria-labelledby={titleId}>
                <div className="hp-overlay-head">
                    <div style={{ minWidth: 0 }}>
                        <h2 id={titleId} className="hp-overlay-title">
                            {title}
                        </h2>
                        {subtitle ? <div className="hp-muted" style={{ marginTop: 4 }}>{subtitle}</div> : null}
                    </div>
                    <button type="button" className="hp-icon-btn" onClick={onClose} aria-label="Close">
                        <I icon={X} />
                    </button>
                </div>
                <div className="hp-overlay-body">{children}</div>
                {footer ? <div className="hp-overlay-foot">{footer}</div> : null}
            </div>
        </>
    );
}

// ---------- toasts ----------

export interface ToastItem {
    id: number;
    text: string;
    detail?: string;
    undo?: () => void;
}

function Toast({ toast, onDismiss }: { toast: ToastItem; onDismiss: (id: number) => void }) {
    const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
    const start = () => {
        timer.current = setTimeout(() => onDismiss(toast.id), 6000);
    };
    const stop = () => {
        if (timer.current) clearTimeout(timer.current);
    };
    useEffect(() => {
        start();
        return stop;
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);
    return (
        <div className="hp-toast" onMouseEnter={stop} onMouseLeave={start} onFocus={stop} onBlur={start}>
            <div className="hp-toast-text">
                {toast.text}
                {toast.detail ? <small>{toast.detail}</small> : null}
            </div>
            {toast.undo ? (
                <button
                    type="button"
                    className="hp-btn hp-btn-ghost hp-btn-sm"
                    onClick={() => {
                        toast.undo?.();
                        onDismiss(toast.id);
                    }}
                >
                    Undo
                </button>
            ) : null}
            <button type="button" className="hp-icon-btn" aria-label="Dismiss" onClick={() => onDismiss(toast.id)}>
                <I icon={X} />
            </button>
        </div>
    );
}

export function Toasts({ toasts, onDismiss }: { toasts: ToastItem[]; onDismiss: (id: number) => void }) {
    return (
        <div className="hp-toasts" aria-live="polite" role="status">
            {toasts.map(toast => (
                <Toast key={toast.id} toast={toast} onDismiss={onDismiss} />
            ))}
        </div>
    );
}
