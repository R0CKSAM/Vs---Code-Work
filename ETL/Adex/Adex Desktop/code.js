async function loadDashboard(){
const shapes={chev:'M6 9l6 6 6-6',arrow:'M5 12h14m-6-6 6 6-6 6',down:'M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4',filter:'M3 7h6m4 0h8M3 17h10m4 0h4M9 4v6h4V4ZM13 14v6h4v-6Z',grid:'M3 3h7v7H3ZM14 3h7v7h-7ZM3 14h7v7H3ZM14 14h7v7h-7Z',chart:'M3 3v18h18M8 16V9m5 7V5m5 11v-4',pin:'M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 1 1 16 0ZM15 10a3 3 0 1 1-6 0a3 3 0 1 1 6 0',people:'M14 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0M2 21v-2c0-6 16-6 16 0v2m-1-17q7 4 0 8m2 3q4 1 3 6',target:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M17 12a5 5 0 1 1-10 0 5 5 0 1 1 10 0M12 11v2',list:'M4 3h16v18H4ZM8 8h8m-8 4h8m-8 4h5',rise:'M3 17l7-7 4 4 7-9m-7 0h7v7',calendar:'M3 5h18v16H3ZM7 3v5m10-5v5M3 11h18',table:'M3 4h18v16H3ZM3 10h18M3 15h18M10 10v10',reset:'M4 10a8 8 0 1 1 1 7M4 4v6h6',expand:'M6 18 18 6M8 6h10v10'}
shapes.home='M3 10l9-7 9 7v10h-6v-7H9v7H3Z'
const ink='#102c3c',mut='#526774',sub='#70828b',line='#dce6e8',paper='#ffffff',bg='#f3f7f8',green='#006953',teal='#07856b',mint='#e2f4ed',blue='#305eab',sky='#eaf2ff',red='#ac461d',amber='#d87a4a',cream='#fff1e7',steel='#8aa8bc',navy='#193952'
const C=[['TV9 Bharatvarsh',4724608,5387559,1,1],['News18 India',4690899,5068963,2,2],['ABP News',3841350,4228826,5,3],['Aaj Tak',4262862,4168658,4,4],['India TV',4519774,3566025,3,5]]
const tabs=['Overview','Zones','Advertisers','Opportunities','Sales Analysis','Sales Growth','Data tables']
const pages=tabs.concat(['Yearly zone performance','Monthly airtime','Filters','Agency & zone details','Export CSV','Reset filters','Channel scorecard','Overview • Sales brief','Advertiser overlap','Yearly zone performance • Share','Yearly zone performance • Buyers','Zones • North','Zones • West','Filters • Pending','Yearly zone performance • All metrics'])
const fmt=n=>String(n).replace(/(\d)(?=(\d\d)+\d$)/g,'$1,'),sign=n=>(n<0?'−':'+')+Math.abs(n).toFixed(2)
const screens=[],masters={};let root,parent,idx
function add(type,name,x,y,w,h,o={}){let obj={type,name,x,y,w,h,...o};if(parent)parent.kids.push(obj);return obj}
function group(name,x,y,w,h,fn,fill='',r=0,stroke='',go=-1,comp=''){
let orig=parent;let j=add('frame',name,x,y,w,h,{kids:[],fill,r,stroke,go,comp});parent=j;fn();parent=orig;if(comp&&!masters[comp])masters[comp]=j;return j}
function R(x,y,w,h,fill,r=0,stroke='',name='Surface'){return add('rect',name,x,y,w,h,{r,fill,stroke})}
function L(x,y,w,h=1,c=line){R(x,y,w,h,c,0,'','Divider')}
function O(x,y,r,fill,stroke=''){add('dot','Point',x-r,y-r,2*r,2*r,{fill,stroke})}
function T(x,y,str,z=15,c=ink,b=500,al='start',ls=-.22){add('txt',String(str),x,y,0,0,{str:String(str),z,fill:c,b,al,ls})}
const B=(x,y,s,z=16,c=ink)=>T(x,y,s,z,c,700,'start',-z*.027),end=(x,y,s,z=15,c=ink,b=700)=>T(x,y,s,z,c,b,'end',-z*.016),M=(x,y,s,z=15,c=ink,b=700)=>T(x,y,s,z,c,b,'middle',-z*.016),N=(x,y,s,z=14,c=mut)=>T(x,y,s,z,c,500),cap=(x,y,s,c=mut)=>T(x,y,s.toUpperCase(),11.5,c,700,'start',1.02)
const I=(k,x,y,c=mut,n=18)=>add('svg',k,x,y,n,n,{svg:'<svg xmlns="http://www.w3.org/2000/svg" width="'+n+'" height="'+n+'" viewBox="0 0 24 24"><path d="'+shapes[k]+'" fill="none" stroke="'+c+'" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"/></svg>'})
function arrow(x,y,w,s,go,c=green){group(s,x,y-22,w,33,()=>{end(w-24,22,s,14,c);I('arrow',w-18,8,c,17)},'',0,'',go)}
function button(x,y,w,s,i='',go=-1,solid=false){let c=solid?paper:ink;group(s||i,x,y,w,36,()=>{if(i)I(i,s?13:w/2-9,9,c);if(s)M(w/2+(i?11:0),23,s,14,c,600)},solid?green:paper,8,solid?'':line,go,'Button / '+(s||i)+(solid?' / Primary':'')+w)}
function chip(x,y,w,s,c=green,f=mint){R(x,y,w,27,f,8);M(x+w/2,y+18,s,13,c)}
function box(x,y,w,h,s,fn,act='',go=-1,fill=paper){group(s,x,y,w,h,()=>{B(21,34,s,19);if(act)arrow(w-226,33,205,act,go);fn()},fill,15,line)}
function logo(){B(0,23,'INDIA',24,ink);O(38,14,5.1,'#efa039');B(72,14,'TV',12);L(98,3,1,25);B(111,22,'Adex',19,green)}
function shell(i,active,head,filtered=''){
idx=i;parent=null;root=add('frame',pages[i],0,0,1600,900,{kids:[],fill:bg});screens[i]=root;parent=root
group('Navigation',0,0,188,900,()=>{
group('India TV Adex',15,20,160,30,logo,'',0,'',0,'Brand / India TV Adex')
L(0,69,188);cap(18,105,'Performance');cap(18,290,'Sales')
tabs.forEach((n,t)=>{let yes=active===t;
group(n,9,[120,166,212,306,352,398,478][t],170,41,()=>{if(yes)R(0,4,3,33,green,2);I(['home','pin','people','target','chart','rise','table'][t],10,11,yes?green:mut,19);T(40,26,n,14.5,yes?green:ink,yes?700:500)},yes?mint:'',8,'',t,'Navigation / '+n+(yes?' / Selected':''))})
L(16,460,156)
group('Comparison channels',16,630,158,193,()=>{cap(0,15,'5 channels');[4,0,1,2,3].forEach((j,l)=>{O(5,43+30*l,3.5,j===4?green:steel);T(18,48+30*l,C[j][0],13.5,j===4?green:mut,j===4?700:500)})},'',0,'',13,'Comparison / Selected channels')
L(15,832,158);O(34,866,17,mint);M(34,871,'S',14,green);B(61,871,'Sales team',14)
},paper)
L(187,0,1,900);R(188,0,1412,69,paper);L(188,69,1412)
B(211,44,head,26);button(1093,16,188,'Jan–Nov 2026','calendar',9);button(1291,16,120,'Filters','filter',9);button(1421,16,42,'','reset',12);button(1473,16,105,'CSV','down',11,true)
B(211,101,'India TV',15,green);N(293,101,'Jan–Nov 2026  vs  Jan–Nov 2025      /      5 channels      /      Inhouse #N/A'+(filtered?'      /      '+filtered:''),14)
}
function screen(i,fn){shell(i,i,tabs[i]);fn()}
function navTabs(x,y,items,sel){let a=x;items.forEach(([l,w,d],i)=>{group(l,a,y,w,32,()=>M(w/2,21,l,13.5,sel===i?green:mut,sel===i?700:500),sel===i?mint:'',8,'',d);a+=w+5})}
function row(x,y,w,a,b,c,d){T(x,y,a,15,ink,500);end(x+w,y,b,16,c||ink);if(!d)L(x,y+16,w)}
function metric(x,y,l,v,d,c=ink){N(x,y,l,15);B(x-1,y+43,v,36,c);N(x,y+70,d,14)}
function top(){group('India TV • Key indicators',210,124,1368,126,()=>{
;[['Airtime · FCT seconds','35,66,025','−21.10%','45,19,774'],['Airtime share','15.91%','−4.60 pp','20.51%'],['Active advertisers','260','−62','322'],['Rank out of 5','5th','Down 2','3rd'],['Per hour of ads','572.6 sec','−165.7 sec','738.3 sec']].forEach(([k,v,d,q],i)=>{let x=[23,342,601,883,1111][i];if(i)L(x-25,19,1,88);N(x,30,k,15);B(x-1,74,v,35,i===0?green:ink);B(x,104,d,14,red);N(x+[82,82,44,65,93][i],104,'vs '+q,14)})
},paper,15,line,-1,'KPI / India TV performance')}
function ranks(x,y,w=795){
box(x,y,w,289,'Channel rank by airtime',()=>{
N(22,69,'2025');end(246,69,'Seconds',13,mut,500);N(w-344,69,'2026');end(w-119,69,'Seconds',13,mut,500);end(w-20,69,'YoY',13,mut,500)
let Y=i=>62+39*i
R(12,Y(3)-17,245,35,mint,6);R(w-355,Y(5)-17,345,35,mint,6)
;[0,1,3,2,4].forEach(j=>{let [n,a,b,r,s]=C[j],c=j===4?green:j===2?blue:steel
let start=272,stop=w-372,sw=stop-start,h=Y(s)-Y(r),d='M6 '+(6+Math.max(0,-h))+' c'+sw*.4+' 0 '+sw*.6+' '+h+' '+sw+' '+h
let svg='<svg xmlns="http://www.w3.org/2000/svg" width="'+(sw+12)+'" height="'+(12+Math.abs(h))+'"><path d="'+d+'" fill="none" stroke="white" stroke-width="8"/><path d="'+d+'" fill="none" stroke="'+c+'" stroke-width="'+(j===4?4:2.5)+'"/></svg>'
add('svg',n+' • rank',start-6,Math.min(Y(r),Y(s))-6,sw+12,12+Math.abs(h),{svg})
O(start,Y(r),4.5,paper,c);O(stop,Y(s),5,c)
;[[26,246,Y(r),r,a],[w-339,w-119,Y(s),s,b]].forEach(([u,v,yy,t,k])=>{M(u,yy+5,t,14,j===4?green:mut);T(u+18,yy+5,n,14,j===4?green:ink,j===4?700:500);end(v,yy+5,fmt(k),14,j===4?green:ink,j===4?700:500)})
end(w-20,Y(s)+5,sign((b/a-1)*100)+'%',14,b>a?green:red)})},idx===13?'Sales growth':'Channel scorecard',idx===13?5:13)}
function falls(x,y,w){box(x,y,w,296,'Airtime change by advertiser group',()=>{
N(21,65,'India TV lost 9,53,749 seconds year on year.',15)
let val=n=>222-n*120/4519774,total=0,dx=(w-38)/5
;[['2025 total','322 active',4519774,steel],['Lapsed','164 advertisers',-1187472,amber],['Retained','158 advertisers',-346138,amber],['Added','102 advertisers',579861,teal],['2026 total','260 active',3566025,green]].forEach(([l,t,n,col],i)=>{let xx=19+dx*(i+.5),u=i===4?0:total,p=u+n,Y=val(Math.max(u,p)),h=Math.abs(val(u)-val(p));if(i!==4)L(xx+49,val(p),dx-98,1,steel);R(xx-49,Y,98,h,col,3);M(xx,Y-10,(i===0||i===4?'':n<0?'−':'+')+fmt(Math.abs(n)),15,i===0||i===4?ink:n<0?red:green);M(xx,249,l,15);M(xx,272,t,13,mut,500);total=p});L(20,222,w-40)},idx===4?'Monthly impact':'Sales analysis',idx===4?8:4)}
function over(i=0){
shell(i,0,'Overview');navTabs(1247,80,[['Yearly',87,0],['Monthly',95,8],['Sales brief',118,14]],i===0?0:2)
top()
if(i===14){alternative();return}
ranks(210,265);falls(210,569,795)
box(1020,265,558,289,'Gap to TV9 Bharatvarsh',()=>{
N(21,66,'TV9 led all five channels in both periods.',15)
;[204834,1821534].forEach((n,i)=>{let yy=108+i*47;B(21,yy+5,String(2025+i),15,mut);R(78,yy-8,315,16,'#edf2f6',5);R(78,yy-8,315*n/1821534,16,i?blue:steel,5);end(536,yy+5,fmt(n)+' sec',15)})
L(20,189,518);B(21,227,'The gap grew by 16,16,700 seconds.',20);N(21,260,'TV9 gained 6,62,951 seconds as India TV lost 9,53,749.',14)},'Growth',5)
box(1020,569,558,136,'North and West',()=>{B(19,103,'80.3%',46,green);B(183,83,'of the airtime decline',18);navTabs(179,93,[['North',75,18],['West',75,19]],-1)},'Compare zones',1,'#e8f5f0')
box(1020,720,558,145,'Sales shortlist',()=>{B(21,98,'56',37,blue);B(89,95,'Win back',17);L(249,63,1,57);B(281,98,'235',37,blue);B(369,95,'Prospects',17)},'291 opportunities',3)}
function alternative(){
box(210,265,1368,195,'Sales priorities',()=>{
B(18,134,'56',81,blue);B(153,91,'former clients still ran ads on competitors.',29)
N(154,134,'Of the 164 lapsed clients, the other 108 were inactive across all five channels.',16)
L(914,49,1,115);B(950,102,'235',46,blue);B(1060,99,'other prospects',19);N(952,137,'No India TV ads in either period.',16)
},'View all 291',3,sky)
box(210,476,470,390,'What changed?',()=>{
B(20,114,'−9,53,749 sec',43,red);N(21,152,'compared with Jan–Nov 2025',16)
L(20,185,430);row(21,226,425,'Airtime from added clients','+5,79,861',green);row(21,281,425,'Change from retained clients','−3,46,138',red);row(21,336,425,'Loss from lapsed clients','−11,87,472',red,true)
},'Impact',4)
box(695,476,439,390,'Advertiser retention',()=>{
B(21,114,'49.1%',46,green);N(21,152,'of previous advertisers returned.',16)
L(20,185,399);row(21,226,394,'Retained','158');row(21,281,394,'Added','102');row(21,336,394,'Lapsed','164',ink,true)},'Overlap',15)
box(1149,476,429,186,'Where airtime fell',()=>{B(18,106,'80.3%',43,green);N(21,147,'of the decline came from North and West.',15)},'Zones',1,mint)
box(1149,678,429,188,'Gap to the leader',()=>{B(20,108,'18,21,534 sec',38);N(21,149,'TV9 led by 2,04,834 seconds in 2025.',15)},'Scores',13)}
function compare(x,y,w,h,title,labels,rows,align,focus=-1,extra='',act='',go=-1,ht=51){
box(x,y,w,h,title,()=>{
R(16,57,w-32,37,bg,6)
;[labels,...rows].forEach((r,j)=>{let yy=j?94+ht*(j-.5)+5:81
if(j){if(j-1===focus)R(16,yy-5-ht/2,w-32,ht,mint,5);L(17,yy+ht/2-5,w-34)}
r.forEach((n,k)=>{let v=String(n),c=!j?mut:v.startsWith('−')?red:v.startsWith('+')||j-1===focus?green:v==='—'?sub:ink;T(align[k]*(w-54)+27,yy,v,j?15:13.5,c,j&&(!k||j-1===focus)?700:500,k?'end':'start')})})
if(extra)N(22,h-22,extra,13.5)},act,go)}
const zones=['North','South','East','West','GOVT','Unassigned']
const dash=['—','—','—','—','—']
const head=['Zone','TV9 Bharatvarsh','News18 India','ABP News','Aaj Tak','India TV']
const pos=[0,.308,.51,.69,.84,1]
function zone(i=1){
let t=i===18?'North':i===19?'West':'All zones'
shell(i,1,'Zones',t)
if(i===1){
group('Regional contribution',210,124,1368,178,()=>{
B(22,34,'Share of the India TV airtime decline',19)
B(18,111,'80.3%',54,green);B(201,87,'North and West',22);N(202,118,'Combined contribution',15)
L(530,29,1,119);metric(573,56,'Other zones combined','19.7%','South, East, GOVT and Unassigned')
L(1000,29,1,119);metric(1046,56,'India TV decline','9,53,749 sec','Across all zones',red)
},paper,14,line)
compare(210,320,1368,546,'Channel airtime by zone · Jan–Nov 2026',head,[...zones.map(z=>[z,...dash]),['All zones',...C.map(c=>fmt(c[2]))]],pos,6,'FCT seconds. A dash marks an unavailable value. Select North or West for its channel comparison.','Yearly zone tables',7,57)
;[[18,0],[19,3]].forEach(([g,k])=>{group('Compare '+zones[k],227,415+k*57,179,55,()=>I('arrow',111,20,green,18),'',0,'',g)})
}else{
arrow(1385,100,184,'Clear zone',1)
box(210,124,1368,134,t+' · Matched months',()=>{N(22,76,'This comparison includes only '+t+'. Individual channel values for this zone were unavailable for these dates.',16);N(22,106,'A dash indicates an unavailable figure. A verified absence of airtime would appear as zero.')},'All zones',1)
compare(210,275,1368,591,t+' by channel',['Channel','2025 FCT sec','2026 FCT sec','YoY','Share','Advertisers'],C.map(c=>[c[0],...dash]),pos,4,'The same channel and Inhouse filters apply to both periods.','','',82)}}
function advertisers(){
screen(2,()=>{
box(210,124,865,441,'Where did 551 active advertisers buy?',()=>{
N(21,69,'Each area represents a distinct group in Jan–Nov 2026.',15)
let w=817*260/551,x=w+27
;[[21,100,w,153,'158','Retained',green,paper],[21,259,w,99,'102','Added','#c5e9dd',ink],[x,100,817-w,204,'235','Prospects',blue,paper],[x,310,817-w,48,'56','Win back','#cfdef8',ink]].forEach(([a,b,c,h,n,t,f,k])=>{R(a,b,c,h,f,8);B(a+19,b+h/2+10,n,h>50?38:26,k);B(a+118,b+h/2+7,t,18,k)})
B(22,400,'India TV • 260',17,green);B(x,400,'Peers only • 291',17,blue)
},'Overlap',15)
box(1091,124,487,441,'Who aired on India TV?',()=>{
B(20,124,'47.2%',55,green);N(21,166,'260 of the 551 advertisers bought India TV.',16)
L(21,197,444);row(21,246,442,'India TV only','—');row(21,303,442,'India TV and one or more peers','—')
N(21,361,'The split between exclusive and shared buyers');N(21,386,'is unavailable. Each advertiser counts once.')
},'Details',15)
box(210,581,1368,284,'Where did last year’s clients go?',()=>{
;[['2025 clients','322','Ran ads on India TV'],['Retained','158','Returned this year'],['Lapsed','164','Left India TV'],['Win back','56','Of the 164 still on peers'],['Inactive','108','Of the 164 with no ads']].forEach(([l,n,t],i)=>{let x=23+i*271;metric(x,99,l,n,t,i===3?blue:ink);if(i)L(x-19,74,1,108)})
L(21,210,1322);B(23,250,'102 additional advertisers brought India TV’s current total to 260.',17)
},'Opportunities',3)})}
function opp(){
screen(3,()=>{
group('Sales shortlist',210,124,1368,160,()=>{B(24,37,'Sales shortlist',19);B(20,125,'291',74,blue);B(180,89,'advertisers bought airtime on peers only.',26);N(181,125,'52.8% of advertisers across the five selected channels.',16);button(1082,65,253,'Agency & zone details','pin',10,true)},sky,15)
;[['Win back','56','Former India TV clients','34.1% of lapsed advertisers are active on peers.','Aired on India TV in 2025','No India TV airtime in 2026',green],['Find new clients','235','Other peer advertisers','80.8% of the outreach list are prospects.','No India TV airtime in either period','Active on at least one peer this year',blue]].forEach(([l,n,t,d,p,q,c],i)=>{
box(210+i*692,300,676,283,l,()=>{B(19,118,n,57,c);B(158,106,t,22);N(22,158,d,16);L(21,184,632);N(22,222,p,15);N(22,253,q,15)},'Review buyers',10)})
box(210,600,1368,266,'Where are they buying?',()=>{
N(22,70,'Peer totals can overlap because an advertiser may buy on several channels.',15)
C.slice(0,4).forEach(([l,p,q],i)=>{let x=22+i*337;if(i)L(x-20,103,1,104);B(x,133,l,18);B(x,178,fmt(q)+' sec',23);N(x,216,'All airtime  /  Shortlisted buyers —')})
},'Channel comparison',15)})}
function analysis(){
screen(4,()=>{
falls(210,124,800)
box(1027,124,551,296,'India TV retention',()=>{B(20,120,'49.1%',58,green);B(21,165,'158 of 322 advertisers returned.',20);L(21,197,510);N(21,236,'They ran 29,86,164 seconds of ads in 2026,',16);N(21,264,'down from 33,32,302 seconds in 2025.',16)},'Overlap',15)
compare(210,437,1368,430,'Advertiser movement by channel',['Channel','2025','Retained','Added','Lapsed','2026','Retention'],C.map(([n],i)=>[n,...(i===4?['322','158','102','164','260','49.1%']:[...dash,'—'])]),[0,.269,.425,.57,.697,.83,1],4,'Retention = retained advertisers ÷ prior advertisers. A dash marks an unavailable channel breakdown.','Outreach',3,55)
})}
function growth(){screen(5,()=>{
box(210,124,845,447,'Year-on-year airtime growth',()=>{
N(22,69,'Recorded FCT seconds, compared with the same eleven months of 2025.')
;[-20,-10,0,10].forEach(n=>{let x=477+n*12;L(x,118,1,282,n?line:steel);M(x,105,String(n)+'%',13,mut,500)})
end(823,105,'2026 seconds',13,mut,500)
C.forEach(([l,p,q],i)=>{let y=146+i*56,a=(q/p-1)*100;B(21,y+5,l,15,i===4?green:ink);R(477+Math.min(0,a*12),y-10,Math.abs(a*12),20,a<0?amber:blue,4);T(477+a*12+(a<0?-10:10),y+5,sign(a)+'%',14,a<0?red:blue,700,a<0?'end':'start');end(823,y+5,fmt(q),16)})
},'Scorecard',13)
box(1071,124,507,447,'Combined channel airtime',()=>{
B(20,127,'+1.73%',58,green);N(22,166,'Total airtime grew by 3,80,538 seconds.',16)
row(22,239,462,'Jan–Nov 2025','2,20,39,493');row(22,297,462,'Jan–Nov 2026','2,24,20,031');B(22,366,'India TV fell 21.10% over the same period.',17,red);N(22,403,'All figures above are recorded results.')
},'Overview',0)
box(210,588,1368,277,'What if India TV recovered half the loss?',()=>{
chip(1160,15,181,'Illustrative scenario',blue,paper)
;[['Airtime to recover','4,76,875 sec','50% of the loss, rounded up'],['Booking assumption','6,000 sec','Per additional advertiser'],['Advertisers required','80','4,80,000 additional seconds'],['Resulting airtime','40,46,025 sec','If existing bookings continue']].forEach(([l,v,d],i)=>{let x=24+339*i;metric(x,103,l,v,d,i===2?blue:ink);if(i)L(x-22,80,1,116)})
N(24,242,'This scenario assumes 80 advertisers each book the stated amount.');arrow(1142,242,200,'Sales shortlist',3)
},'',-1,sky)})}
function reports(){screen(6,()=>{
const cats=[['Channel Performance',['Overview','Yearly','Channel scorecard'],[14,0,13]],['Yearly Zone Performance',['All metrics','FCT seconds','FCT share %','Advertiser count'],[21,7,16,17]],['Advertiser Intelligence',['Channel activity','Advertiser comparison','Client movement','Monthly buying patterns'],[15,2,4,8]],['Agency Intelligence',['Opportunities by zone','Agency ranking','Agency portfolio'],[10,10,10]],['Category & Brand Intelligence',['Category opportunities','Brand gaps'],[10,10]]]
cats.forEach(([l,items,dest],i)=>{let x=210+i%3*460,y=i<3?125:506
box(x,y,448,i<3?364:309,l,()=>{items.forEach((k,j)=>{group(k,21,62+j*71,406,69,()=>{B(0,36,k,16,green);I('arrow',382,20,green,20);L(0,60,406)},'',0,'',dest[j])})})})
box(1130,506,448,309,'Reporting window',()=>{B(20,100,'January – November',27,green);N(22,145,'Compare the same 11 months in 2024,');N(22,171,'2025 and 2026 for yearly zone reports.');N(22,223,'A dash indicates an unavailable value.');N(22,249,'A zero is a measured result.')},'',-1,mint)
})}
const vals=(i,year)=>year===2024?dash:i===17?['—','—','—','—',year===2025?'322':'260']:C.map(c=>i===16?(100*c[year===2026?2:1]/(year===2026?22420031:22039493)).toFixed(2)+'%':fmt(c[year===2026?2:1]))
function yearly(i){
shell(i,6,'Yearly zone performance');arrow(1358,100,212,'Report library',6)
navTabs(210,124,[['All metrics',126,21],['FCT seconds',131,7],['FCT share %',129,16],['Advertiser count',173,17]],[21,7,16,17].indexOf(i))
if(i===21){
;[2024,2025,2026].forEach((yr,j)=>{box(210,171+j*227,1368,211,'Jan–Nov '+yr,()=>{
let names=['All zones',...C.map(c=>c[0])]
names.forEach((h,k)=>{if(k)end(100+241*k,65,h,13.5,mut);else N(22,65,h)})
;[7,16,17].forEach((id,h)=>{let y=99+40*h;L(21,y-24,1324);group('Open metric',20,y-21,1326,34,()=>{
B(2,21,['FCT seconds','FCT share %','Advertisers'][h],14,green);vals(id,yr).forEach((v,k)=>end(321+241*k,21,v,15,k===0&&id!==17&&v!=='—'?green:v==='—'?mut:ink,v==='—'?500:700))},'',0,'',id)})},yr===2024?'Values unavailable':'Expand zones',7)})}
else{
let lab=i===7?'FCT seconds':i===16?'FCT share %':'Distinct advertisers'
box(210,174,1368,684,lab+' · Jan–Nov',()=>{
N(22,67,'2024 through 2026   /   Same calendar months   /   Select a reported value for advertiser details.')
R(18,90,1332,38,bg,6);B(33,115,'Zone',14);B(200,115,'Year',14)
C.forEach(([l],k)=>end(440+k*180,115,l+'  ↕',13.5,mut));if(i===7)end(1327,115,'Total',14,mut)
;[2024,2025,2026].forEach((year,j)=>{let y=130+j*48;group('All zones '+year,18,y,1332,48,()=>{
B(15,30,'All zones',15);B(182,30,String(year),15)
vals(i,year).forEach((v,k)=>end(422+180*k,30,v,15,v==='—'?sub:k===0&&i!==17?green:blue,v==='—'?500:700))
if(i===7)end(1309,30,['—','2,20,39,493','2,24,20,031'][j],15);L(0,47,1332)},j===2?mint:'',0,'',j?15:-1)})
if(i===7){B(33,306,'YoY',14);T(200,306,'2026',14);C.forEach(([l,p,q],k)=>end(440+180*k,306,sign((q/p-1)*100)+'%',14,q>=p?green:red));end(1327,306,'+1.73%',14,green)}
zones.forEach((l,j)=>{let y=334+j*43;group(l+' years',18,y,1332,42,()=>{L(0,0,1332);B(14,28,l,14.5);N(182,28,'2024–26');C.forEach((c,k)=>end(422+180*k,28,'—',14,mut,500));if(i===7)end(1309,28,'—',14,mut)},'',0,'',j===0?18:j===3?19:-1)})
L(193,91,1,500);N(25,625,i===17?'Distinct counts cannot be added across zones or channels.':i===16?'Each share uses the total airtime for that zone and year. Before rounding, shares total 100% when airtime is positive.':'YoY is unavailable without a positive prior value. The 2024 comparison and zone-level figures are unavailable.')
N(25,654,'A dash means no figure is available. Green highlights the highest reported channel value for each period.')
},'Zones',1)}}
function monthly(){
shell(8,0,'Overview');navTabs(1247,80,[['Yearly',87,0],['Monthly',95,8],['Sales brief',118,14]],1);top()
box(210,264,1368,293,'Monthly airtime heatmap',()=>{
N(21,70,'India TV • Fixed Commercial Time in seconds')
'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ').forEach((l,i)=>{let x=146+100*i;M(x+46,110,l,14,mut);for(let j=0;j<2;j++){R(x,126+j*52,92,44,i===11?'#f8f9fa':'#eaf0f4',6);M(x+46,154+j*52,i===11?'Excluded':'—',14,mut)}})
B(23,155,'2025');B(23,208,'2026');N(22,263,'Monthly values are unavailable. December falls outside the comparison window. Colour intensity represents airtime when figures are available.')
},'Yearly',0)
compare(210,573,1368,294,'Advertiser impact',['Group','Advertisers','2025 seconds','2026 seconds','Change in seconds'],[['Retained','158','33,32,302','29,86,164','−3,46,138'],['Added','102','0','5,79,861','+5,79,861'],['Lapsed','164','11,87,472','0','−11,87,472']],[0,.314,.532,.747,1],-1,'The three groups explain the full decline of 9,53,749 seconds.','Sales analysis',4,49)}
function details(){
shell(13,6,'Channel scorecard');ranks(210,124,815)
box(1041,124,537,289,'India TV vs the leader',()=>{metric(23,90,'TV9 Bharatvarsh ahead by','18,21,534 sec','Up from 2,04,834 seconds in 2025',red);L(23,193,490);B(23,239,'India TV moved from third to fifth place.',18)},'Overview',0)
compare(210,430,1368,434,'Share and change in airtime',['Channel','2025 share','2026 share','Change','FCT change (sec)','2026 sec per hour'],C.map(([l,p,q])=>[l,(100*p/22039493).toFixed(2)+'%',(100*q/22420031).toFixed(2)+'%',sign(100*q/22420031-100*p/22039493)+' pp',(q>p?'+':'−')+fmt(Math.abs(q-p)),(3600*q/22420031).toFixed(1)]),[0,.272,.441,.59,.787,1],4,'Seconds per hour = channel share × 3,600 seconds of selected ad airtime. Share changes use percentage points (pp).','Sales growth',5,55)
shell(15,2,'Advertiser overlap')
compare(210,124,1368,449,'Advertiser activity by channel',['Channel','Active','Exclusive','Shared','On peers only'],C.map(([l],i)=>[l,i===4?'260':'—','—','—',i===4?'291':'—']),[0,.385,.596,.781,1],4,'A buyer is exclusive if it has positive airtime on only one selected channel. Shared buyers may appear on several channels.','Advertisers',2,56)
box(210,590,1368,275,'Across the five channels',()=>{
;[['Unique active buyers','551','Counted once across all channels'],['Active on India TV','260','Includes exclusive and shared buyers'],['Peers only','291','56 win-backs and 235 prospects']].forEach(([t,v,n],i)=>metric(25+446*i,112,t,v,n,i===2?blue:ink));N(24,238,'Advertisers without positive airtime in either group are excluded.')
},'Shortlist',3)
shell(10,3,'Agency & zone details')
box(210,124,1368,170,'Shortlisted buyers',()=>{B(19,114,'291',50,blue);B(140,104,'56 win-back accounts and 235 other prospects',23);N(142,136,'Advertiser names and agency details are unavailable for this selection.')},'Opportunities',3)
compare(210,312,1368,553,'Opportunity breakdown',['Zone','Master agency','Win back','Prospects','Distinct buyers'],[...zones.map(l=>[l,'—','—','—','—']),['All zones','All agencies','56','235','291']],[0,.386,.575,.77,1],6,'Buyers can appear in more than one zone. The total counts each advertiser once.','Filters',9,57)}
function filters(i){
shell(i,6,'Filters');let pending=i===20
box(210,124,1368,740,'Shared filters',()=>{
N(22,73,'Applied filters carry across the six views. Clear the channel selection to include all channels matching the remaining filters.')
cap(22,123,'Channels')
C.forEach(([l],k)=>{group(l,22+k*228,144,211,42,()=>M(105,26,pending&&k===0?'Excluded · TV9':l+'   ×',14,pending&&k===0?mut:green),pending&&k===0?bg:mint,7,'',pending?9:20)})
;['Advertiser','Advertiser group','Brand','Client type','Master agency','Sister agency','Sector','Category','Zone','Network','Channel language','Genre','Promo tags','BARC region','BARC language','Inhouse'].forEach((v,j)=>{let x=22+j%4*334,y=254+Math.floor(j/4)*95;N(x,y,v);R(x,y+14,313,43,paper,8,line);B(x+14,y+41,j===15?'#N/A':'All',14);I('chev',x+281,y+27)})
L(22,658,1320);N(22,704,pending?'Pending channel change • TV9 Bharatvarsh excluded':'All changes applied.');button(1094,680,111,'Cancel','',0);if(pending)button(1218,680,121,'Apply','',0,true)
},'Overview',0)}
function dialog(i){
shell(i,0,'Overview');top()
let csv=i===11
box(546,335,696,283,csv?'Export this view to CSV?':'Reset all filters?',()=>{
N(23,88,csv?'The export uses Jan–Nov 2026 and your five selected channels.':'Restore the five default channels, Inhouse #N/A and the latest year.',16)
N(23,127,csv?'The CSV includes date range, month coverage, metric and channel values.':'Your pending changes will be discarded across the dashboard.',15)
N(23,160,csv?'YoY percentages appear in separate rows.':'The comparison will return to Jan–Nov 2026 vs Jan–Nov 2025.')
button(327,210,121,'Cancel','',0);button(461,210,211,csv?'Download CSV':'Confirm reset',csv?'down':'reset',0,true)})}
over();zone();advertisers();opp();analysis();growth();over(14);zone(18);zone(19)
reports();[7,16,17,21].forEach(yearly);monthly();details();filters(9);filters(20);dialog(11);dialog(12)
const page=figma.createPage();await figma.setCurrentPageAsync(page)
const originX=Math.max(0,...page.children.map(q=>q.x+q.width))+120,originY=120
const cr=[],links=[],errs=[],map={},family='Inter',styles={500:'Medium',600:'Semi Bold',700:'Bold'}
for(const style of Object.values(styles))await figma.loadFontAsync({family,style})
function paint(hex){if(!hex)return [];let n=parseInt(hex.slice(1),16);return [{type:'SOLID',color:{r:((n>>16)&255)/255,g:((n>>8)&255)/255,b:(n&255)/255}}]}
function create(d,p,main=false){
let n
if(d.comp&&!main){n=map[d.comp].createInstance();p.appendChild(n)}
else if(d.type==='frame'){
 n=main?figma.createComponent():figma.createFrame();p.appendChild(n)
 n.resize(d.w,d.h);n.fills=paint(d.fill);n.strokes=paint(d.stroke);n.cornerRadius=d.r||0;n.clipsContent=false;n.name=main?d.comp:d.name
 for(let child of d.kids)create(child,n)
}else if(d.type==='txt'){
 n=figma.createText();p.appendChild(n);n.fontName={family,style:styles[d.b]||'Medium'};n.fontSize=d.z;n.textAutoResize='WIDTH_AND_HEIGHT';n.letterSpacing={value:d.ls,unit:'PIXELS'};n.characters=d.str;n.fills=paint(d.fill)
}else if(d.type==='svg'){
 n=figma.createNodeFromSvg(d.svg);p.appendChild(n);n.clipsContent=false
}else{
 n=d.type==='dot'?figma.createEllipse():figma.createRectangle();p.appendChild(n);n.resize(d.w,d.h);if(d.r)n.cornerRadius=d.r;n.fills=paint(d.fill);n.strokes=paint(d.stroke);if(d.stroke)n.strokeWeight=d.type==='dot'?2:1
}
if(!main)n.name=d.name
n.x=d.x-(d.al==='end'?n.width:d.al==='middle'?n.width/2:0);n.y=d.y-(d.type==='txt'?d.z*.96:0)
if(!main&&d.go>=0&&typeof d.go==='number')links.push([n,d.go])
return n}
const kit=figma.createFrame();kit.name='Adex • Shared components';kit.fills=paint(bg);kit.resize(1540,1600);kit.x=originX+3*1720;kit.y=originY
let hx=44,hy=44,high=0
for(const [key,item] of Object.entries(masters)){
 if(hx+item.w>1500){hy+=high+42;hx=44;high=0}
 const node=create(item,kit,true);map[key]=node;node.x=hx;node.y=hy;hx+=item.w+40;high=Math.max(high,item.h)
}
kit.resize(1540,hy+high+44)
const order=[0,8,14,1,2,3,4,5,6,13,15,10,21,7,16,17,18,19,9,20,11,12]
const frames={}
for(let k=0;k<order.length;k++){
 const i=order[k],n=create(screens[i],page);n.x=originX+(k%3)*1720;n.y=originY+Math.floor(k/3)*1040;n.name=(i<9?'0':'')+(i+1)+'   '+pages[i];n.clipsContent=true;frames[i]=n
}
let wired=0
for(let [n,g] of links){
 let f=n;while(f.parent&&f.parent.type!=='PAGE')f=f.parent
 if(f===frames[g]||!frames[g])continue
 if(errs.length>=1 || typeof n.createInteractionAsync!=='function')break
 try{await n.createInteractionAsync({trigger:{type:'ON_CLICK'},actions:[{type:'NAVIGATE_TO',destinationId:frames[g].id,transition:{type:'INSTANT'}}]});wired++}catch(e){errs.push([n.id,String(e).slice(0,185)])}
}
page.name='India TV Adex • Desktop'
figma.viewport.scrollAndZoomIntoView([frames[0]]);return wired
}
loadDashboard().then(count=>figma.closePlugin('Created 22 Adex screens and '+count+' prototype connections.')).catch(error=>figma.closePlugin(String(error)))