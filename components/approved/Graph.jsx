'use client';
import React, { useState, useEffect } from 'react';
import { MousePointer2, Eye, ChartNoAxesColumnIncreasing as Chart, Target, Pin, PinOff } from 'lucide-react';
const searchLabels = ['Organic clicks', 'Impressions', 'Avg. position', 'CTR'];
export const fmt = (v) => (v == null ? '—' : v.toLocaleString('en-US', { maximumFractionDigits: 1 }));
export function inspection(label, index, count, description, select) {
    return {
        role: 'slider',
        tabIndex: 0,
        'aria-label': label,
        'aria-valuemin': 1,
        'aria-valuemax': count,
        'aria-valuenow': index + 1,
        'aria-valuetext': description,
        onKeyDown(e) {
            const target = {
                ArrowRight: index + 1,
                ArrowUp: index + 1,
                ArrowLeft: index - 1,
                ArrowDown: index - 1,
                Home: 0,
                End: count - 1,
            }[e.key];
            if (typeof target !== 'number') return;
            e.preventDefault();
            select(Math.max(0, Math.min(count - 1, target)));
        },
        onPointerMove(e) {
            const rect = e.currentTarget.getBoundingClientRect();
            select(
                Math.min(
                    count - 1,
                    Math.max(0, Math.round(((count - 1) * (e.clientX - rect.left)) / rect.width)),
                ),
            );
        },
    };
}
// reason: why there is no comparison (partial window, no previous period).
// Shown on hover and read with the dash, so a blank never looks like a zero.
// preliminary: the change is real but covers Google's still-settling days, so
// a visible label (also read aloud) sits beside the value.
/** @param {{ value?: number | null, position?: boolean, reason?: string | null, preliminary?: boolean }} props */
export function Delta({ value: v, position = false, reason = null, preliminary = false }) {
    if (v == null || !Number.isFinite(v)) {
        return reason
            ? <span title={reason} data-change-gap={reason}>—<span className="sr-only"> {reason}</span></span>
            : <span>—</span>;
    }
    const value = v === 0 ? <span>Unchanged</span> : (
        <span className={'delta ' + (v < 0 !== position ? 'down' : '')}>
            {v < 0 ? '↘' : '↗'} {v > 0 ? '+' : ''}
            {v.toFixed(1)}
            {position ? '' : '%'}
        </span>
    );
    if (!preliminary) return value;
    return (
        <span className="changePreliminary" data-change-preliminary="" title="Includes Google's still-settling days. The figure may change slightly.">
            {value}
            <small>· preliminary</small>
        </span>
    );
}
export function Graph({ analytics = false, stats, dates, metric: m, onMetric, previousLabel, currentLabel }) {
    const labels = analytics ? ['Organic sessions', 'Key events · all channels'] : searchLabels;
    const days = dates.length;
    const date = (i) =>
        new Date(dates[i + days - 1] + 'T12:00:00').toLocaleDateString('en-US', {
            month: 'short',
            day: 'numeric',
        });
    const [hover, point] = useState(null);
    const [pinned, pin] = useState(null);
    const [requested, toggle] = useState(true);
    const { a, b } = stats[m];
    const available = b.some((v) => v != null);
    const compare = requested && available;
    const valid = a.filter((v) => v != null);
    const best = a.indexOf(m === 2 ? Math.min(...valid) : Math.max(...valid));
    const display = (v) =>
        v == null ? '—' : m === 2 ? v.toFixed(1) : m === 3 ? (v * 100).toFixed(1) + '%' : fmt(Math.round(v));
    const clear = () => {
        pin(null);
        point(null);
    };
    useEffect(() => {
        pin(null);
        point(null);
    }, [days, m]);
    const values = [...valid, ...b.filter((v) => v != null)];
    const min = Math.min(...values),
        max = Math.max(...values);
    const raw = (max - min || 1) / 6,
        unit = 10 ** Math.floor(Math.log10(raw)),
        niceStep = [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].find((v) => v * unit >= raw) * unit;
    // Count labels and gridlines must refer to the same whole values.
    const step = m < 2 ? Math.ceil(niceStep) : niceStep;
    const low = Math.floor(min / step) * step,
        rows = Math.max(1, Math.ceil((max - low) / step)),
        top = low + rows * step;
    const x = (i) => (i * 1000) / (days - 1),
        y = (v) => (200 * (m === 2 ? v - low : top - v)) / (top - low);
    const path = (arr) =>
        arr.map((v, i) => (v == null ? '' : (arr[i - 1] != null ? 'L' : 'M') + x(i) + ',' + y(v))).join(' ');
    const index = pinned ?? hover;
    const inspecting = index !== null && index < days;
    const h = inspecting ? index : best;
    const ticks = Array.from({ length: 7 }, (_, i) => Math.round((i * (days - 1)) / 6));
    const inspect = inspection(
        labels[m],
        h,
        days,
        date(h - days + 1) +
            ', ' +
            display(a[h]) +
            (compare ? ', previous period ' + display(b[h]) : '') +
            (pinned !== null ? ', pinned' : ''),
        pinned === null ? point : pin,
    );
    function lock(i) {
        if (i === pinned) clear();
        else pin(i);
    }
    return (
        <article className="performanceChart">
            <div className="metrics">
                {stats.map(({ value, delta, status }, i) => {
                    const Icon = analytics ? [Chart, Target][i] : [MousePointer2, Eye, Chart, Target][i];
                    return (
                        <button
                            key={i}
                            aria-pressed={i === m}
                            className={i === m ? 'active' : ''}
                            onClick={() => onMetric(i)}
                        >
                            <div className="flex">
                                <Icon />
                                {labels[i]}
                            </div>
                            <div className="flex">
                                <b>
                                    {value == null
                                        ? '—'
                                        : i === 3
                                          ? (value * 100).toFixed(1) + '%'
                                          : i === 2
                                            ? value.toFixed(1)
                                            : fmt(value)}
                                </b>
                                {status ? <small>{status}</small> : <Delta value={delta} position={i === 2} />}
                            </div>
                        </button>
                    );
                })}
            </div>
            {best < 0 || days < 2 ? (
                <p className="empty">
                    {analytics ? 'No Analytics data for this period.' : 'No search data for this period.'}
                </p>
            ) : (
                <>
                    <div
                        className="plot"
                        {...inspect}
                        aria-description="Use arrow keys to inspect dates. Press Enter to pin or unpin and Escape to clear."
                        onKeyDown={(e) => {
                            if (['Enter', ' ', 'Escape'].includes(e.key)) {
                                e.preventDefault();
                                e.stopPropagation();
                                if (e.key === 'Escape') clear();
                                else lock(h);
                            } else inspect.onKeyDown(e);
                        }}
                        onPointerMove={(e) => {
                            if (pinned === null && e.pointerType !== 'touch') inspect.onPointerMove(e);
                        }}
                        onClick={(e) => {
                            const rect = e.currentTarget.getBoundingClientRect();
                            lock(
                                Math.max(
                                    0,
                                    Math.min(
                                        days - 1,
                                        Math.round(((days - 1) * (e.clientX - rect.left)) / rect.width),
                                    ),
                                ),
                            );
                        }}
                        onFocus={(e) => {
                            if (e.currentTarget.matches(':focus-visible')) point(best);
                        }}
                        onBlur={() => point(null)}
                        onPointerLeave={() => point(null)}
                    >
                        <svg className="graph" viewBox="0 0 1000 200" preserveAspectRatio="none">
                            <defs>
                                <linearGradient id="fade" x2="0" y2="1">
                                    <stop stopColor="var(--series)" stopOpacity=".19" />
                                    <stop offset="1" stopColor="var(--series)" stopOpacity="0" />
                                </linearGradient>
                            </defs>
                            <g stroke="var(--track)" strokeDasharray="3 3" strokeWidth="1">
                                {Array.from({ length: rows + 1 }, (_, i) => (
                                    <path key={i} d={'M0 ' + (200 * i) / rows + 'h1000'} />
                                ))}
                            </g>
                            <g key={m + '-' + days} className="seriesIn">
                                {valid.length === days && <path fill="url(#fade)" d={path(a) + 'V200H0Z'} />}
                                {compare && (
                                    <path
                                        vectorEffect="non-scaling-stroke"
                                        d={path(b)}
                                        stroke="var(--comparison)"
                                        strokeDasharray="4 5"
                                        strokeLinecap="round"
                                        fill="none"
                                        strokeWidth="1.8"
                                    />
                                )}
                                <path
                                    vectorEffect="non-scaling-stroke"
                                    d={path(a)}
                                    stroke="var(--series)"
                                    strokeLinejoin="round"
                                    fill="none"
                                    strokeWidth="2.5"
                                />
                            </g>
                            {inspecting && (
                                <path
                                    d={'M' + x(h) + ' 0v200'}
                                    stroke="var(--muted)"
                                    strokeDasharray="3 3"
                                    strokeWidth="1"
                                />
                            )}
                        </svg>
                        {Array.from({ length: rows + 1 }, (_, i) => (
                            <span className="axis" key={i} style={{ top: (i * 100) / rows + '%' }}>
                                {display(m === 2 ? low + step * i : top - step * i)}
                            </span>
                        ))}
                        {ticks.map((i) => (
                            <div className="date" key={i} style={{ left: x(i) / 10 + '%' }}>
                                {date(i - days + 1)}
                            </div>
                        ))}
                        {a[h] != null && (
                            <span
                                className="chartPoint"
                                style={{ left: x(h) / 10 + '%', top: y(a[h]) / 2 + '%' }}
                            />
                        )}
                        {inspecting && compare && b[h] != null && (
                            <span
                                className="chartPoint previousPoint"
                                style={{ left: x(h) / 10 + '%', top: y(b[h]) / 2 + '%' }}
                            />
                        )}
                        {inspecting && (
                            <div
                                className="tip"
                                style={{
                                    left:
                                        'clamp(-10px, ' +
                                        x(h) / 10 +
                                        '% + ' +
                                        (h / (days - 1) > 0.55 ? '-212px' : '16px') +
                                        ', 100% - min(198px, 70cqw))',
                                    top: y(a[h]) > 100 ? 0 : 'auto',
                                    bottom: y(a[h]) <= 100 ? '0' : 'auto',
                                }}
                            >
                                <b>
                                    {date(h - days + 1)}, {dates[h]?.slice(0, 4)}
                                </b>
                                {(compare ? [a, b] : [a]).map((v, i) => (
                                    <div key={i} className="flex">
                                        <span className={'dot ' + (i ? 'pale' : '')} />
                                        {i ? 'Previous period' : labels[m]}
                                        <b className="push">{display(v[h])}</b>
                                    </div>
                                ))}
                                {compare && !stats[m].status && a[h] != null && b[h] != null && (
                                    <Delta
                                        value={m === 2 ? a[h] - b[h] : a[h] === b[h] ? 0 : 100 * (a[h] / b[h] - 1)}
                                        position={m === 2}
                                    />
                                )}
                            </div>
                        )}
                    </div>
                    <div className="chartFoot">
                        <span>
                            {labels[m]} · {currentLabel}
                        </span>
                        <button
                            disabled={!available}
                            aria-pressed={compare && available}
                            aria-label="Show previous period"
                            onClick={() => toggle(!requested)}
                        >
                            Previous period · {previousLabel}
                        </button>
                        <button className="peak" onClick={() => (pinned !== null ? clear() : pin(best))}>
                            {pinned !== null ? <PinOff /> : <Pin />}
                            {pinned !== null ? 'Unpin' : m === 2 ? 'Best rank' : 'Peak'} ·{' '}
                            {date((pinned ?? best) - days + 1)}
                            <strong>{display(a[pinned ?? best] ?? a[best])}</strong>
                        </button>
                    </div>
                </>
            )}
        </article>
    );
}
export function Spark({ a, reverse = false }) {
    const points = a.filter((v) => v != null);
    if (points.length < 2) return <span>—</span>;
    const min = Math.min(...points),
        max = Math.max(...points);
    const path = a
        .map((v, i) =>
            v == null
                ? ''
                : (a[i - 1] != null ? 'L' : 'M') +
                  (i * 120) / (a.length - 1) +
                  ',' +
                  (26 - ((reverse ? max - v : v - min) * 22) / (max - min || 1)),
        )
        .join(' ');
    return (
        <svg className="spark" viewBox="0 0 120 32" preserveAspectRatio="none">
            {points.length === a.length && <path fill="url(#sparkFill)" d={path + 'V32H0Z'} />}
            <path d={path} stroke="var(--series)" fill="none" vectorEffect="non-scaling-stroke" />
        </svg>
    );
}
