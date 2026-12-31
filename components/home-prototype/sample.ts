export const roles = ['SEO Manager','Team Member','Agency Owner']
export const people = ['Carlos Morones','Abel Miranda','Maya Chen','Unassigned']
export const scenarios = ['Normal day','Heavy day','All clear','Data issues','Loading','Error']
export const clients = ['Harbor Dental','Summit Roofing','Quiet Studio','Bright Path Legal','Northline Plumbing','Fresh Start Co']
export const today = '2026-10-07'
export type Work = {title:string, client:number, due:string, person:number, done?:boolean, started?:boolean, evidence?:string}
export function tasks(day:string) {
  const rows:Work[]=[]
  function add(title:string,client:number,date:number,person:number,evidence?:string){
    rows.push({title,client,due:'2026-10-'+String(date).padStart(2,'0'),person,evidence})
  }
  if(day==='All clear') return rows
  add('Review landing page copy',3,6,0)
  add('Publish local service pages',4,7,0)
  add('Audit internal links',0,7,0)
  add('Prepare monthly search report',2,9,0)
  add('Fix broken redirects',4,5,1)
  add('Investigate organic click decline',1,7,1,'Compare roof repair queries and landing pages with the previous period.')
  add('Update title tags',3,8,1)
  add('Review campaign budget',0,7,2)
  add('Map new service keywords',5,8,3)
  if(day==='Heavy day') clients.forEach((_,i)=>add('Check indexing coverage',i,i+1,i%3))
  return rows
}

// Build a continuous 56-day history so both ranges use the same observations.
export function portfolio(day:string,range:number) {
  return clients.map((name,i)=>{
    const issue=day==='Data issues'?['Preliminary','No prior period','Stale · Sep 12','','','Missing data'][i]:
      day!=='All clear' && i===5?'Missing data':''
    const base=[218,170,106,238,395,93][i]
    const change=day==='All clear'?.29:[-.32,-.19,-.11,.48,day==='Heavy day'?-.15:.27,.12][i]
    const history=Array.from({length:56},(_,j)=>{
      const noise=Math.sin(j*13.72+i*9)*.075+Math.cos(j*4.1+i)*.07+Math.sin(j*2.3)*.055
      return Math.round(base*(1+noise+change*Math.max(0,j-26)/16))
    })
    const points=history.slice(-range)
    const prior=history.slice(-2*range,-range)
    const current=sum(points), previous=sum(prior)
    return {name,i,issue,points,prior,current,previous,delta:100*(current/previous-1)}
  }).sort((a,b)=>Number(!!a.issue)-Number(!!b.issue)||a.delta-b.delta)
}
export function sum(values:number[]){return values.reduce((a,b)=>a+b,0)}
