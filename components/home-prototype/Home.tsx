'use client'
import Link from 'next/link'
import {useState,useRef,useEffect,useId} from 'react'
import {FlaskConical,Layers,LayoutGrid,Building2,ListChecks,Plus,ChevronRight,ArrowUpRight,ArrowDownRight,TrendingDown,ChartNoAxesCombined,TriangleAlert,CircleCheck,Users,Link2,X,CalendarDays,Play,Anchor,Mountain,Flower2,Scale,Wrench,Leaf,ArrowRight} from 'lucide-react'
import {clients,people,roles,scenarios,tasks,today,portfolio,sum,type Work} from './sample'
import './home.css'

const fmt=(n:number)=>n.toLocaleString('en-US')
function Delta({n}:{n:number}){
  return <span className={n<0?'down':'up'}>{n<0?<ArrowDownRight/>:<ArrowUpRight/>}{Math.abs(n).toFixed(1)}%</span>
}
function Brand({id}:{id:number}){
  const Icon=[Anchor,Mountain,Flower2,Scale,Wrench,Leaf][id]
  return <span className={'brand b'+id}><Icon size={20}/></span>
}
function Trend({values,previous}:{values:number[],previous?:number[]}){
  const wash=useId()
  const all=values.concat(previous||[])
  const min=Math.min(...all), max=Math.max(...all)
  const line=(arr:number[])=>arr.map((n,i)=>[i*300/(arr.length-1),84-74*(n-min)/(max-min||1)].join(',')).join(' ')
  return <svg className={previous?'chart':'spark'} viewBox="0 0 300 100" preserveAspectRatio="none" aria-hidden="true">
    {previous&&<>
      <defs><linearGradient id={wash} x2="0" y2="1"><stop stopColor="#104CFA" stopOpacity=".18"/><stop offset="1" stopColor="#104CFA" stopOpacity="0"/></linearGradient></defs>
      {[10,35,60,85].map(y=><path key={y} d={`M0 ${y}H300`} stroke="#dfe4ed" strokeDasharray="3 3"/>)}
      <polyline points={line(previous)} stroke="#7d889a" strokeDasharray="5 5" strokeWidth="1.75" fill="none"/>
      <polygon points={'0,100 '+line(values)+' 300,100'} fill={`url(#${wash})`}/>
    </>}
    <polyline points={line(values)} stroke={previous?'#104CFA':'#C5293A'} strokeWidth={previous?2.5:1.75} strokeLinejoin="round" fill="none"/>
  </svg>
}
type Panel='Clients'|'Tasks'|'Client overview'|'Task details'|'New task'|'Team exceptions'
export default function Home(){
  const [role,setRole]=useState(0)
  const [day,setDay]=useState(scenarios[0])
  const [range,setRange]=useState(28)
  const [work,setWork]=useState(()=>tasks(day))
  const [panel,setPanel]=useState<Panel>()
  const [client,setClient]=useState(0)
  const [index,setIndex]=useState(0)
  const [draft,setDraft]=useState<Work>({title:'',client:0,due:today,person:0})
  const [undo,setUndo]=useState<number>()
  const [filter,setFilter]=useState('Open')
  const dialog=useRef<HTMLDialogElement>(null)
  useEffect(()=>{if(panel){dialog.current?.showModal();dialog.current?.scrollTo(0,0)}else dialog.current?.close()},[panel])
  function scenario(value:string){setUndo(undefined);setDay(value);setWork(tasks(value));setFilter('Open')}
  const rows=portfolio(day,range)
  const valid=rows.filter(r=>!r.issue)
  const drops=valid.filter(r=>r.delta<0)
  const current=sum(valid.map(r=>r.current)), previous=sum(valid.map(r=>r.previous))
  const series=(key:'points'|'prior')=>valid[0][key].map((_,i)=>sum(valid.map(r=>r[key][i])))
  const period=range===28?'Sep 10 – Oct 7':'Oct 1 – 7'
  const comparison=range===28?'Aug 13 – Sep 9':'Sep 24 – 30'
  const selected=rows.find(r=>r.i===client)!
  const linked=(id:number)=>work.findIndex(t=>t.client===id&&t.evidence)
  const ordered=work.map((_,i)=>i).sort((a,b)=>work[a].due.localeCompare(work[b].due))
  const mine=ordered.filter(i=>work[i].person===role)
  const open=mine.filter(i=>!work[i].done)
  const exceptions=ordered.filter(i=>!work[i].done&&work[i].person!==role&&(work[i].person===3||work[i].due<today))
  const unassigned=exceptions.filter(i=>work[i].person===3).length
  const active=work[index]
  const ready=!['Loading','Error'].includes(day)
  function inspect(i:number){setClient(i);setPanel('Client overview')}
  function view(i:number){setIndex(i);setPanel('Task details')}
  function update(i:number,patch:Partial<Work>){setWork(work.map((t,k)=>k===i?{...t,...patch}:t))}
  function create(id=0,investigate=false){
    setDraft({client:id,due:today,person:role,title:investigate?'Investigate organic click decline':'',evidence:investigate?
      `${period} vs ${comparison} · Clicks fell ${Math.abs(selected.delta).toFixed(1)}% from ${fmt(selected.previous)} to ${fmt(selected.current)}. Check which queries and landing pages lost the most clicks.`:undefined})
    setPanel('New task')
  }
  function taskRow(i:number,team=false){
    const t=work[i]
    const late=t.due<today&&!t.done
    return <div className={'job '+(t.done?'done':'')} key={i}>
      <label className="box"><input type="checkbox" aria-label={'Complete '+t.title} checked={!!t.done} onChange={()=>{update(i,{done:!t.done});setUndo(!t.done&&!team?i:undefined)}}/></label>
      <button onClick={()=>view(i)}><span className="grow"><strong>{t.title}</strong><small>{clients[t.client]}{team?' · '+people[t.person]:''}{t.started&&!t.done?' · In progress':''}</small></span>
      <span className={late?'down':'date'}>{late&&<><TriangleAlert/>Overdue · </>}{t.done?'Done':t.due===today?'Today':new Date(t.due+'T12:00:00').toLocaleDateString('en-US',{month:'short',day:'numeric',...(t.due.slice(0,4)!=='2026'?{year:'numeric'}:{})})}</span></button>
    </div>
  }
  const empty=(message:string)=><div className="empty"><CircleCheck size={20}/>{message}</div>
  function clientRow(r:typeof selected){
    return <button className="clientRow" key={r.i} onClick={()=>inspect(r.i)}><Brand id={r.i}/><span className="grow">{r.name}</span>
      {r.issue?<small><TriangleAlert/>{r.issue}</small>:<><span>{fmt(r.current)}</span><Delta n={r.delta}/></>}<ChevronRight/></button>
  }
  const queue=<section className="queue">
    <header><ListChecks size={20}/><h2>My tasks</h2><b>{open.length}</b><button className="link" onClick={()=>setPanel('Tasks')}>All tasks <ArrowRight/></button></header>
    <div className="tabs">{['Open','Completed'].map(f=><button key={f} aria-pressed={filter===f} onClick={()=>setFilter(f)}>{f}</button>)}</div>
    {filter==='Open'?(open.length?open.slice(0,4).map(i=>taskRow(i)):empty('You’re all caught up.')):mine.length===open.length?empty('No completed tasks yet.'):mine.filter(i=>work[i].done).map(i=>taskRow(i))}
    <div role="status">{undo!==undefined&&work[undo]?.done&&<div className="feedback">Task completed<button className="link" onClick={()=>{update(undo,{done:false});setUndo(undefined)}}>Undo</button></div>}</div>
    {open.length>4&&filter==='Open'&&<button className="link" onClick={()=>setPanel('Tasks')}>View all {open.length} open tasks</button>}
  </section>
  const signals=<section className="signals">
    <header><TrendingDown size={20}/><h2>Search declines</h2><b>{drops.length}</b></header>
    <p>Organic clicks vs. previous {range} days</p>
    {drops.length?drops.map(r=><div className="signal" key={r.i}>
      <button onClick={()=>inspect(r.i)}><Brand id={r.i}/><span className="grow">{r.name}<small>{fmt(r.previous-r.current)} fewer clicks</small></span>
      <Trend values={r.points}/><Delta n={r.delta}/></button>
      <button className="action" onClick={()=>linked(r.i)<0?inspect(r.i):view(linked(r.i))}>{linked(r.i)<0?<>Review <ChevronRight/></>:<><Link2/>{work[linked(r.i)].done?'Done':'View task'}</>}</button>
    </div>):empty('No declines in comparable accounts.')}
    <button className="team" onClick={()=>setPanel('Team exceptions')}><Users/><strong>Team exceptions</strong><span>{exceptions.length-unassigned} overdue · {unassigned} unassigned</span><ChevronRight/></button>
  </section>
  const agency=<section className="agency">
    <div><header><ChartNoAxesCombined size={20}/><h2>Agency search</h2></header>
    <p>Organic clicks · {valid.length} of {rows.length} clients comparable</p>
    <div className="metric">{fmt(current)} <Delta n={(current/previous-1)*100}/></div>
    {role===2&&<div className="movers">
      {[valid.at(-1),drops[0]].map((r,i)=>r&&(i||r.delta>0)?<button key={r.i} onClick={()=>inspect(r.i)}><small>{i?'Biggest decline':'Biggest gain'}</small>{r.name}<Delta n={r.delta}/></button>:null)}
    </div>}
    <Trend values={series('points')} previous={series('prior')}/>
    <div className="legend"><span>{period}</span><span>{comparison} · {fmt(previous)}</span></div></div>
    <div><header><h2>Client comparison</h2><button className="link" onClick={()=>setPanel('Clients')}>All clients <ArrowRight/></button></header>
    <p>Organic clicks · Change vs. previous {range} days</p>
    {rows.map(clientRow)}</div>
  </section>
  const next=open.find(i=>work[i].started)??open[0]
  return <div className="hp">
    <div className="bar"><div><span><FlaskConical/>Prototype — sample data only</span>
    <label>Role<select value={roles[role]} onChange={e=>{setUndo(undefined);setRole(roles.indexOf(e.target.value));setFilter('Open')}}>{roles.map(r=><option key={r}>{r}</option>)}</select></label>
    <label>Scenario<select value={day} onChange={e=>scenario(e.target.value)}>{scenarios.map(s=><option key={s}>{s}</option>)}</select></label></div></div>
    <nav><div><strong><i><Layers size={20}/></i>SEO Ops Center</strong>
    <span aria-current="page"><LayoutGrid/>Overview</span>
    <Link href="/workspace" onClick={e=>{e.preventDefault();setPanel('Clients')}}><Building2/>Clients</Link>
    <Link href="/tasks" onClick={e=>{e.preventDefault();setPanel('Tasks')}}><ListChecks/>Tasks</Link>
    <span className="identity">{people[role]}<b>{people[role].split(' ').map(n=>n[0])}</b></span></div></nav>
    <main>
    <div className="title"><h1>Overview</h1><span><CalendarDays/>Wednesday, Oct 7, 2026</span>
    <div className="switch">{[7,28].map(n=><button key={n} aria-pressed={n===range} onClick={()=>setRange(n)}>{n} days</button>)}</div>
    <button className="primary" onClick={()=>create()}><Plus/>New task</button></div>
    {day==='Loading'?<div className="grid2" role="status" aria-label="Loading overview">{[1,2,3,4].map(i=><section key={i} className="skeleton"/>)}</div>:day==='Error'?<section className="empty"><TriangleAlert/><h2>Couldn’t load your overview</h2><p>Try again to reload tasks and search data.</p><button className="primary" onClick={()=>scenario(scenarios[0])}>Retry</button></section>:<>
    {day==='Data issues'&&<button className="notice" onClick={()=>setPanel('Clients')}><TriangleAlert/>Search Console · Preliminary, missing or incomplete periods excluded. <ChevronRight/></button>}
    {role===2&&agency}
    {role===1&&next!==undefined&&<section className="next"><div><small>{work[next].started?'In progress':'Up next'} · {clients[work[next].client]} · Due {work[next].due}</small><h2>{work[next].title}</h2></div><button className="primary" onClick={()=>{update(next,{started:true});view(next)}}><Play/>{work[next].started?'Resume':'Start task'}</button></section>}
    <div className="grid2">{role===1?<>{queue}{signals}</>:<>{signals}{queue}</>}</div>
    {role!==2&&agency}</>}
    </main>
    <dialog ref={dialog} aria-label={panel} onCancel={()=>setPanel(undefined)} onClick={e=>{if(e.target===dialog.current)setPanel(undefined)}}>
    <article><header><h2>{panel}</h2><button aria-label="Close" onClick={()=>setPanel(undefined)}><X size={20}/></button></header>
    {panel==='New task'?<form onSubmit={e=>{e.preventDefault();if(!draft.title.trim())return;setWork([...work,draft]);setFilter('Open');view(work.length)}}>
      <label>Task title<input required pattern=".*\S.*" value={draft.title} onChange={e=>setDraft({...draft,title:e.target.value})}/></label>
      <label>Client<select disabled={!!draft.evidence} value={draft.client} onChange={e=>setDraft({...draft,client:+e.target.value})}>{clients.map((c,i)=><option value={i} key={c}>{c}</option>)}</select></label>
      {draft.evidence&&<p>{draft.evidence}</p>}
      <label>Assigned to<select value={draft.person} onChange={e=>setDraft({...draft,person:+e.target.value})}>{people.map((c,i)=><option value={i} key={c}>{c}</option>)}</select></label>
      <label>Due date<input required type="date" value={draft.due} onChange={e=>setDraft({...draft,due:e.target.value})}/></label>
      <button className="primary">Create task</button></form>:
    panel==='Task details'&&active?<><h2>{active.title}</h2><button className="link" onClick={()=>inspect(active.client)}>{clients[active.client]}<ChevronRight/></button><p>{people[active.person]} · Due {active.due}</p><p>{active.evidence}</p>
    <strong role="status">{active.done?'Completed':active.started?'In progress':'Open'}</strong>
    {active.person===3&&<button className="link" onClick={()=>update(index,{person:role})}>Assign to me</button>}
    {!active.started&&!active.done&&<button className="primary" onClick={()=>update(index,{started:true})}>Start task</button>}
    <button className="action" onClick={()=>update(index,{done:!active.done})}>{active.done?'Reopen task':'Complete task'}</button></>:
    !ready?<p>Overview data unavailable.</p>:
    panel==='Clients'?<><p>Organic clicks · {period} vs. {comparison}</p>{rows.map(clientRow)}</>:
    panel==='Client overview'?<><h2>{selected.name}</h2><p>Search Console · {period} vs. {comparison}</p>
    {selected.issue?<p>{selected.issue}{['Preliminary','No prior period'].includes(selected.issue)?' · '+fmt(selected.current)+' clicks':' · Check the Search Console connection.'}</p>:<>
    <div className="metric">{fmt(selected.current)} clicks <Delta n={selected.delta}/></div><p>Previous period · {fmt(selected.previous)} clicks</p><Trend values={selected.points} previous={selected.prior}/><div className="legend"><span>{period}</span><span>{comparison}</span></div></>}
    {linked(client)>=0?<button className="primary" onClick={()=>view(linked(client))}>View linked task</button>:<button className="primary" onClick={()=>create(client,!selected.issue&&selected.delta<0)}>{!selected.issue&&selected.delta<0?'Create investigation task':'New task'}</button>}
    <h2>Client tasks</h2>{ordered.filter(i=>work[i].client===client).map(i=>taskRow(i,true))}</>:
    panel==='Team exceptions'?(exceptions.length?exceptions.map(i=>taskRow(i,true)):empty('No team exceptions.')):<><h2>My tasks</h2>{mine.map(i=>taskRow(i))}<h2>Other assignments</h2>{ordered.filter(i=>work[i].person!==role).map(i=>taskRow(i,true))}<button className="link" onClick={()=>create()}>New task</button></>}
    </article></dialog>
  </div>
}
