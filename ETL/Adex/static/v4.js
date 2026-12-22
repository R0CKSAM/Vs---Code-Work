// V4 reads the same period snapshots as the performance and sales reports.
function renderV4(root,data,tab,switchTab,publish){
  const add=(parent,tag,text="",cls="")=>{
    const item=node(tag,text,cls);
    parent.append(item);
    return item;
  };
  const button=(parent,label,fn,pressed)=>{
    const b=add(parent,"button",label);
    b.type="button";
    b.onclick=fn;
    if(pressed!==undefined)b.setAttribute("aria-pressed",String(pressed));
    return b;
  };
  const host=add(root,"div");
  host.id="v4";
  const tabs=add(host,"div","","v-tabs");
  const reports={
    zones:["Zones","Zone performance"],movement:["Client movement","Advertiser movement"],
    shortlist:["Sales shortlist","Sales opportunities"],months:["Monthly trend","Monthly FCT"]
  };
  for(const [key,[label]] of Object.entries(reports)){
    button(tabs,label,()=>{if(tab!==key)switchTab(key)},key===tab);
  }
  const title=reports[tab][1];
  publish(title,[]);
  const {focus,periods,channels}=data;
  const year=Math.max(...Object.keys(periods).map(Number));
  const now=periods[year],prior=periods[year-1];
  if(!channels?.length||!data.comparable||![now,prior].every(p=>p&&p.covered===p.expected)){
    add(host,"p","Choose a channel and a date range with complete data for both years.");return;
  }
  const period=p=>dateLabel(p.from,p.to);
  const multi=now.from.slice(0,4)!==now.to.slice(0,4);
  const previousLabel=multi?period(prior):year-1,currentLabel=multi?period(now):year;
  const context=focus+" / "+period(now)+" vs "+period(prior)+" / "+channels.length+" channels";
  add(host,"div",context,"v-context");
  const zones=tab==="zones",sales=tab==="shortlist",months=tab==="months",movement=tab==="movement";
  const fmt=n=>n==null?"—":number.format(n);
  const signed=n=>(n>0?"+":"")+fmt(n);
  const pct=(n,unit="%")=>n==null?"—":(n>0?"+":"")+n.toFixed(2)+unit;
  const tone=n=>n>0?"v-up":n<0?"v-down":"";
  const sum=(rows,key)=>rows.reduce((s,r)=>s+r[key],0);
  const peers=(name,i)=>data.peers?.[i]?.buyers.get(name.trim().toLowerCase())||[];
  function record(name,current,old,index){
    const change=current-old;
    return {name,current,old,index,change,size:Math.abs(change),growth:old>0?100*change/old:null};
  }
  let rows=[];
  if(months){
    for(let i=0;i<now.expected;i++){
      const stamp=new Date(now.from+"-01T00:00:00Z");
      stamp.setUTCMonth(stamp.getUTCMonth()+i);
      const id=stamp.toISOString().slice(0,7);
      const label=multi?monthLabel(id):stamp.toLocaleString("en",{month:"short",timeZone:"UTC"});
      stamp.setUTCFullYear(stamp.getUTCFullYear()-1);
      const before=stamp.toISOString().slice(0,7);
      rows.push(record(label,data.v4Months[id]??0,data.v4Months[before]??0,i));
    }
  }else if(zones){
    rows=data.zones.map(([name,c,p],i)=>record(name,c??0,p??0,i)).filter(r=>r.old||r.current);
  }else{
    for(const [name,c,p,peer] of data.clients){
      const r=record(name,c??0,p??0,rows.length);
      if(sales){
        if(c>0||!(peer>0))continue;
        r.group=p>0?"Win back":"Prospect";
        r.peer=peer;
        r.top=peers(name,0)[0]?.[0]||"—";
      }else{
        if(!(c>0||p>0))continue;
        r.totals=[0,1].map(i=>(i?r.old:r.current)+sum(peers(name,i),1));
        r.shares=r.totals.map((total,i)=>total?100*(i?r.old:r.current)/total:null);
        r.share=r.shares.includes(null)?null:r.shares[0]-r.shares[1];
      }
      rows.push(r);
    }
  }
  if(!rows.length){add(host,"p","No matching "+reports[tab][0].toLowerCase()+" for these filters.");return}
  const largest=(list,key)=>list.reduce((a,b)=>!a||b[key]>a[key]?b:a,null);
  const total=record("All zones",sum(rows,"current"),sum(rows,"old"));
  const wins=rows.filter(r=>r.group==="Win back");
  const gains=rows.filter(r=>r.change>0);
  const losses=rows.filter(r=>r.change<0);
  const story=add(host,"div","","v-story");
  const note=add(story,"div"),metric=add(story,"div");
  add(note,"small","Key finding");
  function summary(head,body,label,value,foot,n){
    add(note,"h2",head);add(note,"span",body);
    add(metric,"span",label);add(metric,"strong",value);add(metric,"b",foot,tone(n));
  }
  if(sales){
    const best=largest(wins.length?wins:rows,"peer");
    summary(wins.length+" former clients still advertise elsewhere",best.name+" leads "+(wins.length?"win backs":"prospects")+" with "+fmt(best.peer)+" peer FCT seconds.",
      "Full shortlist",fmt(rows.length)+" accounts",wins.length+" win backs · "+(rows.length-wins.length)+" prospects");
  }else if(months){
    const peak=largest(rows,"current");
    summary(gains.length+" months above the prior year",peak.name+" had the highest current FCT at "+fmt(peak.current)+" seconds.",
      "Growth months",gains.length+" of "+rows.length,period(now));
  }else if(zones){
    const top=(total.change<0?losses:gains).sort((a,b)=>b.size-a.size).slice(0,2);
    summary(total.change?top.map(r=>r.name).join(" and ")+" account for "+(100*sum(top,"size")/total.size).toFixed(1)+"% of the net "+(total.change<0?"decline":"gain"):"Total FCT was unchanged",
      fmt(total.old)+" prior → "+fmt(total.current)+" current seconds","Net FCT change",signed(total.change)+" sec",pct(total.growth)+" YoY",total.change);
  }else{
    const r=largest(rows,"size");
    summary(r.name,fmt(r.old)+" prior → "+fmt(r.current)+" current FCT seconds","Largest absolute change",signed(r.change)+" sec",r.growth==null?"New advertiser":pct(r.growth)+" YoY",r.change);
  }
  const grid=add(host,"div","","v-grid");
  const main=add(grid,"div","","v-panel"),detail=add(grid,"div","","v-panel v-detail");
  const header=add(main,"div","","v-head");
  add(header,"h2",zones?"Zone FCT":months?"FCT by month":sales?"Advertisers":focus+" FCT");
  const pills=add(header,"div"),wrap=add(main,"div","","v-scroll");
  const table=add(wrap,"table"),foot=add(main,"div","","v-foot");
  const columns=sales?{name:"Advertiser",group:"Group",peer:"Peer FCT (sec)",top:"Top peer"}:
    {name:zones?"Zone":months?"Month":"Advertiser",old:previousLabel,current:currentLabel,change:"Change (sec)",...(movement?{share:"Share Δ (pp)"}:{growth:"YoY %"})};
  const defaults=zones?"change":sales?"peer":months?"index":"size";
  let sort,dir,page,filter,selected;
  function reset(){
    sort=defaults;dir=months||zones?1:-1;page=filter=0;selected=sales?largest(wins,"peer"):months?largest(losses,"size"):null;draw();
  }
  function show(r){
    selected=r;
    detail.replaceChildren();
    add(detail,"small","Selected "+columns.name.toLowerCase());
    add(detail,"h2",r.name);
    const callout=add(detail,"div","","v-callout");
    add(callout,"strong",(sales?fmt(r.peer):signed(r.change))+" sec",sales?"":tone(r.change));
    add(callout,"span",sales?"Peer FCT · "+currentLabel:r.growth==null?"No prior FCT":pct(r.growth)+" vs "+(months?(multi?"the same month last year":r.name+" "+(year-1)):previousLabel));
    function line(label,value,cls=""){
      const d=add(detail,"div","","v-line "+cls);
      add(d,"span",label);add(d,"b",value);
    }
    if(zones){
      const report=data.zoneReports[0],zone=report.zones.find(z=>z.name===r.name);
      add(detail,"h3","FCT by channel · "+currentLabel+" (sec)");
      const ranking=report.channels.map((name,i)=>[name,zone?.cells[i]?.seconds??0]).sort((a,b)=>b[1]-a[1]);
      ranking.forEach(([name,n],i)=>line((i+1)+"  "+name,fmt(n),focus===name?"v-focus":""));
    }else if(months){
      add(detail,"h3","Monthly FCT · seconds");
      const svg=document.createElementNS("http://www.w3.org/2000/svg","svg");
      svg.setAttribute("viewBox","0 0 320 150");
      const max=Math.max(1,...rows.flatMap(x=>[x.current,x.old]));
      for(const key of ["old","current"]){
        const points=rows.map(x=>[10+300*x.index/Math.max(rows.length-1,1),137-125*x[key]/max]);
        const color=key==="old"?"#7890a4":"#00775e";
        const path=document.createElementNS(svg.namespaceURI,"polyline");
        path.setAttribute("points",points.join(" "));path.setAttribute("stroke",color);
        path.setAttribute("stroke-width","2");path.setAttribute("fill","none");svg.append(path);
        points.forEach(([x,y],i)=>{
          const dot=document.createElementNS(svg.namespaceURI,"circle");
          for(const [k,v] of Object.entries({cx:x,cy:y,r:i===r.index?5:2,fill:color}))dot.setAttribute(k,v);
          const tip=document.createElementNS(svg.namespaceURI,"title");
          tip.textContent=rows[i].name+" · "+key+" · "+fmt(rows[i][key])+" sec";
          dot.append(tip);svg.append(dot);
        });
      }
      detail.append(svg);
      line(rows[0].name,rows.at(-1).name);
      line("● Prior · "+(multi?"same month last year":r.name+" "+(year-1)),fmt(r.old));
      line("● Current · "+(multi?r.name:r.name+" "+year),fmt(r.current),"v-focus");
    }else if(sales){
      line("Group",r.group);line(focus+" · "+previousLabel,fmt(r.old)+" sec");line(focus+" · "+currentLabel,"No FCT");
      for(const [channel,n] of peers(r.name,0))line(channel,fmt(n)+" sec");
    }else{
      add(detail,"h3",focus+" share of advertiser FCT");
      for(const i of [1,0]){
        line(String(i?previousLabel:currentLabel),r.shares[i]==null?"—":r.shares[i].toFixed(2)+"%");
        const meter=add(detail,"progress");meter.max=100;meter.value=r.shares[i]??0;
        meter.setAttribute("aria-label","FCT share "+(i?previousLabel:currentLabel));
        line("Selected channels · "+(i?previousLabel:currentLabel),fmt(r.totals[i])+" sec");
      }
      const old=new Map(peers(r.name,1));
      const best=largest(peers(r.name,0).map(([name,n])=>({name,n:n-(old.get(name)||0)})),"n");
      if(best?.n>0)line("Biggest peer gain · "+best.name,signed(best.n)+" sec","v-focus");
    }
  }
  const labels=sales?["All","Win back","Prospect"]:["All","Losses","Gains"];
  labels.forEach((label,i)=>button(pills,label,()=>{filter=i;page=0;selected=null;draw()}));
  function draw(){
    [...pills.children].forEach((b,i)=>b.setAttribute("aria-pressed",String(filter===i)));
    const list=rows.filter(r=>!filter||(sales?r.group===labels[filter]:filter===1?r.change<0:r.change>0));
    list.sort((a,b)=>{
      const x=a[sort],y=b[sort];
      if(x==null||y==null)return (x==null)-(y==null);
      return dir*(typeof x==="string"?x.localeCompare(y):x-y);
    });
    table.replaceChildren();foot.replaceChildren();detail.replaceChildren();
    const head=table.createTHead().insertRow(),body=table.createTBody();
    for(const [key,label] of Object.entries(columns)){
      const k=months&&key==="name"?"index":key;
      const th=add(head,"th");
      if(k===sort)th.setAttribute("aria-sort",dir===1?"ascending":"descending");
      button(th,label+(k===sort?(dir===1?" ↑":" ↓"):movement&&key==="change"&&sort==="size"?" ↕":""),()=>{
        dir=k===sort?-dir:k==="name"||k==="index"?1:-1;
        sort=k;page=0;draw();
      });
    }
    const count=zones?list.length:6,start=page*count,visible=list.slice(start,start+count);
    if(!visible.includes(selected))selected=visible[0];
    function row(r,isTotal=false){
      const tr=body.insertRow();
      for(const k of Object.keys(columns)){
        const n=r[k],td=tr.insertCell();
        td.textContent=k==="growth"?pct(n):k==="share"?pct(n," pp"):k==="change"?signed(n):typeof n==="string"?n:fmt(n);
        if(["share","growth","change"].includes(k))td.className=tone(n);
      }
      if(isTotal){tr.className="v-total";return}
      tr.tabIndex=0;tr.setAttribute("aria-selected",String(r===selected));
      tr.onclick=()=>{
        for(const t of body.rows)t.setAttribute("aria-selected",String(t===tr));
        show(r);
      };
      tr.onkeydown=e=>{if(["Enter"," "].includes(e.key)){e.preventDefault();tr.click()}};
    }
    visible.forEach(r=>row(r));
    if(zones&&!filter)row(total,true);
    if(selected)show(selected);
    add(foot,"span",list.length?(start+1)+"–"+(start+visible.length)+" of "+fmt(list.length):"No matching rows");
    button(foot,"Reset view",reset);
    if(list.length>count){
      const prev=button(foot,"←",()=>{page--;draw()}),next=button(foot,"→",()=>{page++;draw()});
      prev.disabled=!page;next.disabled=start+count>=list.length;
      prev.setAttribute("aria-label","Previous page");next.setAttribute("aria-label","Next page");
    }
    publish(title,[["Focus","Prior","Current",...Object.values(columns)],...list.map(r=>[focus,period(prior),period(now),...Object.keys(columns).map(k=>r[k]??"")])]);
  }
  reset();
  add(host,"div",sales?"Win backs had prior FCT on "+focus+". Prospects had none in either period. Both groups are active on peers only this period.":movement?"Share change is measured in percentage points across selected channels. Default order is largest absolute FCT change first.":"FCT is measured in seconds. Select a row for details.","v-context");
}
