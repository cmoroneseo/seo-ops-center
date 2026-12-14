'use client';

import { ExperienceContext } from '@/components/dashboard/ExperienceContext';
import { useContext, useEffect, useRef, useState } from 'react';
import { CartesianGrid, Line, LineChart, ReferenceArea, ReferenceLine, Tooltip, XAxis, YAxis } from 'recharts';
import {
    drawsBothAxes,
    pointValue,
    seriesLegend,
    type ChartPoint,
    type ChartSeries,
} from '@/lib/search-dashboard/model';
import type { ChartEventMarker } from '@/lib/search-events/window';
import {
    MarkerFlag,
    MarkerHoverCard,
    MarkerNotes,
    markerColor,
    RollingPattern,
    ROLLING_PATTERN_ID,
} from '@/components/search-events/ChartEvents';

export function DashboardChart({
    points,
    series,
    label,
    events = [],
}: {
    points: ChartPoint[];
    series: ChartSeries[];
    label: string;
    /** Search events overlapping these days (internal views only). */
    events?: ChartEventMarker[];
}) {
    const pilot = useContext(ExperienceContext);
    const [selectedDate, selectDate] = useState<string>();
    const index = points.findIndex((p) => p.date === selectedDate);
    const selected = points[index < 0 ? points.length - 1 : index];
    const frame = useRef<HTMLDivElement>(null);
    const [width, setWidth] = useState(0);
    const [hover, setHover] = useState<{ id: string; x: number } | null>(null);
    useEffect(() => {
        const node = frame.current;
        if (!node) return;
        const measure = () => setWidth(node.clientWidth);
        measure();
        const observer = new ResizeObserver(measure);
        observer.observe(node);
        return () => observer.disconnect();
    }, []);
    const dual = drawsBothAxes(series);
    const left = series.find((item) => item.axis === 'left');
    const right = series.find((item) => item.axis === 'right');
    const alt = series.find((item) => item.axis === 'alt');
    const eventAxis = left ? 'left' : right ? 'right' : 'alt';
    return (
        <div data-dual-axis={dual ? 'true' : 'false'} data-chart-label={label}>
            <ul aria-label="Chart series" className="mb-2 flex flex-wrap gap-4 text-xs">
                {series.map((item) => (
                    <li
                        key={item.id}
                        data-series-id={item.id}
                        data-stroke={item.color}
                        className="inline-flex items-center gap-1.5"
                    >
                        <span className="h-2 w-2 rounded-full" style={{ background: item.color }} />
                        <span style={{ color: item.color }}>{seriesLegend(item)}</span>
                    </li>
                ))}
            </ul>
            <div ref={frame} className="relative h-56 w-full min-w-0" role="img" aria-label={label}>
                {width > 0 ? (
                    <LineChart
                        width={width}
                        height={224}
                        data={points}
                        margin={{ top: events.length > 0 ? 24 : 8, right: 8, left: 0, bottom: 0 }}
                    >
                        {events.some((event) => event.ongoing) ? <RollingPattern /> : null}
                        <CartesianGrid
                            stroke="var(--border)"
                            strokeDasharray={pilot ? '3 4' : undefined}
                            vertical={false}
                        />
                        <XAxis
                            dataKey="date"
                            tickFormatter={(value) => String(value).slice(5)}
                            stroke="var(--muted-foreground)"
                            fontSize={11}
                            minTickGap={28}
                        />
                        {left ? (
                            <YAxis
                                reversed={pilot && left.id === 'position'}
                                yAxisId="left"
                                stroke={left.color}
                                fontSize={11}
                                width={40}
                                allowDecimals={left.id === 'position'}
                            />
                        ) : null}
                        {right ? (
                            <YAxis
                                reversed={pilot && right.id === 'position'}
                                yAxisId="right"
                                orientation="right"
                                stroke={right.color}
                                fontSize={11}
                                width={44}
                            />
                        ) : null}
                        {alt ? (
                            <YAxis
                                reversed={pilot && alt.id === 'position'}
                                yAxisId="alt"
                                orientation="right"
                                hide
                            />
                        ) : null}
                        <Tooltip
                            contentStyle={{
                                background: pilot ? 'var(--popover)' : '#141418',
                                border: pilot ? '1px solid var(--border)' : '1px solid #27272a',
                                borderRadius: 8,
                                fontSize: 12,
                            }}
                            labelStyle={{ color: pilot ? 'var(--foreground)' : '#f4f4f5' }}
                        />
                        {pilot && selected && left && (
                            <ReferenceLine
                                x={selected.date}
                                yAxisId="left"
                                stroke="var(--muted-foreground)"
                                strokeDasharray="3 4"
                            />
                        )}
                        {events.flatMap((event) => [
                            event.from !== event.to ? (
                                <ReferenceArea
                                    key={`${event.id}-span`}
                                    yAxisId={eventAxis}
                                    x1={event.from}
                                    x2={event.to}
                                    fill={event.ongoing ? `url(#${ROLLING_PATTERN_ID})` : markerColor(event)}
                                    fillOpacity={event.ongoing ? 1 : 0.07}
                                    stroke="none"
                                    ifOverflow="extendDomain"
                                />
                            ) : null,
                            <ReferenceLine
                                key={`${event.id}-line`}
                                yAxisId={eventAxis}
                                x={event.from}
                                stroke={markerColor(event)}
                                strokeDasharray={event.google ? undefined : '3 3'}
                                ifOverflow="extendDomain"
                                label={<MarkerFlag marker={event} onHover={setHover} />}
                            />,
                        ])}
                        {series.map((item) => (
                            <Line
                                key={item.id}
                                yAxisId={item.axis}
                                type="monotone"
                                dataKey={item.id}
                                name={item.label}
                                stroke={item.color}
                                strokeWidth={pilot ? 2.4 : 2}
                                isAnimationActive={pilot ? false : undefined}
                                dot={false}
                                connectNulls={false}
                            />
                        ))}
                    </LineChart>
                ) : null}
                {hover && events.find((event) => event.id === hover.id) ? (
                    <MarkerHoverCard
                        marker={events.find((event) => event.id === hover.id)!}
                        x={hover.x}
                        width={width}
                    />
                ) : null}
            </div>
            {pilot && selected && (
                <div className="ops-inspect">
                    <input
                        type="range"
                        aria-label={label + ' date'}
                        min={0}
                        max={points.length - 1}
                        value={index < 0 ? points.length - 1 : index}
                        aria-valuetext={selected.date}
                        onChange={(event) => selectDate(points[Number(event.target.value)].date)}
                    />
                    <div aria-live="polite" aria-atomic="true">
                        <time dateTime={selected.date}>
                            {new Date(selected.date + 'T12:00:00').toLocaleDateString('en-US', {
                                month: 'short',
                                day: 'numeric',
                                year: 'numeric',
                            })}
                        </time>
                        {series.map((item) => {
                            const value = pointValue(selected, item.id);
                            return (
                                <span key={item.id}>
                                    {item.label}{' '}
                                    <strong>
                                        {value == null
                                            ? 'No data'
                                            : value.toLocaleString('en-US', { maximumFractionDigits: 2 })}
                                    </strong>
                                </span>
                            );
                        })}
                        {index >= 0 && index !== points.length - 1 && (
                            <button onClick={() => selectDate(undefined)}>Latest</button>
                        )}
                    </div>
                </div>
            )}
            <MarkerNotes markers={events} />
            <table className="sr-only">
                <caption>{label}</caption>
                <thead>
                    <tr>
                        <th>Date</th>
                        {series.map((item) => (
                            <th key={item.id}>{item.label}</th>
                        ))}
                    </tr>
                </thead>
                <tbody>
                    {points.map((point) => (
                        <tr key={point.date}>
                            <td>{point.date}</td>
                            {series.map((item) => (
                                <td key={item.id}>{pointValue(point, item.id) ?? '—'}</td>
                            ))}
                        </tr>
                    ))}
                </tbody>
            </table>
        </div>
    );
}
