'use client';
import { useRef, useState, useEffect } from 'react';
import { ChevronDown, ChevronRight, Layers } from 'lucide-react';
export function Routes({ items, active, onChange, label, expanded }) {
    return (
        <div className="uiRoutes" role="navigation" aria-label={label}>
            {items.map((v, i) => (
                <button
                    key={i}
                    aria-expanded={i === items.length - 1 ? expanded : undefined}
                    aria-current={active === i ? 'page' : undefined}
                    onClick={() => onChange(i)}
                >
                    {v}
                </button>
            ))}
        </div>
    );
}
export function Progress({ value }) {
    return (
        <span
            className="uiProgress"
            role="meter"
            aria-label="Progress"
            aria-valuenow={Math.max(0, Math.min(100, value))}
            aria-valuemin="0"
            aria-valuemax="100"
        >
            <i
                style={{
                    width: Math.max(0, Math.min(100, value)) + '%',
                    background: value > 100 ? 'var(--danger)' : undefined,
                }}
            />
        </span>
    );
}
export function ClientNav({ view, change, open, showRevenue = false }) {
    const [delivery, D] = useState(false),
        ref = useRef();
    useEffect(() => {
        if (!delivery) return;
        const close = (e) => {
            if (e.key === 'Escape') {
                ref.current?.querySelector('[aria-expanded]')?.focus();
                D(false);
            } else if (!ref.current?.contains(e.target)) D(false);
        };
        document.addEventListener('pointerdown', close);
        document.addEventListener('keydown', close);
        document.addEventListener('focusin', close);
        return () => {
            document.removeEventListener('pointerdown', close);
            document.removeEventListener('keydown', close);
            document.removeEventListener('focusin', close);
        };
    }, [delivery]);
    const items = ['Overview', 'Strategy', 'SEO intelligence', 'SEO Tests', 'Leads', ...(showRevenue ? ['SEO Revenue'] : []), 'Content', 'Delivery'];
    const targets = [0, 1, 2, 14, 15, ...(showRevenue ? [16] : []), 6, 10];
    const deliveryIndex = items.length - 1;
    const sub = ['Technical audit', 'Competitors', 'AI visibility', 'Recommendations'];
    const group = targets.indexOf(view < 2 || view >= 14 ? view : view < 6 ? 2 : view < 10 ? 6 : 10);
    const routes = [
        'Overview',
        'Strategy',
        ...sub,
        'Planner',
        'Keywords',
        'Topical map',
        'Briefs',
        'Tasks',
        'Deliverables',
        'Reports',
        'Approvals',
        'SEO Tests',
        'Leads',
        ...(showRevenue ? ['SEO Revenue'] : []),
    ];
    return (
        <div className="uiWorkspace">
            <label className="sectionSelect">
                <Layers />
                {routes[view]}
                <ChevronDown />
                <select aria-label="Workspace section" value={view} onChange={(e) => change(+e.target.value)}>
                    {routes.map((v, i) => (
                        <option key={v} value={i}>
                            {v}
                        </option>
                    ))}
                </select>
            </label>
            <div className="deskNav" ref={ref}>
                <Routes
                    label="Client sections"
                    expanded={delivery}
                    items={items.map((n, i) =>
                        i === deliveryIndex ? (
                            <>
                                {n}
                                <ChevronDown />
                            </>
                        ) : (
                            n
                        ),
                    )}
                    active={group}
                    onChange={(i) => {
                        if (i === deliveryIndex) D(!delivery);
                        else {
                            D(false);
                            change(targets[i]);
                        }
                    }}
                />
                {delivery && (
                    <div className="deliverMenu">
                        {routes.slice(10, 14).map((n, i) => (
                            <button
                                key={i}
                                onClick={() => {
                                    D(false);
                                    change(10 + i);
                                }}
                            >
                                {n}
                                {!i && ' (' + open + ')'}
                                <ChevronRight />
                            </button>
                        ))}
                    </div>
                )}
            </div>
            {group === 2 && (
                <div className="subNav">
                    <Routes
                        label="SEO intelligence"
                        items={sub}
                        active={view - 2}
                        onChange={(i) => change(i + 2)}
                    />
                </div>
            )}
        </div>
    );
}
