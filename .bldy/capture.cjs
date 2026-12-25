const {chromium}=require("playwright");
(async()=>{
const b=await chromium.launch({channel:"chrome"});
try {
const p=await b.newPage({viewport:{width:1220,height:750},deviceScaleFactor:2,reducedMotion:"reduce"});
const time=n=>new Date(Date.now()-60000*n).toISOString()
const dates={createdAt:time(120),updatedAt:time(3)}
const projects=["Trailhead","Field Notes","Studio website"].map((name,i)=>({...dates,id:"p"+i,name,path:"/Projects/"+name,folders:[],kind:"web",isGitRepo:true,gitBranch:"main",description:"",updatedAt:time(3+40*i)}))
const threads=["Search saved trails","Offline map tiles","Trail details on mobile"].map((title,i)=>({...dates,id:"t"+i,title,projectId:"p0",providerId:"codex",model:"gpt-5.4",mode:"default",thoughtLevel:"high",consultationDepth:"auto",isRunning:false,hasUnread:false,updatedAt:time(3+i*28)}))
const experts=["Project Manager","Web & Frontend","UI/UX & Product Design","Testing & QA"].map((name,i)=>({...dates,id:"e"+i,name,role:i?"specialist":"manager",slug:["project-manager","web-frontend","ui-ux-design","testing-qa"][i],avatar:["captain","pixel","muse","scout"][i],color:["#9883ef","#69aefc","#fc8ea3","#57ccad"][i],field:["Project planning","React and TypeScript","Product design","Browser testing"][i],summary:["Coordinate the team and review changes.","Build responsive interfaces in React.","Review layout and accessibility.","Test critical flows across devices."][i],category:"engineering",triggers:[],referenceCount:0,playbookBytes:2000,memoryBytes:0,autoConsult:true}))
const messages=["Can hikers search their saved trails without a signal? Make sure typing “pena” finds Peña Ridge, too.","Search now runs on the device. Typing **pena** finds **Peña Ridge** and keeps the original spelling in the results.\n\nI checked partial names, accents and empty results with the network disabled. All four tests passed."].map((content,i)=>({content,id:"m"+i,threadId:"t0",role:i?"assistant":"user",thoughts:"",attachments:[],consultations:i?experts.map(e=>({...e,expertId:e.id,reason:e.field,brief:e.summary,mode:"fast_grounded",citations:[],durationMs:1200})):[],toolCalls:[],status:"done",createdAt:time(i?3:6),providerId:"codex",model:"gpt-5.4",turnPlan:i?{...dates,startedAt:time(6),source:"provider",threadId:"t0",messageId:"m1",steps:["Search the local trail index","Match names with or without accents","Verify results in airplane mode"].map((title,id)=>({id:String(id),title,status:"done"}))}:null}))
const provider={providerId:"codex",providerName:"Codex",installed:true,authenticated:true,acpConnected:true,models:[{id:"gpt-5.4",name:"GPT-5.4",label:"GPT-5.4"}],thoughtLevels:[],modes:[],defaultModel:"gpt-5.4",defaultMode:"default",authMethods:[],quotaGroups:[],commands:[]}
const data={"/projects/p0/generated-files":{files:[]},"/projects/p0/changes":{changes:[{path:"src/search.ts",status:"M",staged:false,unstaged:true,additions:3,deletions:1,diff:`diff --git a/src/search.ts b/src/search.ts
--- a/src/search.ts
+++ b/src/search.ts
@@ -1,3 +1,5 @@
 function search(query: string) {
-  return fetchTrails(query)
+  const key = (s: string) =>
+    normalize(s.toLowerCase())
+  return saved.filter(t => key(t.name).includes(key(query)))
 }`}],branch:"main",isGitRepo:true},"/voice/status":null,"/archive/count":{totalCount:0},"/projects":projects,"/projects/p0/threads":threads,"/projects/p0/experts":experts,"/threads/t0":{thread:threads[0],messages,pendingPermissions:[]},"/providers":{activeProviderId:"codex",providers:[provider]},"/automations":{tasks:[],runs:[]},"/settings/app":null,"/projects/p0/qa-jobs":{jobs:[]}}
p.on("pageerror",e=>console.log(e.message))
await p.routeWebSocket("**/*",()=>{})
await p.route("**/*",r=>{const u=new URL(r.request().url());if(u.origin!=="http://127.0.0.1:4192")return r.abort();if(!u.pathname.startsWith("/api/"))return r.fulfill({path:".bldy/app-preview"+(u.pathname==="/"?"/index.html":u.pathname)});const path=u.pathname.slice(4);if(path==="/client-error")console.log(r.request().postData().slice(0,450));return r.fulfill({contentType:"application/json",body:JSON.stringify(path in data?data[path]:[])})})
await p.goto("http://127.0.0.1:4192/?setup=0")
const snap=async name=>{await p.waitForTimeout(850);console.log((await p.locator("body").innerText()).slice(640,980));await p.screenshot({path:".bldy/"+name+".png"})}
await snap("workspace")
p.setDefaultTimeout(2000)
await p.getByText("Changes",{exact:true}).first().click()
await p.getByText("src/search.ts",{exact:true}).first().click()
await snap("changes")
await p.getByText("Summary",{exact:true}).first().click()
await p.getByText("Manage",{exact:true}).first().click()
await snap("experts")
}finally{await b.close()}
})()
