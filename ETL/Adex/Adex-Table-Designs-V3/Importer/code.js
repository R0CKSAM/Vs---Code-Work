const mo=['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov'],p=[563397,526380,578575,496475,480300,316775,233595,298248,350232,372434,303363],q=[344115,335145,324130,307630,317060,302150,324030,298154,300390,420123,293098]
const reg=['North','West','East','South','Unassigned','GOVT']
const Z=[[2132666,1180303,117316,89410,40860,5470],[2141460,1328779,305433,308775,79706,4505],[2526029,1723753,318054,403422,91635,6070],[2333892,1283905,309087,260439,38848,2655],[2989176,1663586,265337,423024,42796,3640]]
const P=[[2573576,1505216,234912,155215,34145,16710],[1971244,1527173,413010,284543,34412,32480],[2159323,1729869,288520,445513,44914,22760],[2001905,1268800,295064,212252,45504,17825],[2080719,1846416,421688,309230,48747,17808]]
const channels=['India TV','Aaj Tak','News18 India','ABP News','TV9 Bharatvarsh']
const clients=[
['Patanjali Ayurved',631580,111810,999335,559951,'ABP News',77768],
['Govt of Punjab',98910,301130,572788,1087674,'TV9 Bharatvarsh',229020],
['UP Information & PR',245697,442020,516774,907216,'TV9 Bharatvarsh',91763],
['Govt of Haryana',5205,51120,35545,342684,'TV9 Bharatvarsh',105461],
['Govt of Madhya Pradesh',78120,50920,323370,545353,'ABP News',117330],
['JSW MG Motor India',50150,23825,229840,252469,'ABP News',24580],
['Uttarakhand Info & PR',70105,95880,459660,542576,'TV9 Bharatvarsh',72090],
['Mahashiya Di Hatti',43625,53820,323735,327875,'TV9 Bharatvarsh',16415],
['Govt of India',22235,31745,158703,350137,'ABP News',54783],
['GCMMF',65560,57330,330458,287972,'News18 India',14745],
['Ultratech Cement',41940,35865,192900,268128,'News18 India',36788],
['Govt of Uttar Pradesh',5160,9420,380739,1339081,'TV9 Bharatvarsh',546900]]
const accounts=[
['TVS Motor Company',0,352813,'News18 India',115216],
['Berger Paints',7880,184015,'TV9 Bharatvarsh',65455],
['Kia Motors Corporation',0,147165,'News18 India',77865],
['Rungta Mines',0,101860,'ABP News',81550],
['Axis Bank',3840,99685,'News18 India',34530],
['Okaya Power',10020,82842,'ABP News',32630],
['Titan Company',0,74795,'News18 India',40595],
['Rakesh Masala',0,69078,'ABP News',28940],
['Govt of Uttarakhand',3600,67997,'Aaj Tak',40415],
['Star Health & Allied',0,65115,'Aaj Tak',16350],
['Flipkart.com',5885,64353,'News18 India',33068],
['Pepsi Co',5865,60065,'TV9 Bharatvarsh',25035]]
const tab=['Zones','Client movement','Sales shortlist','Monthly trend']
const sum=a=>a.reduce((v,n)=>v+n,0)
const fmt=n=>String(Math.round(Math.abs(n))).replace(/(\d)(?=(\d\d)+\d$)/g,'$1,')
const sg=n=>n<0?'−':n>0?'+':'',delta=n=>sg(n)+fmt(n),pc=(n,d=1)=>sg(n)+Math.abs(n).toFixed(d)+'%',diff=(n,m)=>100*(n/m-1)
const D=[reg.map((name,i)=>[name,P[0][i],Z[0][i],Z[0][i]-P[0][i],diff(Z[0][i],P[0][i])]),
clients.map(([l,a,b,h,k])=>[l,a,b,b-a,100*b/k-100*a/h]),
accounts.map(([l,a,b,c])=>[l,a?'Win back':'Prospect',b,c]),
mo.map((l,i)=>[l,p[i],q[i],q[i]-p[i],diff(q[i],p[i])])]
const labels=[['Zone','2025','2026','Change','YoY %'],['Advertiser','2025','2026','Change','Share change'],['Advertiser','Group','Peer airtime','Top peer'],['Month','2025','2026','Change','YoY %']]
const defaults=[[3,1],[5,-1],[2,-1],[0,1]],selected=[0,0,1,2],titles=['Zone performance','Advertiser movement','Sales opportunities','Monthly airtime']
const info=[
['North and West drove 80.3% of the decline','Together they lost 7,65,823 seconds. North alone accounted for 46.2% of the net loss.','Net airtime lost','9,53,749 sec','−21.10% YoY'],
['Patanjali’s India TV airtime fell 82.3%','Gains from Punjab and UP Information & PR fell 1,21,227 seconds short of covering that loss.','Largest drop in this sample','−5,19,770 sec','Patanjali Ayurved'],
['56 former clients still buy airtime elsewhere','Berger Paints had the most peer airtime among the win-back accounts shown.','Full shortlist','291 accounts','56 win-backs  ·  235 prospects'],
['July and October were the only growth months','March saw the largest drop in seconds. October had the most India TV airtime in 2026.','Months above 2025','2 of 11','Jan–Nov comparison']]
const green='#006b57',mint='#e2f3ec',ink='#162d3b',mut='#506677',blue='#285ab0',sky='#e8f0ff',red='#ac4224',warm='#fff0e8',light='#f1f5f7',line='#dee6ea',white='#ffffff',slate='#93a9bc',teal='#09856f'
function initial(k){return {k,filter:0,by:defaults[k][0],dir:defaults[k][1],page:0,sel:selected[k]}}
const filters=[['All zones','Losses','Gains'],['All','Losses','Gains'],['All','Win back','Prospects'],['All','Losses','Gains']]
function sorted(s){let rows=D[s.k].map((row,i)=>({row,i}))
if(s.filter)rows=rows.filter(({row:r})=>s.k===2?r[1]===(s.filter===1?'Win back':'Prospect'):s.filter===1?r[3]<0:r[3]>0)
const v=o=>s.by===5?Math.abs(o.row[3]):s.k===3&&s.by===0?o.i:o.row[s.by]
return rows.sort((a,b)=>s.dir*(v(a)>v(b)?1:v(a)<v(b)?-1:0))}
function step(s,action){let [name,arg]=action.split(':'),n=Number(arg)
if(name==='tab')return initial(n)
if(name==='row')s.sel=n
if(name==='filter'){s.filter=n;s.page=0;s.sel=sorted(s)[0].i}
if(name==='sort'){s.dir=s.by===n?-s.dir:n===0?1:-1;s.by=n;s.page=0;s.sel=sorted(s)[0].i}
if(name==='page'){s.page=n;s.sel=sorted(s)[6*n].i}
if(name==='reset')return initial(s.k)
return s}
function view(s){
const k=s.k,all=sorted(s),r=D[k][s.sel],index=s.sel
let root={type:'group',name:tab[k],x:0,y:0,w:1440,h:900,kids:[]},box=root
const add=o=>box.kids.push(o)
function group(name,x,y,w,h,action,fn){let par=box;box={type:'group',name,x,y,w,h,action,kids:[]};par.kids.push(box);fn();box=par}
const R=(x,y,w,h,c,rad=0,stroke='')=>add({type:'rect',x,y,w,h,c,rad,stroke})
const T=(x,y,l,z=16,c=ink,b=500,a=0)=>add({type:'text',x,y,l:String(l),z,c,b,a})
const B=(x,y,l,z=16,c=ink)=>T(x,y,l,z,c,700),M=(x,y,l,z=15,c=ink,b=600)=>T(x,y,l,z,c,b,.5),E=(x,y,l,z=16,c=ink,b=700)=>T(x,y,l,z,c,b,1)
const H=(x,y,w)=>R(x,y,w,1,line)
const note=(x,y,l,z=14)=>T(x,y,l,z,mut)
const pill=(x,y,w,h,l,c,f)=>{R(x,y,w,h,f,7);M(x+w/2,y+h/2,l,14,c,600)}
const seg=(x,y,X,Y,c,wd)=>add({type:'seg',x,y,X,Y,c,wd})
const dot=(x,y,r,c)=>add({type:'dot',x,y,r,c})
R(0,0,1440,900,'#f3f6f8')
group('Header',0,0,1440,72,'',()=>{
R(0,0,1440,72,white);H(0,71,1440);B(34,36,'INDIA TV',22);R(148,21,1,30,line);B(163,36,'Adex',21,green)
tab.forEach((l,i)=>{let xx=[264,374,560,736][i],w=[91,171,157,161][i];group(l,xx,0,w,72,'tab:'+i,()=>{M(w/2,36,l,16,k===i?green:mut,k===i?700:500);if(i===k)R(9,68,w-18,4,green,2)})})
E(1227,36,'Jan–Nov 2026',15,ink,600)
group('Export CSV',1251,16,154,40,'csv',()=>pill(0,0,154,40,'Export CSV  ↓',white,green))})
B(35,114,titles[k],30);E(1404,114,'India TV    /    Jan–Nov 2026 vs Jan–Nov 2025    /    5 channels',15,mut,500)
group('Report insight',35,150,1370,130,'',()=>{
R(0,0,1370,130,white,15,line);R(0,23,5,84,k===2?blue:green,3)
const [a,b,l,v,d]=info[k];T(26,30,'KEY FINDING',12,k===2?blue:green,700);B(26,64,a,25);note(26,99,b,16)
R(996,20,1,90,line);note(1026,29,l,15);B(1025,68,v,32,k===1?red:k===2?blue:ink);T(1026,104,d,15,k===0?red:mut,600)})
group('Comparison table',35,299,908,567,'',()=>{
R(0,0,908,567,white,16,line)
B(23,36,['Zone airtime','India TV airtime','Advertisers','Airtime by month'][k],21)
if(k===0&&(s.by!==3||s.dir!==1)&&!s.filter)group('Reset view',411,18,112,36,'reset',()=>M(56,18,'Reset view',14,green))
let tx=534
filters[k].forEach((l,i)=>{let w=[112,111,123][i];group(l,tx,18,w,36,'filter:'+i,()=>{if(i===s.filter)R(0,0,w,36,k===2?sky:mint,8);M(w/2,18,l,15,i===s.filter?k===2?blue:green:mut,i===s.filter?700:500)});tx+=w+1})
note(23,69,['Seconds by zone  ·  Largest losses first','12 selected accounts  ·  Seconds and share change','12 of 291 accounts  ·  All peer airtime in seconds','Seconds per month  ·  Year-on-year change'][k].replace('Largest losses first',s.by===3&&s.dir===1&&s.filter!==2?'Largest losses first':'2026 vs 2025'))
const pts=k===2?[26,410,610,878]:k===1?[26,382,535,714,879]:[26,322,500,705,876]
R(15,94,878,46,'#edf2f5',7)
labels[k].forEach((l,j)=>{let mark=s.by===j?(s.dir===-1?' ↓':' ↑'):s.by===5&&j===3?' ↕':'';let x=pts[j],y=117
group('Sort by '+l,j?x-143:20,94,j?148:155,46,'sort:'+j,()=>T(j?143:6,23,l+mark,14,s.by===j||s.by===5&&j===3?green:mut,600,j?1:0))})
all.slice(6*s.page,6*s.page+6).forEach(({row:o,i},j)=>{
let on=i===index
group('Inspect '+o[0],15,141+j*57,878,57,'row:'+i,()=>{
if(on){R(0,0,878,57,'#ebf2ff',7);R(0,6,4,45,blue,2)}
B(11,28,o[0],k===1?16:17,on?blue:ink)
if(k===2){pill(pts[1]-122,13,107,31,o[1],o[1]==='Prospect'?blue:green,o[1]==='Prospect'?sky:mint);E(pts[2]-15,28,fmt(o[2]),18);E(pts[3]-15,28,o[3],15,mut,500)}
else{
E(pts[1]-15,28,fmt(o[1]),16,mut,500);E(pts[2]-15,28,fmt(o[2]),18)
E(pts[3]-15,28,delta(o[3]),17,o[3]<0?red:green)
let c=o[4]<0?red:green
E(pts[4]-15,28,k===1?sg(o[4])+Math.abs(o[4]).toFixed(2)+' pp':pc(o[4],2),16,c,600)}
H(9,56,859)})})
let num=all.length,pg=s.page
if(k===0&&!s.filter){
R(15,491,878,56,light,7);B(26,519,'All zones',17);E(322,519,'45,19,774',16,mut);E(500,519,'35,66,025',18);E(705,519,'−9,53,749',17,red);E(876,519,'−21.10%',16,red)
}else{
note(24,524,'Showing '+(1+6*pg)+'–'+Math.min(6+6*pg,num)+' of '+num+(k===1||k===2?' sample accounts':' rows'))
if(k===1&&s.by===5)M(455,524,'Sorted by size of change',14,mut,500)
group('Restore original view',629,506,110,37,'reset',()=>M(55,19,'Reset view',14,green))
;[-1,1].forEach((d,i)=>{let ok=d<0?pg>0:(pg+1)*6<num;group(i?'Next page':'Previous page',752+i*59,506,50,36,ok?'page:'+(pg+d):'',()=>{R(0,0,50,36,ok?ink:light,8);M(25,17,i?'→':'←',19,ok?white:slate)})})}
})
group('Selected row details',961,299,444,567,'',()=>{
R(0,0,444,567,white,16,line);T(22,34,k===0?'SELECTED ZONE':k===3?'SELECTED MONTH':'SELECTED ADVERTISER',12,blue,700)
B(21,78,k===3?['January','February','March','April','May','June','July','August','September','October','November'][index]:r[0],r[0].length>20?22:29)
const panel=(v,l,c)=>{R(21,112,402,97,light,10);B(37,148,v,29,c);note(38,184,l,15)}
const lineItem=(y,l,v,c=ink)=>{note(22,y,l,15);E(421,y,v,16,c);H(23,y+23,397)}
if(k===0){
const zoneRows=channels.map((l,i)=>[l,Z[i][index]]).sort((a,b)=>b[1]-a[1])
const rank=zoneRows.findIndex(o=>o[0]==='India TV')+1
panel(delta(r[3])+' sec',Math.abs(100*r[3]/953749).toFixed(1)+'% of the net decline '+(r[3]<0?'came from this zone.':'was offset here.'),r[3]<0?red:green)
B(22,250,'Airtime by channel',17);E(421,250,'2026 seconds',14,mut,500)
zoneRows.forEach(([n,v],i)=>{let y=292+i*43,hi=n==='India TV';if(hi)R(15,y-19,414,38,mint,6);T(25,y,i+1,14,mut);T(54,y,n,15,hi?green:ink,hi?700:500);E(420,y,fmt(v),16,hi?green:ink)})
H(22,490,398);B(22,528,'India TV ranks '+rank+' of 5 in '+r[0]+'.',16,green)
}else if(k===1){
let [l,a,b,h,m,peer,g]=clients[index]
panel(delta(b-a)+' sec',pc(diff(b,a),1)+' vs the same period in 2025',b<a?red:green)
B(22,250,'India TV share of client airtime',17)
;[a/h,b/m].forEach((v,j)=>{let y=292+j*42;note(22,y,2025+j);R(78,y-6,249,12,light,5);R(78,y-6,Math.max(2,249*v),12,j?teal:slate,4);E(421,y,(v*100).toFixed(2)+'%',16,j?green:mut)})
lineItem(393,'All channels · 2025',fmt(h)+' sec');lineItem(441,'All channels · 2026',fmt(m)+' sec')
note(22,493,'Biggest peer gain');B(22,527,peer,17);E(422,527,delta(g)+' sec',17,blue)
}else if(k===2){
let [l,a,b,c,d]=accounts[index]
panel(fmt(b)+' sec','Airtime across four peers in 2026',blue)
lineItem(251,'Sales group',r[1],a?green:blue);lineItem(301,'India TV · 2025',a?fmt(a)+' sec':'No airtime');lineItem(351,'India TV · 2026','No airtime');lineItem(401,'Top channel',c);lineItem(451,'On '+c,fmt(d)+' sec')
R(20,491,404,55,mint,9);M(222,519,a?'Review the previous booking before outreach.':'Use the top channel to guide the first call.',15,green)
}else{
panel(delta(r[3])+' sec',pc(r[4],2)+' compared with '+r[0]+' 2025',r[3]<0?red:green)
B(22,253,'Airtime by month',17);note(22,282,'India TV · seconds in lakhs')
const x=i=>59+i*35.4,y=n=>450-(n-200000)/2950
;[2,4,6].forEach(n=>{H(55,y(n*1e5),361);note(24,y(n*1e5),n,13)})
rectMark()
function rectMark(){R(x(index)-1,303,2,153,'#b0bfd2')
;[p,q].forEach((a,j)=>{let c=j?teal:slate;a.forEach((v,i)=>{if(i)seg(x(i-1),y(a[i-1]),x(i),y(v),c,j?3:2)});a.forEach((v,i)=>dot(x(i),y(v),index===i?6:2.6,c))})}
mo.forEach((l,i)=>M(x(i),475,l,12,mut));dot(87,524,5,slate);T(101,524,'2025',14,mut);dot(188,524,5,teal);T(202,524,'2026',14,green);E(421,524,mo[index]+' selected',13,blue)
}
})
note(36,885,k===1?'pp = percentage points. Share is India TV’s portion of each advertiser’s airtime across all five channels.':k===2?'Win back = former India TV client now on peers. Prospects did not advertise on India TV in either period.':'Airtime is measured in seconds of advertising. Both years cover January to November.',13)
E(1403,885,'Select a row for details',13,mut,500)
return root}
async function build(){
const styles={400:'Regular',500:'Medium',600:'Semi Bold',700:'Bold'}
for(const key of Object.keys(styles))await figma.loadFontAsync({family:'Inter',style:styles[key]})
const page=figma.createPage()
page.name='Adex · Table designs V3'
await figma.setCurrentPageAsync(page)
const paint=c=>[{type:'SOLID',color:{r:parseInt(c.slice(1,3),16)/255,g:parseInt(c.slice(3,5),16)/255,b:parseInt(c.slice(5,7),16)/255}}]
function add(parent,o){
let n,x=o.x,y=o.y
if(o.type==='group'){
n=figma.createFrame();n.name=o.name;n.resize(o.w,o.h);n.clipsContent=false;n.fills=[]
}else if(o.type==='text'){
n=figma.createText();n.fontName={family:'Inter',style:styles[o.b]};n.fontSize=o.z;n.textAutoResize='WIDTH_AND_HEIGHT'
n.letterSpacing={unit:'PIXELS',value:o.z>=22?-o.z*.037:o.z===12?.9:-o.z*.018}
n.characters=o.l;n.fills=paint(o.c);n.name=o.l;x-=n.width*o.a;y-=n.height/2
}else if(o.type==='rect'){
n=figma.createRectangle();n.resize(o.w,o.h);n.cornerRadius=Math.min(o.rad,o.w/2,o.h/2);n.fills=paint(o.c);n.name=o.h===1||o.w===1?'Divider':'Surface'
if(o.stroke){n.strokes=paint(o.stroke);n.strokeWeight=1}
}else if(o.type==='dot'){
n=figma.createEllipse();n.name='Marker';n.resize(o.r*2,o.r*2);n.fills=paint(o.c);x-=o.r;y-=o.r
}else{
let l=Math.min(x,o.X)-3,t=Math.min(y,o.Y)-3
n=figma.createNodeFromSvg('<svg xmlns="http://www.w3.org/2000/svg" width="'+(6+Math.abs(x-o.X))+'" height="'+(6+Math.abs(y-o.Y))+'"><path d="M '+(x-l)+' '+(y-t)+' L '+(o.X-l)+' '+(o.Y-t)+'" stroke="'+o.c+'" stroke-width="'+o.wd+'" stroke-linecap="round" fill="none"/></svg>');n.name='Trend line';x=l;y=t
}
parent.appendChild(n);n.x=x;n.y=y
if(o.kids)for(const child of o.kids)add(n,child)
return n
}
const frames=tab.map((t,i)=>{const root=view(initial(i));root.name='0'+(i+1)+' / '+t;root.x=(i%2)*1536;root.y=Math.floor(i/2)*996;return add(page,root)})
figma.viewport.scrollAndZoomIntoView([frames[0]])
}
build().then(()=>figma.closePlugin('4 editable Adex V3 frames created.')).catch(e=>figma.closePlugin(String(e)))
