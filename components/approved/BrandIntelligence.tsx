'use client';

import { ReviewTopics } from './ReviewTopics';
import { useEffect, useState } from 'react';
import { applyChange, guidance, proposal, suggestions, type Change, type Entry } from '@/lib/dashboard/brand-intelligence';

const field = 'block w-full rounded-lg border bg-background p-2 text-sm';
const action = 'rounded-lg px-3 py-2 text-sm font-medium disabled:opacity-50';
const button = action + ' border hover:bg-muted';
const today = () => new Date().toISOString().slice(0,10);
type Profile = { entries: Entry[]; revision: number; preview?: boolean; reviewPilot?: boolean };

export function BrandIntelligence({client, onChange}: {client:string; onChange:(lines:string[])=>void}) {
    const url = '/api/brand-intelligence?client=' + encodeURIComponent(client);
    const [profile, setProfile] = useState<Profile>();
    const [kind, setKind] = useState<Entry['kind']>('Fact');
    const [source, setSource] = useState('');
    const [text, setText] = useState('');
    const [label, setLabel] = useState('');
    const [value, setValue] = useState('');
    const [effective, setEffective] = useState(today);
    const [permission, setPermission] = useState(false);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const entries = profile?.entries ?? [];
    const approved = guidance(entries);
    useEffect(()=>{
        const controller = new AbortController();
        fetch(url,{signal:controller.signal,cache:'no-store'}).then(async response=>{
            if (!response.ok) throw Error();
            const saved: Profile = await response.json();
            if (!controller.signal.aborted) {
                setProfile(saved);
                onChange(guidance(saved.entries));
            }
        }).catch(()=>{if (!controller.signal.aborted) setError('Profile unavailable. Reload to retry.');});
        return ()=>controller.abort();
    },[url,onChange]);

    async function submit(input:Change | {action:'website'}) {
        if (!profile || busy) return;
        setBusy(true);
        setError('');
        try {
            let next:Profile;
            if (profile.preview && input.action !== 'website') {
                next = {...profile,entries:applyChange(entries,input,'Preview owner',new Date().toISOString())};
            } else {
                const response = await fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},
                    body:JSON.stringify({...input,revision:profile.revision})});
                if (!response.ok) throw Error(response.status === 409 ? 'Profile changed. Reload before reviewing.' : 'Could not complete this request. Check source and effective date.');
                const data = await response.json();
                if (input.action === 'website') {
                    setText(data.text);
                    setSource(data.source);
                    setValue('');
                    setLabel('');
                    return;
                }
                next = {...data, reviewPilot: profile.reviewPilot};
            }
            setProfile(next);
            onChange(guidance(next.entries));
            setValue('');
            setLabel('');
        } catch (err) { setError(err instanceof Error ? err.message : 'Unable to save.'); }
        finally { setBusy(false); }
    }
    const feedback = kind === 'Customer insight';
    const parsed = proposal.safeParse({kind,source,label,value,effective});
    const candidates = suggestions(text,kind);
    return <details className="rounded-xl border bg-card p-5 text-sm">
        <summary className="cursor-pointer font-semibold">Brand and voice guidance · {approved.length} in use · {entries.filter(row=>row.status==='Pending').length} pending</summary>
        {error && <p role="alert" className="my-3">{error}</p>}
        {profile && <fieldset disabled={busy} className="mt-4 min-w-0 space-y-4">
            <p className="text-muted-foreground">{profile.preview ? 'Preview decisions reset on reload.' : 'Reviewed changes save to this client.'} Changes awaiting approval won&apos;t appear in briefs.</p>
            <div className="flex flex-wrap gap-2">{(['Fact','Voice','Customer insight'] as const).map(tab=>
                <button key={tab} aria-pressed={tab===kind} className={button+' aria-pressed:bg-primary aria-pressed:text-primary-foreground'}
                    onClick={()=>{setKind(tab); setText(''); setValue(''); setLabel(''); setSource(''); setPermission(false);}}>{tab}</button>)}</div>
            {feedback && profile.reviewPilot && <ReviewTopics key={client} client={client}/>}
            {!feedback && <button className={button} onClick={()=>submit({action:'website'})}>Read client homepage</button>}
            {feedback && <label className="block"><input type="checkbox" checked={permission} onChange={e=>setPermission(e.target.checked)}/> I have permission to use this customer feedback, with names removed.</label>}
            <label className="block">Source name or URL<input className={field} value={source} maxLength={350} onChange={e=>setSource(e.target.value)}/></label>
            <label className="block">{feedback ? 'Authorized feedback, one excerpt per line' : 'Discovery notes or writing sample'}
                <textarea className={field} disabled={feedback && !permission} maxLength={30000} rows={3} value={text} onChange={e=>setText(e.target.value)}/></label>
            {text && <div className="max-h-48 overflow-auto rounded-lg bg-muted p-3">
                {candidates.length ? candidates.map((line,i)=><button key={i} className="block w-full break-words border-b py-2 text-left hover:underline" onClick={()=>setValue(line)}>{line}</button>) : 'No matching excerpts. Enter a suggestion below.'}
            </div>}
            <div className="grid gap-3 sm:grid-cols-2">
                <label>Label<input className={field} placeholder="e.g. Workmanship warranty" value={label} onChange={e=>setLabel(e.target.value)}/></label>
                <label>Effective date<input className={field} type="date" value={effective} max={today()} onChange={e=>setEffective(e.target.value)}/></label>
            </div>
            <label className="block">Proposed guidance<textarea className={field} maxLength={800} value={value} onChange={e=>setValue(e.target.value)}/></label>
            <button className={button} disabled={!parsed.success || (feedback && !permission) || effective>today()} onClick={()=>parsed.success && submit({action:'add',item:parsed.data})}>Submit for review</button>
            {entries.filter(row=>row.kind===kind).map(row=><article key={row.id} className="space-y-2 break-words border-t pt-3">
                <strong>{row.label} · {row.status}</strong><p>{row.value}</p>
                <p className="text-muted-foreground">{row.source} · Effective {row.effective} {row.reviewed && '· Reviewed '+row.reviewed.slice(0,10)}</p>
                <div className="flex flex-wrap gap-2">
                    {row.status==='Pending' && <>
                        <button className={action + ' bg-primary text-primary-foreground enabled:hover:bg-primary/90'} disabled={row.effective>today()} onClick={()=>submit({action:'approve',id:row.id})}>Approve</button>
                        <button className={button} onClick={()=>submit({action:'reject',id:row.id})}>Reject</button>
                    </>}
                    {row.status==='Approved' && <button className={button} onClick={()=>{setLabel(row.label);setValue(row.value);setSource('');setEffective(today());}}>Propose update</button>}
                    <button className={action + ' text-muted-foreground hover:bg-destructive/10 hover:text-destructive focus-visible:text-destructive'} onClick={()=>{if(window.confirm('Remove this entry and its review history?')) void submit({action:'remove',id:row.id});}}>Remove entry</button>
                </div>
            </article>)}
        </fieldset>}
    </details>;
}
