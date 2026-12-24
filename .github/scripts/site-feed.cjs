const fs=require('node:fs'),assert=require('node:assert/strict')
const repo='viktor005675600-ops/dgs-releases'
const root='https://github.com/'+repo+'/releases/download/'
const read=p=>fs.readFileSync(p,'utf8')
function select(list,current){
 const candidates=[]
 for(const r of list){
  if(r.draft||r.prerelease||!r.published_at)continue
  for(const a of r.assets){
   const m=/^DGS_(\d+)_(\d+)_(\d+)_(ARM64\.apk|ARMv7\.apk|Windows_x64\.zip)$/i.exec(a.name)
   if(m&&+m[3]>current)candidates.push({r,m})
  }
 }
 candidates.sort((a,b)=>+b.m[3]-a.m[3])
 if(!candidates.length)return
 const {r,m}=candidates[0],prefix='DGS_'+m.slice(1,4).join('_')+'_'
 assert(candidates.filter(x=>x.m[3]===m[3]).every(x=>x.r===r&&x.m[1]===m[1]&&x.m[2]===m[2]),'Conflicting releases')
 assert(/^[\w.-]+$/.test(r.tag_name))
 const files=['ARM64.apk','ARMv7.apk','Windows_x64.zip','SHA256.txt'].map(s=>{
  const matches=r.assets.filter(a=>a.name.toLowerCase()===(prefix+s).toLowerCase())
  assert.equal(matches.length,1,'Missing or ambiguous '+s)
  const a=matches[0]
  assert(a.state==='uploaded'&&Number.isSafeInteger(a.size)&&a.size>0)
  assert.equal(a.browser_download_url,root+r.tag_name+'/'+a.name)
  return {url:a.browser_download_url,bytes:a.size}
 })
 const version=m[1]+'.'+m[2]+' ('+m[3]+')'
 const date=new Date(r.published_at).toISOString().slice(0,10)
 const note=(r.body||'').replace(/<!--[\s\S]*?-->/g,'').split(/\r?\n/).map(x=>x.replace(/^[#*>\s-]+/,'').replaceAll('**','').trim()).filter(x=>x&&!/https?:|sha256|<|>|^DGS_/i.test(x)).join(' ').slice(0,900)||'Полные сборки Android и Windows.'
 return {version,date,note,files,id:m[3]}
}
function render(data,x){
 if(x){
 delete data.smartPatch
 const {version,date,note,files}=x
 assert.equal(data.downloads.length,3)
 data.archive.unshift(...data.downloads.map(a=>({...a,title:a.version+' · '+a.title})))
 data.history.unshift([version,date,note])
 data.build=version
 data.downloads=data.downloads.map((a,i)=>({...a,...files[i],version,date}))
 data.checksumsUrl=files[3].url
 }
 return 'window.DGS = '+JSON.stringify(data,null,2).replaceAll('<','\\u003c')+';\n'
}
async function check(a){
 const res=await fetch(a.url,{headers:{Range:'bytes=0-0'},signal:AbortSignal.timeout(25000)})
 await res.body?.cancel()
 assert((res.status===206&&res.headers.get('content-range')==='bytes 0-0/'+a.bytes)||(res.status===200&&Number(res.headers.get('content-length'))===a.bytes),'Download check failed')
}
const publicKey=`-----BEGIN PUBLIC KEY-----
MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAgZL11kMdHsmCwr1rctj2
yXBUqruU7oXy/rDo/wbGfdUZg7mNEvMZmBDLBLjixva+hJ2zdxpXq4auVXZthxm+
elXYqjn+5RlODvZRdMScGf/WgHZ25DNJu5nMGF/qX1TAAu7p+/HhMaawA2XnOHiA
aQd+lyjdQYZNBHnvt0nDeDSlhexnHAGz95BdpSmguW0orUUbS+vD0+bT5n0scNL9
sG7ECLqlrUhsDeWwKPJfPLCi1bwZIOlbqDtnE2ILXq/47437ICAW3i1VtCbS0ITp
Li1PnBj4oGDFOEpinLaWNApsqWmw5vhCldxJrWpzJJgxwlgfL2vdRbuU5R09pOF4
iwIDAQAB
-----END PUBLIC KEY-----`
const number=v=>Number(v.match(/\((\d+)\)$/)[1])
const feedName='DGS_SmartUpdate.json'
function decode(raw){
 assert(Buffer.byteLength(raw)<=131072)
 const f=JSON.parse(raw),b=Buffer.from(f.signed,'base64')
 assert(require('node:crypto').verify('sha256',Buffer.concat([Buffer.from('DGS_SMART_UPDATE_V1\n'),b]),publicKey,Buffer.from(f.signature,'base64')),'Invalid Smart Update signature')
 const d=JSON.parse(b)
 assert(d.channel==='stable'&&d.format===1&&Number.isSafeInteger(d.build)&&d.version==='2.0.'+d.build&&d.notes?.trim()&&Array.isArray(d.assets))
 return d
}
const platforms={'windows-x64':'Windows','android-arm64':'Android 64','android-armv7':'Android 32'}
function patch(data,d,list){
 const base=number(data.downloads[0].version)
 if(d.build<=number(data.build))return
 const files=[]
 for(const [platform,label] of Object.entries(platforms)){
  const a=d.assets.filter(a=>a.kind==='patch'&&a.platform===platform&&a.origins.some(o=>o.base===base)).sort((a,b)=>a.bytes-b.bytes)[0]
  if(!a)continue
  assert(a.url.startsWith(root+'v2.0.'+d.build+'/')&&/^[\w.-]+\.dgspatch$/.test(a.url.slice((root+'v2.0.'+d.build+'/').length)))
  assert(Number.isSafeInteger(a.bytes)&&a.bytes>=128)
  files.push({label,url:a.url,bytes:a.bytes})
 }
 if(!files.length)return
 const release=list.find(r=>r.tag_name==='v2.0.'+d.build)
 if(!release||release.draft||release.prerelease||!release.published_at)return
 for(const f of files)assert(release.assets.some(a=>a.browser_download_url===f.url&&a.size===f.bytes&&a.state==='uploaded'),'Missing patch file')
 const date=new Date(release.published_at).toISOString().slice(0,10)
 const versions=files.map(f=>f.url.slice((root+release.tag_name+'/').length).match(/^DGS_(\d+)_(\d+)_(\d+)_.*\.dgspatch$/))
 const explicit=versions[0]
 if(versions.some(Boolean))assert(explicit&&Number(explicit[3])===d.build&&versions.every(v=>v&&v[1]===explicit[1]&&v[2]===explicit[2]&&Number(v[3])===d.build),'Inconsistent signed patch display version')
 const version=explicit?explicit[1]+'.'+explicit[2]+' ('+d.build+')':data.downloads[0].version.replace(/\(\d+\)$/,'('+d.build+')')
 const unique=[...new Map(files.map(f=>[f.url,f])).values()]
 const size=f=>(f.bytes/1e6).toLocaleString('ru-RU',{maximumFractionDigits:2})+' МБ'
 const info=(files.every(f=>f.bytes===files[0].bytes)?files.map(f=>f.label).join(', ')+' · '+size(files[0]):files.map(f=>f.label+' '+size(f)).join(', '))
 data.build=version
 data.smartPatch={id:d.build,info,base:data.downloads[0].version}
 data.history.unshift([version,date,'Smart Update · '+info+'. '+d.notes.trim()])
 for(const a of unique)data.archive.unshift({title:'Smart Update · '+version,date,bytes:a.bytes,note:files.filter(f=>f.url===a.url).map(f=>f.label).join(', ')+' · через игру'})
 return unique
}
async function run(){
 const list=[]
 const event=JSON.parse(read(process.env.GITHUB_EVENT_PATH))
 const trigger=event.release
 if(trigger?.draft||trigger?.prerelease)return
 const prev=fs.existsSync('site-latest.json')?JSON.parse(read('site-latest.json')):null
 for(let page=1;page<=10;page++){
  const res=await fetch('https://api.github.com/repos/'+repo+'/releases?per_page=100&page='+page,{headers:{Authorization:'Bearer '+process.env.GH_TOKEN},signal:AbortSignal.timeout(20000)})
  assert(res.ok,'Release API '+res.status)
  const batch=await res.json()
  list.push(...batch.filter(r=>!r.draft&&!r.prerelease&&r.published_at))
  if(batch.length<100||list.some(r=>r.assets.some(a=>/^DGS_\d+_\d+_\d+_ARM64\.apk$/i.test(a.name))))break
 }
 const x=select(list,0)
 assert(x,'No complete release')
 const data={build:x.version,downloads:x.files.slice(0,3).map(a=>({...a,version:x.version})),checksumsUrl:x.files[3].url,history:[[x.version,x.date,x.note]],archive:[]}
 const latest=list.filter(r=>/^v2\.0\.\d+$/.test(r.tag_name)&&Number(r.tag_name.slice(5))>+x.id&&r.assets.some(a=>a.name===feedName&&a.state==='uploaded')).sort((a,b)=>Number(b.tag_name.slice(5))-Number(a.tag_name.slice(5)))[0]
 if(latest){
  const res=await fetch(root+latest.tag_name+'/'+feedName,{signal:AbortSignal.timeout(25000)})
  assert(res.ok,'Manifest download '+res.status)
  const d=decode(await res.text())
  assert.equal(latest.tag_name,'v2.0.'+d.build)
  const files=patch(data,d,list)
  if(files)await Promise.all(files.map(check))
  console.log('Verified signed feed',d.build,'compatible files',files?.length||0)
 }
 if(trigger&&/^v2\.0\.\d+$/.test(trigger.tag_name))assert(number(data.build)>=Number(trigger.tag_name.slice(5)),'Release is not ready or incompatible')
 if(prev)assert(number(data.build)>=number(prev.build)&&+x.id>=number(prev.downloads[0].version),'Refusing downgrade')
 await Promise.all(x.files.map(check))
 fs.writeFileSync('site-latest.json',JSON.stringify(data,null,2)+'\n')
 console.log('Verified base',x.version,'current',data.build)
}
run().catch(e=>{console.error(e.message);process.exitCode=1})
