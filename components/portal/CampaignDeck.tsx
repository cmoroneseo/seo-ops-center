'use client';
import { useState, useRef, type ReactNode } from 'react';
import { Layers, Maximize2, Minimize2, ChevronRight, ChevronLeft, Printer } from 'lucide-react';
import type { PlanDecisionState, PortalPlanStep, PortalPlanItem } from '@/lib/portal/progress';
import { portalDate } from '@/lib/portal/dashboard';
import './pilot.css';

type Slide = { heading: string; body: ReactNode };
export function Deck({ name, agency, slides }: { name: string; agency: string; slides: Slide[] }) {
    const [slide, set] = useState(0);
    const modal = useRef<HTMLDialogElement>(null);
    const index = Math.min(slide, slides.length - 1);
    function move(n: number) {
        set(Math.min(slides.length - 1, Math.max(0, n)));
    }
    function deck(big: boolean) {
        return (
            <div
                className={'pDeck ' + (big ? 'pBig' : '')}
                tabIndex={0}
                role="region"
                aria-label="Campaign presentation"
                onKeyDown={(e) => {
                    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
                        e.preventDefault();
                        move(index + (e.key === 'ArrowLeft' ? -1 : 1));
                    }
                }}
            >
                <div className="pTitle">
                    <div>
                        <h1>Campaign presentation</h1>
                        <p>{name}</p>
                    </div>
                    <div className="deckActions">
                        {!big && (
                            <button className="action" onClick={() => window.print()}>
                                <Printer />
                                Print / PDF
                            </button>
                        )}
                        <button
                            className="action"
                            onClick={() => (big ? modal.current?.close() : modal.current?.showModal())}
                        >
                            {big ? <Minimize2 /> : <Maximize2 />}
                            {big ? 'Exit' : 'Present'}
                        </button>
                    </div>
                </div>
                {slides.map((s, i) => (
                    <article className={'slide slide' + i} key={i} data-active={index === i}>
                        <div className="slideBrand">
                            <Layers />
                            {agency}
                        </div>
                        <h2>{s.heading}</h2>
                        {s.body}
                        {i === 0 && <Waves big={big} />}
                    </article>
                ))}
                <div className="pPager">
                    <button className="action" disabled={!index} onClick={() => move(index - 1)}>
                        <ChevronLeft />
                        Previous
                    </button>
                    <span aria-live="polite">
                        {index + 1} of {slides.length}
                    </span>
                    <div className="meter">
                        <b style={{ width: (100 * (index + 1)) / slides.length + '%' }} />
                    </div>
                    <button
                        className="action blue"
                        disabled={index === slides.length - 1}
                        onClick={() => move(index + 1)}
                    >
                        Next
                        <ChevronRight />
                    </button>
                </div>
            </div>
        );
    }
    return (
        <div className="clientDesign deckRoot">
            <div className="portal">
                <div className="pBody">
                    {deck(false)}
                    <dialog ref={modal} aria-label="Full campaign presentation">
                        {deck(true)}
                    </dialog>
                </div>
            </div>
        </div>
    );
}
export function CampaignDeck({
    items,
    steps,
    title,
    clientName,
    agency,
    state,
    version,
}: {
    items: PortalPlanItem[];
    steps: PortalPlanStep[];
    title: string;
    clientName: string;
    agency: string;
    state: PlanDecisionState;
    version: number;
}) {
    const completed = items.filter((i) => i.status === 'done');
    const pending = items
        .filter((i) => i.status === 'todo')
        .sort((a, b) => (a.dueDate || '9999').localeCompare(b.dueDate || '9999'));
    const columns = (list: PortalPlanItem[]) => (
        <div className="slideCols">
            {list.slice(0, 3).map((i) => (
                <div key={i.id}>
                    <small>{steps.find((s) => s.key === i.stepKey)?.name}</small>
                    <strong>{i.title}</strong>
                    <p>
                        {i.status === 'done'
                            ? 'Complete'
                            : i.dueDate
                              ? 'Due ' + portalDate(i.dueDate)
                              : 'Date to be confirmed'}
                    </p>
                </div>
            ))}
        </div>
    );
    return (
        <Deck
            agency={agency}
            name={clientName + ' · Version ' + version}
            slides={[
                { heading: 'Organic growth strategy', body: <p>{title}</p> },
                {
                    heading: 'Campaign progress',
                    body: (
                        <div className="slideCols">
                            {[
                                ['Planned activities', items.length],
                                ['Complete', completed.length],
                                ['Remaining', pending.length],
                            ].map(([label, count]) => (
                                <div key={label}>
                                    <strong>{label}</strong>
                                    <b>{count}</b>
                                </div>
                            ))}
                        </div>
                    ),
                },
                {
                    heading: 'Campaign roadmap',
                    body: steps.length ? (
                        <div className="slideCols">
                            {steps.slice(0, 3).map((s) => (
                                <div key={s.key}>
                                    <strong>{s.name}</strong>
                                    <p>{items.filter((i) => i.stepKey === s.key).length} activities</p>
                                </div>
                            ))}
                        </div>
                    ) : (
                        <p>See the shared plan below for activity details.</p>
                    ),
                },
                {
                    heading: 'Work completed',
                    body: completed.length ? (
                        columns(completed)
                    ) : (
                        <p>Completed activities will appear here.</p>
                    ),
                },
                {
                    heading: 'What happens next',
                    body: (
                        <>
                            {state === 'awaiting' && (
                                <p>Review this version and share your decision below the presentation.</p>
                            )}
                            {pending.length ? (
                                columns(pending)
                            ) : (
                                <p>No outstanding activities in this plan.</p>
                            )}
                        </>
                    ),
                },
            ]}
        />
    );
}
function Waves({ big }: { big: boolean }) {
    return (
        <svg className="waves" viewBox="0 0 1000 470" preserveAspectRatio="none" aria-hidden="true">
            <defs>
                <linearGradient id={big ? 'waveFull' : 'wave'} x1="0" y1="0" x2="1" y2=".3">
                    <stop stopColor="#abcfff" />
                    <stop offset=".55" stopColor="#176fff" />
                    <stop offset="1" stopColor="#0038f5" />
                </linearGradient>
            </defs>
            {Array.from({ length: 115 }, (_, i) => {
                const t = i / 114;
                return (
                    <path
                        key={i}
                        d={
                            'M-5 ' +
                            (452 + 68 * t) +
                            ' C230 ' +
                            (345 + 200 * t) +
                            ' 340 ' +
                            (570 - 320 * t) +
                            ' 585 ' +
                            (329 + 67 * t) +
                            ' S850 ' +
                            (14 + 410 * t) +
                            ' 1020 ' +
                            (50 + 350 * t)
                        }
                        fill="none"
                        stroke={big ? 'url(#waveFull)' : 'url(#wave)'}
                        strokeWidth={0.8 + 1.1 * Math.sin(t * Math.PI)}
                        opacity={0.64}
                    />
                );
            })}
        </svg>
    );
}
