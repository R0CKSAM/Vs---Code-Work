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
  const unit=({daily:"Day",weekly:"Week"})[data.grain]||"Month";
  const interval=unit==="Day"?"Daily":unit+"ly";
  const reports={
    zones:["Zones","Zone performance"],movement:["Client movement","Advertiser movement"],
    shortlist:["Sales shortlist","Sales opportunities"],months:[interval+" trend",interval+" FCT"]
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
    applyReportDates(null);
    add(host,"p",comparisonMode()==="none"?"Turn on a comparison in the date selector to view this report.":
      "Choose a channel and a date range with records in both periods.");return;
  }
  const period=p=>p.label||dateLabel(p.from,p.to);
  applyReportDates({prior:period(prior),current:period(now)},true);
  const multi=comparisonMode()!=="yoy"||now.from.slice(0,4)!==now.to.slice(0,4);
  const previousLabel=multi?period(prior):year-1,currentLabel=multi?period(now):year;
  const context=add(host,"div","","v-context");
  context.append(node("b",focus,"focus-name")," / "+channels.length+" channels");
  const zones=tab==="zones",sales=tab==="shortlist",months=tab==="months",movement=tab==="movement";
  const fmt=n=>n==null?"—":number.format(n);
  const signed=n=>(n>0?"+":"")+fmt(n);
  const pct=(n,unit="%")=>wholeMetric(n,unit,true);
  const tone=n=>n>0?"v-up":n<0?"v-down":"";
  const sum=(rows,key)=>rows.reduce((s,r)=>s+r[key],0);
  const peers=(name,i)=>data.peers?.[i]?.buyers.get(name.trim().toLowerCase())||[];
  function record(name,current,old,index){
    const change=current==null||old==null?null:current-old;
    return {name,current,old,index,change,size:change==null?null:Math.abs(change),growth:change!=null&&old>0?100*change/old:null};
  }
  let rows=[];
  if(months&&data.points){
    rows=data.points.map((p,i)=>{
      const before=p.priorId?monthLabel(p.priorId):"—",after=p.id?monthLabel(p.id):"—";
      const label=comparisonMode()==="yoy"?after:
        !p.id?"Previous only · "+before:!p.priorId?"Current only · "+after:before+" → "+after;
      return {...record(label,p.current,p.prior,i),before,after};
    });
  }else if(months){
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
    const peak=largest(rows.filter(r=>r.current!=null),"current");
    const compared=rows.filter(r=>r.change!=null).length;
    summary(gains.length+" "+unit.toLowerCase()+(gains.length===1?"":"s")+" above the previous period",(peak.after||peak.name)+" had the highest current FCT at "+fmt(peak.current)+" seconds.",
      "Periods with growth",gains.length+" of "+compared,period(now));
  }else if(zones){
    const insights=[];
    const fact=(topic,title,detail)=>insights.push({topic,title,detail});
    const percent=(a,b)=>share.format(a/b);
    const lead=largest(rows,"current");
    const before=largest(rows,"old");
    const summaryLine=r=>fmt(r.old)+" prior → "+fmt(r.current)+" current FCT seconds.";
    const movers=(total.change<0?losses:gains).slice().sort((a,b)=>b.size-a.size);
    if(total.size&&movers.length>=2&&rows.length>2){
      const pair=movers.slice(0,2),amount=sum(pair,"size");
      fact("Impact",pair.map(r=>r.name).join(" and ")+" account for "+percent(amount,total.size)+" of the net "+(total.change<0?"decline":"gain"),
        "Together they "+(total.change<0?"lost ":"gained ")+fmt(amount)+" seconds. "+pair[0].name+" alone contributed "+fmt(pair[0].size)+".");
    }
    if(rows.length>1&&total.current>0){
      fact("FCT mix",lead.name+" accounts for "+percent(lead.current,total.current)+" of "+focus+" FCT",summaryLine(lead));
      if(total.old>0){
        const shift=rows.map(r=>({name:r.name,a:r.old/total.old,b:r.current/total.current}))
          .sort((x,y)=>Math.abs(y.b-y.a)-Math.abs(x.b-x.a))[0];
        if(Math.abs(shift.b-shift.a)>=0.0001)fact("Mix shift",shift.name+" share of "+focus+" FCT "+(shift.b>shift.a?"rose":"fell")+" by "+wholeMetric(100*Math.abs(shift.b-shift.a)," pp"),
          "Its share moved from "+percent(shift.a,1)+" to "+percent(shift.b,1)+" across the selected zones.");
        if(before.name!==lead.name&&before.old>lead.old&&lead.current>before.current)
          fact("Leadership",lead.name+" overtook "+before.name+" in FCT","It trailed by "+fmt(before.old-lead.old)+" seconds and now leads by "+fmt(lead.current-before.current)+".");
      }
    }
    if(gains.length&&losses.length){
      const up=sum(gains,"size"),down=sum(losses,"size");
      fact("Offset","Gains "+(up>down?"exceeded losses by "+fmt(up-down)+" seconds":"offset "+percent(up,down)+" of losses"),
        "Growing zones added "+fmt(up)+" seconds while declining zones lost "+fmt(down)+".");
    }
    for(const [list,verb] of [[losses,"lost"],[gains,"gained"]]){
      const r=largest(list,"size");
      if(r)fact(list.length>1?"Largest "+(verb==="lost"?"loss":"gain"):"Zone change",r.name+" "+verb+" "+fmt(r.size)+" FCT seconds",
        summaryLine(r)+(r.growth==null?" No prior FCT.":" "+pct(r.growth)+" "+comparisonLabel()+"."));
    }
    const report=data.zoneReports?.[0];
    if(report?.channels.length>1){
      const zone=report.zones.find(z=>z.name===lead.name);
      const competitors=report.channels.map((name,i)=>({name,value:zone?.cells[i]?.seconds??0})).filter(c=>c.name!==focus);
      const peer=largest(competitors,"value");
      if(peer?.value>0&&lead.current>0&&zone?.cells[report.channels.indexOf(focus)]?.seconds===lead.current){
        const gap=lead.current-peer.value;
        fact("Competition",lead.name+" · "+focus+(gap===0?" tied with ":gap>0?" led ":" trailed ")+peer.name+(gap?" by "+fmt(Math.abs(gap))+" sec":""),
          focus+" recorded "+fmt(lead.current)+" seconds against "+fmt(peer.value)+" for the strongest selected peer.");
      }
    }
    if(!insights.length)fact("Comparison","FCT held steady",summaryLine(total));
    // Shuffle once per report, keeping the order stable during table interactions.
    for(let i=insights.length-1;i>0;i--){
      const j=Math.floor(Math.random()*(i+1));
      [insights[i],insights[j]]=[insights[j],insights[i]];
    }
    summary("","","Net FCT change",signed(total.change)+" sec",total.growth==null?"No prior FCT":pct(total.growth)+" "+comparisonLabel(),total.change);
    const controls=add(note,"div","","v-insight-controls");
    note.prepend(controls);
    const label=note.querySelector("small"),headline=note.querySelector("h2"),body=note.querySelector("span");
    controls.append(label);
    headline.setAttribute("aria-live","polite");
    let index=0;
    function display(step){
      index=(index+step+insights.length)%insights.length;
      const item=insights[index];
      label.textContent="Key finding · "+item.topic;
      headline.textContent=item.title;
      body.textContent=item.detail;
      position.textContent=insights.length>1?(index+1)+" / "+insights.length:"";
    }
    const position=add(controls,"span");
    if(insights.length>1){
      button(controls,"‹",()=>display(-1)).setAttribute("aria-label","Previous finding");
      button(controls,"›",()=>display(1)).setAttribute("aria-label","Next finding");
    }
    display(0);
  }else{
    const r=largest(rows,"size");
    summary(r.name,fmt(r.old)+" prior → "+fmt(r.current)+" current FCT seconds","Largest absolute change",signed(r.change)+" sec",r.growth==null?"New advertiser":pct(r.growth)+" "+comparisonLabel(),r.change);
  }
  const grid=add(host,"div","","v-grid");
  const main=add(grid,"div","","v-panel"),detail=add(grid,"div","","v-panel v-detail");
  const header=add(main,"div","","v-head");
  add(header,"h2",zones?"Zone FCT":months?"FCT by "+unit.toLowerCase():sales?"Advertisers":focus+" FCT");
  const pills=add(header,"div"),wrap=add(main,"div","","v-scroll");
  const table=add(wrap,"table"),foot=add(main,"div","","v-foot");
  const columns=sales?{name:"Advertiser",group:"Group",peer:"Peer FCT (sec)",top:"Top peer"}:
    {name:zones?"Zone":months?unit:"Advertiser",old:previousLabel,current:currentLabel,change:"Change (sec)",...(movement?{share:"Share Δ (pp)"}:{growth:comparisonLabel()+" %"})};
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
    const baseline=r.before||(months&&comparisonMode()==="yoy"?"the same "+unit.toLowerCase()+" last year":previousLabel);
    const unpaired=months&&(r.before==="—"||r.after==="—");
    let caption;
    if(sales)caption="Peer FCT · "+currentLabel;
    else if(r.change==null)caption=unpaired?"No matching period":"Missing source data";
    else caption=r.growth==null?"No prior FCT":pct(r.growth)+" vs "+baseline;
    add(callout,"span",caption);
    function line(label,value,cls=""){
      const d=add(detail,"div","","v-line "+cls);
      add(d,"span",label);add(d,"b",value);
    }
    if(zones){
      const report=data.zoneReports[0],zone=report.zones.find(z=>z.name===r.name);
      add(detail,"h3","FCT by channel · "+currentLabel+" (sec)");
      const ranking=report.channels.map((name,i)=>[name,zone?.cells[i]?.seconds??0]).sort((a,b)=>b[1]-a[1]);
      ranking.forEach(([name,n],i)=>line((i+1)+"  "+name,fmt(n),focus===name?"v-focus":"v-channel"));
    }else if(months){
      add(detail,"h3",interval+" FCT · seconds");
      const svg=document.createElementNS("http://www.w3.org/2000/svg","svg");
      svg.setAttribute("viewBox","0 0 320 150");
      const max=Math.max(1,...rows.flatMap(x=>[x.current,x.old]));
      for(const key of ["old","current"]){
        const points=rows.map(x=>x[key]==null?null:[10+300*x.index/Math.max(rows.length-1,1),137-125*x[key]/max]);
        const color=key==="old"?"var(--prior-strong)":"var(--current-strong)";
        const path=document.createElementNS(svg.namespaceURI,"path");
        path.setAttribute("d",points.map((p,i)=>p?(points[i-1]?"L":"M")+p.join(" "):"").join(" "));path.setAttribute("stroke",color);
        path.setAttribute("stroke-width","2");path.setAttribute("fill","none");svg.append(path);
        points.forEach((point,i)=>{
          if(!point)return;
          const [x,y]=point;
          const dot=document.createElementNS(svg.namespaceURI,"circle");
          for(const [k,v] of Object.entries({cx:x,cy:y,r:i===r.index?5:2,fill:color}))dot.setAttribute(k,v);
          const tip=document.createElementNS(svg.namespaceURI,"title");
          tip.textContent=((key==="old"?rows[i].before:rows[i].after)||rows[i].name)+" · "+(key==="old"?"Previous":"Current")+" · "+fmt(rows[i][key])+" sec";
          dot.append(tip);svg.append(dot);
        });
      }
      detail.append(svg);
      if(rows.length>1)line(rows[0].name,rows.at(-1).name);
      const point=data.points?.[r.index];
      const oldLabel=point?.priorId?monthLabel(point.priorId):multi?"No matching period":r.name+" "+(year-1);
      line("● Prior · "+oldLabel,fmt(r.old),"v-prior");
      line("● Current · "+(point?(point.id?r.after:"No matching period"):multi?r.name:r.name+" "+year),fmt(r.current),"v-current");
    }else if(sales){
      line("Group",r.group);line(focus+" · "+previousLabel,fmt(r.old)+" sec","v-prior");line(focus+" · "+currentLabel,"No FCT","v-current");
      for(const [channel,n] of peers(r.name,0))line(channel,fmt(n)+" sec","v-channel");
    }else{
      add(detail,"h3",focus+" share of advertiser FCT");
      for(const i of [1,0]){
        line(String(i?previousLabel:currentLabel),wholeMetric(r.shares[i],"%"),i?"v-prior":"v-current");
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
      const th=add(head,"th","",key==="old"?"period-prior":key==="current"?"period-current":"");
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
        if(k==="top"&&n)td.className="channel-name";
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
