import {parseHTML} from 'linkedom'
import assert from 'node:assert/strict'
import {readFileSync,writeFileSync} from 'node:fs'
import {scheduleDestination} from '../../src/shared/orbitX'
import {previewSchedule} from '../../src/server/scheduleParser'
const {window}=parseHTML('<html><body><main></main></body></html>')
Object.assign(globalThis,{window,document:window.document,requestAnimationFrame:(fn:any)=>fn()})
window.HTMLElement.prototype.scrollIntoView=()=>{}
Object.assign(globalThis,{reportError:(err:Error)=>{throw err}})
Object.assign(document,{oninput:null})
const {createElement}=await import('react')
const {createRoot}=await import('react-dom/client')
const {flushSync}=await import('react-dom')
const {CommandPalette}=await import('../../src/client/components/CommandPalette')
const {api}=await import('../../src/client/lib/api')
api.searchGlobal=async()=>({threads:[],messages:[]}) as any
const root=createRoot(document.querySelector('main')!)
let selected=''
const props={open:true,projects:[{id:'a',name:'Atlas',path:'/Atlas',isGitRepo:true}],activeProjectId:'a',activeThreadId:'t',threads:[],automations:[],...Object.fromEntries(readFileSync('src/client/components/CommandPalette.tsx','utf8').match(/\bon[A-Z]\w+/g)!.map(k=>[k,()=>{selected=k}]))}
flushSync(()=>root.render(createElement(CommandPalette,props as any)))
const input=document.querySelector('input')!
const setter=Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype,'value')!.set!
function search(q:string){
 flushSync(()=>{setter.call(input,q);input.dispatchEvent(new window.Event('input',{bubbles:true}))})
 return Array.from(document.querySelectorAll<HTMLElement>('[role=option]'))
}
assert.equal(search('worktree').length,1)
assert.equal(search('zzzzzzz').length,0)
const tasks:Record<string,string[]>={
 project:['onOpenNewProject','import folder','open repo','add project','open folder','new workspace','project'],
 chat:['onCreateThread','ask a question','new chat','new thread','start chat','create conversation','thread'],
 handoff:['onOpenHandoff','where did I leave off','project summary','handoff','last session','continuity log','handoff'],
 undo:['onOpenRewind','undo changes','roll back','rewind','undo','restore files','rewind'],
 cost:['onShowThreadCost','how much did this cost','token usage','thread cost','spending','cost','cost'],
 share:['onExportThread','share chat','save conversation','export thread','download chat','export markdown','export'],
 team:['onOpenExperts','add expert','manage agents','expert squad','edit team','specialists','experts'],
 forum:['onOpenForum','ask the team','team discussion','team forum','debate','roundtable','forum'],
 schedule:['onCreateAutomation','run every morning','recurring task','new scheduled automation','daily task','cron','schedule'],
 branch:['onCreateWorktreeThread','try changes separately','new branch','worktree','parallel task','isolated thread','worktree'],
 archive:['onOpenArchive','get chat back','deleted threads','archive','trash','restore','archive'],
 x:['timeline','what goes out on Orbit X today','show my Orbit X queue today','check orbit x','anything scheduled on Orbit X today?','show scheduled posts on Orbit X today','check orbit x']
}
const roles:Record<string,string>={
 student:'project chat undo',founder:'chat cost team',engineer:'branch undo handoff',
 designer:'chat share undo',lead:'team forum handoff',writer:'project share archive',
 marketer:'chat x schedule',creator:'x share cost',operations:'schedule cost archive',consultant:'project team handoff'}
function probe(key:string,q:string){
 if(key==='x')return scheduleDestination(q,null)==='timeline'?1:0
 const options=search(q)
 for(const [i,el] of options.entries()){
   selected=''
   el.click()
   assert(selected)
   if(selected===tasks[key][0]) return i+1
 }
 return 0
}
const rows=[]
let id=0
for(const [role,journey] of Object.entries(roles)){
 for(let n=0;n<100;n++){
  await new Promise(resolve=>setImmediate(resolve))
  id++
  const level=['first visit','occasional','regular','power'][n%4]
  // Mix of phrases shifts toward product terminology with familiarity.
  const mix=[[0,0,3,1,4],[0,3,1,4,2],[3,1,4,2,2],[1,4,2,2,2]][n%4]
  for(const [j,key] of journey.split(' ').entries()){
   const q=tasks[key][1+mix[(Math.floor(n/4)+(j+1)*Math.floor(n/20)+j)%5]]
   const rank=probe(key,q)
   const retry=rank?'':tasks[key][6]
   const recovered=retry?probe(key,retry):0
   rows.push({id,role,level,key,q,rank,retry,recovered})
  }
 }
}
root.unmount()
assert.equal(id,1000)
assert.equal(rows.length,3000)
for(const field of ['key','level','role'] as const){
 for(const value of new Set(rows.map(r=>r[field]))){
 const a=rows.filter(r=>r[field]===value)
 console.log(value,a.length,a.filter(r=>r.rank).length,a.filter(r=>r.rank===1).length,a.filter(r=>r.recovered).length)
 }}
console.log('all',rows.filter(r=>r.rank).length,rows.filter(r=>r.rank===1).length,rows.filter(r=>r.recovered).length)
const previews=[]
for(const row of rows.filter(r=>r.key==='schedule')){
 const hour=row.id%12+7
 const spec={scheduleType:'daily' as const,timeOfDay:String(hour).padStart(2,'0')+':00'}
 const result=previewSchedule(spec,3,new Date(2026,11,23,12))
 const expected=[0,1,2].map(i=>new Date(2026,11,23+Number(hour<=12)+i,hour).toISOString())
 assert.deepEqual(result.nextRuns,expected)
 previews.push({id:row.id,...spec,...result})
}
console.log('previews',previews.length)
writeFileSync(new URL('attempts.csv',import.meta.url),[Object.keys(rows[0]),...rows.map(r=>Object.values(r))].map(a=>a.join(',')).join('\n')+'\n')
writeFileSync(new URL('previews.json',import.meta.url),JSON.stringify(previews,null,2))
