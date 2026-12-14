'use client';
import React, { useState } from 'react';
import { Choice } from './Tasks.jsx';
import { ArrowUpRight } from 'lucide-react';
const intents = ['Informational', 'Commercial', 'Transactional', 'Navigational', 'Unclassified'];
const tones = ['var(--series)', 'var(--violet)', 'var(--teal)', 'var(--warning)', 'var(--prototype-muted)'];
const format = (n) => n.toLocaleString('en-US');
export function KeywordCharts({ rows, intent, onIntent, open }) {
    const [mode, set] = useState('Volume');
    const count = rows.length;
    const groups = intents
        .map((label, i) => ({
            label,
            tone: tones[i],
            n: rows.filter((r) => (r.intent || 'Unclassified') === label).length,
        }))
        .filter((g) => g.n);
    let end = 0;
    const segments = groups
        .map((g) => {
            const start = end;
            end += (100 * g.n) / count;
            return g.tone + ' ' + start + '% ' + end + '%';
        })
        .join(',');
    const volume = mode === 'Volume',
        key = volume ? 'volume' : 'kd';
    const top = rows
        .filter((r) => (!intent || r.intent === intent) && Number.isFinite(r[key]))
        .sort((a, b) => (volume ? b.volume - a.volume : a.kd - b.kd))
        .slice(0, 5);
    const max = volume ? Math.max(1, ...top.map((r) => r.volume)) : 100;
    if (!count) return null;
    return (
        <div className="keywordCharts">
            <article>
                <div className="chartHeading">
                    <h2>{volume ? 'Monthly searches' : 'Lowest difficulty'}</h2>
                    <Choice
                        options={[['Volume'], ['KD']]}
                        label="Keyword metric"
                        value={mode}
                        onChange={set}
                    />
                </div>
                <div className="volumeList">
                    {top.map((r) => (
                        <button
                            key={r.id}
                            onClick={() => open(r)}
                            title={r.q}
                            aria-label={`Open brief for ${r.q}, ${mode} ${format(r[key])}`}
                        >
                            <span>{r.q}</span>
                            <i>
                                <b style={{ width: (r[key] * 100) / max + '%' }} />
                            </i>
                            <strong>{format(r[key])}</strong>
                            <ArrowUpRight />
                        </button>
                    ))}
                    {!top.length && <p>No metrics for this selection.</p>}
                </div>
            </article>
            <article>
                <div className="chartHeading">
                    <h2>Search intent</h2>
                    <button className="resetIntent" disabled={!intent} onClick={() => onIntent('')}>
                        {intent ? 'Clear filter' : 'All intents'}
                    </button>
                </div>
                <div className="intentChart">
                    <div className="intentRing" style={{ background: 'conic-gradient(' + segments + ')' }}>
                        <div>
                            <strong>{count}</strong>keywords
                        </div>
                    </div>
                    <div>
                        {groups.map((g) => (
                            <button
                                key={g.label}
                                aria-pressed={intent === g.label}
                                onClick={() => onIntent(intent === g.label ? '' : g.label)}
                            >
                                <i style={{ background: g.tone }} />
                                {g.label}
                                <b>{g.n}</b>
                                <span>{Math.round((100 * g.n) / count)}%</span>
                            </button>
                        ))}
                    </div>
                </div>
            </article>
        </div>
    );
}
