async function build(){
const page=figma.createPage(),ids=[],list=[],ink='142F3C',mut='526876',base='F3F7F8',white='FFFFFF',rule='DEE8EA',green='006956',mint='E4F4ED',blue='2457A4',sky='EAF2FE',red='AC411C',warm='FFF0E5'
await figma.setCurrentPageAsync(page)
for(const style of ['Regular','Medium','Bold'])await figma.loadFontAsync({family:'Inter',style})
function put(n,p,x,y,name,c){p.appendChild(n);n.x=x;n.y=y;n.name=name;let v=parseInt(c,16);n.fills=[{type:'SOLID',color:{r:(v>>16)/255,g:((v>>8)&255)/255,b:(v&255)/255}}];ids.push(n.id);return n}
function frame(p,x,y,w,h,name,c=white,r=0,component=false){let n=put(component?figma.createComponent():figma.createFrame(),p,x,y,name,c);n.resize(w,h);n.cornerRadius=r;return n}
function rect(p,x,y,w,h,c,r=0){let n=put(figma.createRectangle(),p,x,y,'Fill',c);n.resize(w,h);n.cornerRadius=r}
function t(p,x,y,l,z=16,c=ink,b=1,a=0){let n=put(figma.createText(),p,x,y,l,c);n.fontName={family:'Inter',style:['Regular','Medium','Bold'][b]};n.fontSize=z;n.letterSpacing={unit:'PIXELS',value:-z*.021};n.characters=l;n.x=x-n.width*a;n.y=y-n.height/2}
const titles=['Zone performance','Client movement','Sales shortlist']
const xx=Math.max(0,...page.children.map(n=>n.x+n.width))+120
const nav=frame(page,xx,3040,1440,74,'Adex / Report header',white,0,true)
t(nav,40,37,'INDIA TV',22,ink,2);t(nav,154,37,'Adex',20,green,2)
rect(nav,240,22,1,30,rule);t(nav,266,37,'Data tables',16,mut)
t(nav,1064,37,'Jan–Nov 2026',16,ink,2,1)
rect(nav,1092,16,119,42,base,10);t(nav,1151,37,'Filters',15,ink,2,.5)
rect(nav,1224,16,176,42,green,10);t(nav,1312,37,'Export CSV',15,white,2,.5)
const badge=frame(page,xx,3150,113,30,'Status / Win back',mint,8,true);t(badge,56,15,'Win back',14,green,2,.5)
const prospect=frame(page,xx+145,3150,113,30,'Status / Prospect',sky,8,true);t(prospect,56,15,'Prospect',14,blue,2,.5)
function inst(p,k,x,y){let n=k.createInstance();p.appendChild(n);n.x=x;n.y=y;ids.push(n.id)}
function start(i,headline,sub,number,label){
let f=frame(page,xx,100+i*970,1440,900,titles[i],base)
list.push(f);inst(f,nav,0,0);t(f,40,119,titles[i],30,ink,2)
t(f,1398,119,'India TV     /     Jan–Nov 2026 vs Jan–Nov 2025     /     5 channels     /     Inhouse #N/A',15,mut,1,1)
let h=frame(f,40,162,1360,123,'Key finding',i===2?sky:i===1?warm:mint,15)
t(h,25,43,headline,26,ink,2);t(h,25,85,sub,17,mut)
rect(h,1008,22,1,79,'C6DADB');t(h,1330,45,number,33,i===2?blue:i===1?red:green,2,1);t(h,1330,87,label,15,mut,1,1)
return f}
function sheet(f,w,title,right,head,pos){
let p=frame(f,40,302,w,566,title,white,15)
t(p,24,36,title,20,ink,2);t(p,w-25,36,right,15,mut,1,1)
rect(p,16,71,w-32,48,base,7)
head.forEach((v,j)=>t(p,pos[j],95,v,15,mut,1,j?1:0));return p}
const zones=[['North','25,73,576','21,32,666','−4,40,910','−17.13%','46.2%',1],['West','15,05,216','11,80,303','−3,24,913','−21.59%','34.1%',.737],['East','2,34,912','1,17,316','−1,17,596','−50.06%','12.3%',.267],['South','1,55,215','89,410','−65,805','−42.40%','6.9%',.149],['GOVT','16,710','5,470','−11,240','−67.27%','1.2%',.0255],['Unassigned','34,145','40,860','+6,715','+19.67%','−0.7%',.0152]]
let f=start(0,'North and West drove 80.3% of the airtime loss','North lost the most seconds. GOVT had the steepest percentage drop, from a much smaller base.','7,65,823 sec','combined decline in North and West')
let pos=[30,342,547,772,976,1326]
let p=sheet(f,1360,'India TV airtime by zone','Jan–Nov  ·  All airtime in seconds',['Zone','2025','2026','Change in sec ↑','Year on year','Share of net loss'],pos)
zones.forEach((r,i)=>{
let row=frame(p,16,120+60*i,1328,60,r[0],i<2?'F4FAF7':white)
let c=i===5?green:red
r.slice(0,6).forEach((v,k)=>t(row,pos[k]-16,30,v,17,k===3||k===4?c:k===1?mut:ink,k===1||k===4?1:2,k?1:0))
rect(row,1040,26,165,8,rule,4);rect(row,1040,26,165*r[6],8,i===5?'15856F':'D98254',3);rect(row,0,59,1328,1,rule)})
;['All zones','45,19,774','35,66,025','−9,53,749','−21.10%','100%'].forEach((v,j)=>t(p,pos[j],507,v,18,j===3||j===4?red:ink,2,j?1:0))
t(p,30,545,'A negative contribution means the zone gained airtime and offset part of the decline.',14,mut)
const changes=[['Patanjali Ayurved','6,31,580','1,11,810','−5,19,770','−43.23 pp'],['Govt of Punjab','98,910','3,01,130','+2,02,220','+10.42 pp'],['UP Information & Public Relations','2,45,697','4,42,020','+1,96,323','+1.18 pp'],['Govt of Haryana','5,205','51,120','+45,915','+0.27 pp'],['Govt of Madhya Pradesh','78,120','50,920','−27,200','−14.82 pp'],['JSW MG Motor India','50,150','23,825','−26,325','−12.38 pp']]
f=start(1,'Patanjali’s airtime on India TV fell 82.3%','It still ran 1,11,810 seconds on India TV. Its airtime on ABP News increased by 77,768 seconds.','−5,19,770 sec','largest decline by advertiser')
pos=[32,585,807,1041,1326]
p=sheet(f,1360,'Airtime by advertiser','6 selected advertisers  ·  Largest absolute changes first',['Advertiser','2025 sec','2026 sec','Change in sec','India TV share change'],pos)
changes.forEach((r,i)=>{
let row=frame(p,16,i===0?120:227+i*49,1328,i?49:54,r[0],i?white:sky)
r.forEach((v,j)=>t(row,pos[j]-16,27,v,17,j>2?(v.startsWith('+')?green:red):j===1?mut:i===0?blue:ink,j===1?1:2,j?1:0))
rect(row,0,i?48:53,1328,1,rule)})
let detail=frame(p,16,174,1328,103,'Patanjali / Peer comparison','F4F8FF')
;[['All five channels in 2025','9,99,335 sec'],['All five channels in 2026','5,59,951 sec'],['Largest peer gain','ABP News   +77,768 sec'],['India TV share','63.20% to 19.97%']].forEach(([k,v],i)=>{let x=17+328*i;t(detail,x,30,k,14,mut);t(detail,x,67,v,19,ink,2)})
t(p,32,547,'Share is India TV’s portion of each advertiser’s airtime across the five channels. Changes are in percentage points (pp).',14,mut)
f=start(2,'56 former clients are still advertising on peers','Start with previous India TV clients, then review the 235 prospects who aired on peers only.','291 advertisers','on the sales shortlist')
pos=[29,448,671,899]
p=sheet(f,930,'Advertisers by peer airtime','First 6 of 291',['Advertiser','Group','All peers (sec) ↓','Top channel'],pos)
const leads=[['TVS Motor Company',0,'3,52,813','News18 India'],['Berger Paints',1,'1,84,015','TV9 Bharatvarsh'],['Kia Motors Corporation',0,'1,47,165','News18 India'],['Rungta Mines',0,'1,01,860','ABP News'],['Axis Bank',1,'99,685','News18 India'],['Okaya Power',1,'82,842','ABP News']]
leads.forEach(([l,k,v,c],i)=>{
let row=frame(p,16,120+65*i,898,65,l,i===1?mint:white)
if(i===1)rect(row,0,5,4,55,green,2)
t(row,13,32,l,17,i===1?green:ink,2);inst(row,k?badge:prospect,319,17);t(row,655,32,v,18,ink,2,1);t(row,883,32,c,16,ink,1,1);rect(row,0,64,898,1,rule)})
t(p,29,539,'These advertisers ran ads on other channels and had no India TV airtime in Jan–Nov 2026.',14,mut)
p=frame(f,986,302,414,566,'Account / Berger Paints',white,15)
t(p,24,36,'Selected advertiser',15,mut);t(p,24,91,'Berger Paints',29,ink,2);inst(p,badge,24,123)
;[['India TV in 2025','7,880 sec'],['India TV in 2026','No airtime'],['All peers in 2026','1,84,015 sec'],['Top channel','TV9 Bharatvarsh'],['Top channel airtime','65,455 sec']].forEach(([l,r],i)=>{let y=205+i*49;t(p,24,y,l,15,mut);t(p,390,y,r,16,ink,2,1);rect(p,24,y+24,366,1,rule)})
rect(p,22,466,370,64,mint,10);t(p,207,498,'View agency and zone details   →',16,green,2,.5)

page.name='Adex • Readable tables';figma.viewport.scrollAndZoomIntoView([list[0]])
}
build().then(()=>figma.closePlugin('3 editable tables created.')).catch(err=>figma.closePlugin(String(err)))