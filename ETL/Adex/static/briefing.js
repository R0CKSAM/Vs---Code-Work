// V2 shares the existing authenticated shell, filter state, confirmation dialogs and CSV writer.
(() => {
  const cards = el("briefCards"), scope = el("briefScope");
  const nav = document.querySelector(".workspace-nav");
  const titles = {
    overview:"Performance overview", yearly:"Yearly overview", zones:"Zone performance",
    activity:"Advertisers", opportunities:"Who should we approach?", shortlist:"Sales shortlist",
    "sales-analysis":"Advertiser movement", "sales-growth":"FCT recovery planner", tables:"Data tables"
  };
  const make = (tag, text="", cls="") => node(tag,text,cls);
  function action(label, click, cls="") {
    const b = make("button",label,cls);
    b.type="button";
    b.onclick=click;
    return b;
  }
  const heading=make("h1"), csv=action("↓  CSV",()=>confirmCsvDownload(heading.textContent,
    ()=>downloadCsv(heading.textContent+".csv",exportRows[0],exportRows.slice(1))));
  const filters=action("Filters",()=>toggleFilters(filterControls.hidden));
  const other=make("div","","brief-peers");
  const tableButton=action("Data tables",()=>{
    if(location.hash!=="#tables")history.pushState(null,"","#tables");
    paint();
  });
  const logo=workspaceRail.querySelector("img");
  logo.src="/assets/india-tv-logo.png";
  nav.before(make("small","Performance"));
  viewButtons[4].before(make("small","Sales"));
  nav.append(tableButton);
  nav.after(other);
  layoutToggle.hidden=true;
  filterHeader.prepend(heading,el("openDates"),filters,el("resetFilters"),el("applyFilters"),csv);
  el("resetFilters").textContent="↺";
  el("resetFilters").title="Reset filters";
  el("resetFilters").setAttribute("aria-label","Reset filters");
  el("applyFilters").textContent="Apply";
  filterControls.prepend(make("h2","Shared filters"),action("Close",()=>toggleFilters(false),"brief-close"));
  filterControls.hidden=true;
  filters.setAttribute("aria-expanded","false");
  function toggleFilters(open) {
    closePanels();
    filterControls.hidden=!open;
    filters.setAttribute("aria-expanded",String(open));
    if(!open) filters.focus();
  }
  document.addEventListener("keydown",e=>{
    if(e.key==="Escape" && !filterControls.hidden && !document.querySelector("dialog[open]") &&
       el("filterValues").hidden && el("datePanel").hidden) toggleFilters(false);
  },true);
  document.addEventListener("pointerdown",e=>{
    if(!filterControls.hidden && !filterHeader.contains(e.target) && !e.target.closest("dialog")) toggleFilters(false);
  });
  el("openDates").addEventListener("click",()=>{filterControls.hidden=true;filters.setAttribute("aria-expanded","false");});
  let data, key, list="Win back", target=25, seconds=6000, exportRows=[];
  function go(id,group) {
    if(group) list=group;
    if(view===id) paint();
    else viewButtons.find(b=>b.dataset.view===id).click();
  }
  nav.addEventListener("click",e=>{
    if(location.hash==="#tables" && e.target.closest("[data-view]")?.dataset.view===view){
      history.pushState(null,"",view==="overview"?location.pathname+location.search:"#"+view);
      paint();
    }
  },true);
  window.addEventListener("popstate",paint);
  window.adexBriefing=async()=>{
    filterControls.hidden=true;
    filters.setAttribute("aria-expanded","false");
    const params=active.toString();
    if(data && key===params && dateCoverageKey!==undefined && revision===data.revision && availableDateMonths!==undefined) {
      paint(); return;
    }
    const current=beginReport("Preparing sales briefing…");
    csv.disabled=true;
    data=null;
    heading.textContent=titles[view];
    scope.replaceChildren();
    cards.replaceChildren();
    other.replaceChildren();
    try {
      const response=await get("/api/briefing?"+params,current.signal);
      if(current!==reportRequest) return;
      data=response; key=params; revision=data.revision;
      paint();
    } catch(err) {
      if(!current.signal.aborted) cards.replaceChildren(make("p",err.message));
    } finally {finishReport(current);}
  };
  const num=x=>x==null?"—":number.format(x);
  const pct=x=>x==null?"—":(100*x).toFixed(2)+"%";
  const ratio=(a,b)=>b>0 && a!=null?a/b:null;
  function panel(title, size=12, tone="") {
    const p=make("article","","span"+size+" "+tone);
    p.append(make("h2",title));
    cards.append(p);
    return p;
  }
  const metric=(p,value,label)=>p.append(make("strong",value,"brief-value"),make("p",label));
  function line(p,label,value) {
    const row=make("div","","brief-line");
    row.append(make("span",label),make("b",value)); p.append(row);
  }
  function link(p,label,id,group) {
    p.append(action(label+"  ↗",()=>go(id,group),"brief-link"));
  }
  function table(p,headers,rows,save=true) {
    if(save) exportRows=[headers,...rows];
    const wrap=make("div","","brief-table"), t=make("table");
    const head=t.createTHead().insertRow(), body=t.createTBody();
    headers.forEach(h=>head.append(make("th",h)));
    let i=0;
    function more(){
      for(const r of rows.slice(i,i+100)){
        const tr=body.insertRow();
        for(const v of r)tr.append(make("td",typeof v==="number"?num(v):v??"—"));
      }
      i+=100;
    }
    more();
    wrap.onscroll=()=>{if(i<rows.length && wrap.scrollTop+wrap.clientHeight>=wrap.scrollHeight-120) more();};
    wrap.append(t);p.append(wrap);
    if(!rows.length)p.append(make("p","No matching records."));
  }
  function ring(p,value,label) {
    const box=make("div","","brief-ring"), svg=document.createElementNS("http://www.w3.org/2000/svg","svg");
    svg.setAttribute("viewBox","0 0 120 120");
    for(const fill of [false,true]){
      const c=document.createElementNS(svg.namespaceURI,"circle");
      for(const [k,v] of Object.entries({cx:60,cy:60,r:51,pathLength:100,fill:"none",stroke:fill?"#006953":"#c4daf7","stroke-width":8}))
        c.setAttribute(k,v);
      if(fill)c.setAttribute("stroke-dasharray",Math.min(100,Math.max(0,value*100))+" 100");
      svg.append(c);
    }
    box.append(svg,make("b",label));p.append(box);
  }
  function paint(){
    if(!data)return;
    const page=location.hash==="#tables"?"tables":view;
    heading.textContent=titles[page];
    tableButton.setAttribute("aria-pressed",String(page==="tables"));
    for(const b of viewButtons)b.setAttribute("aria-pressed",String(b.dataset.view===page));
    cards.replaceChildren();scope.replaceChildren();other.replaceChildren();
    el("briefing").parentElement.scrollTop=0;
    csv.disabled=true;
    const {periods,focus,channels,zones,clients}=data;
    const year=Math.max(...Object.keys(periods).map(Number));
    if(!channels?.length || !channels.some(r=>r[1]!=null)){
      panel("No matching activity").append(make("p","Change the selected channels, dates or filters."));return;
    }
    const range=y=>dateLabel(periods[y].from,periods[y].to);
    const ok=data.comparable && [year,year-1].every(y=>periods[y] && periods[y].expected===periods[y].covered);
    const comparison=ok?range(year)+" vs "+range(year-1):range(year)+" · Incomplete coverage, comparison unavailable";
    const now=channels.filter(r=>r[1]!=null), prior=channels.filter(r=>r[2]!=null).sort((a,b)=>b[2]-a[2]);
    const total=now.reduce((s,r)=>s+r[1],0), oldTotal=prior.reduce((s,r)=>s+r[2],0);
    const row=channels.find(r=>r[0]===focus), cur=row?.[1]??(data.currentCovered?0:null), old=ok?(row?.[2]??0):null;
    const delta=ok?cur-old:null, growth=ratio(delta,old), frac=ratio(cur,total), prev=ratio(old,oldTotal);
    const rank=rows=>{
      const item=rows.find(r=>r[0]===focus), col=rows===now?1:2;
      return item?1+rows.filter(r=>r[col]>item[col]).length:"—";
    };
    scope.append(make("b",comparison),make("span",now.length+" reporting channels"),make("span",active.getAll("inhouse").length?"Inhouse "+active.getAll("inhouse").join(", "):"All inhouse values"));
    other.append(make("small","Comparison"),make("b",focus),...now.filter(r=>r[0]!==focus).slice(0,5).map(r=>make("span",r[0])));
    if(now.length>6)other.append(make("span","+"+(now.length-6)+" others"));
    const groups={"Win back":[],Prospect:[],Retained:[],Added:[],Lapsed:[],Active:[]};
    for(const r of clients){
      if(r[1]>0)groups.Active.push(r);
      if(!ok)continue;
      if(r[1]>0) groups[r[2]>0?"Retained":"Added"].push(r);
      else {
        if(r[2]>0)groups.Lapsed.push(r);
        if(r[3]>0)groups[r[2]>0?"Win back":"Prospect"].push(r);
      }
    }
    const wins=groups["Win back"].length, prospects=groups.Prospect.length, leads=wins+prospects;
    const priorN=groups.Retained.length+groups.Lapsed.length;
    const gap=ok?Math.max(0,-delta):0;
    const selectedZones=active.getAll("zone");
    const highlight=selectedZones.length?selectedZones:["North","West"];
    const loss=zones.filter(r=>highlight.includes(r[0])).reduce((s,r)=>s+(r[2]||0)-(r[1]||0),0);
    const count=k=>ok||k==="Active"?num(groups[k].length):"—";
    const headings=["Channel",range(year)+" FCT sec.",ok?range(year-1)+" FCT sec.":"Prior unavailable","Share","YoY"];
    const covered=new Set(data.coveredChannels??[focus]);
    const rows=channels.map(([name,a,b])=>[name,a,ok?b:null,pct(ratio(a,total)),ok&&a!=null&&covered.has(name)?pct(ratio(a-b,b)):"—"]);
    exportRows=[headings,...rows];
    if(data.currentCovered===false && page!=="tables"){
      panel("Incomplete coverage for "+focus).append(make("p","Some selected months have no channel records. Choose another period or open Data tables for recorded totals."));
      return;
    }
    if(!ok && ["opportunities","shortlist","sales-analysis","sales-growth"].includes(page)){
      panel("Prior-year data unavailable").append(make("p","Select a period with matching months in both years."));
      return;
    }
    const clientHead=["Advertiser",focus+" FCT sec.","Prior FCT sec.","Peer FCT sec."];
    if(page==="overview"){
      const hero=panel(focus+" FCT",7,"hero");
      link(hero,"Compare years","yearly");
      metric(hero,num(cur)+" sec",range(year));
      line(hero,"Year on year",pct(growth)+"  ·  "+num(delta)+" sec");
      line(hero,"Share of selected FCT",pct(frac)+(prev!=null&&frac!=null?"   /   "+((frac-prev)*100).toFixed(2)+" pp":""));
      line(hero,"Rank by FCT",rank(now)+" of "+now.length+(ok?"   ·   Previously "+rank(prior):""));
      const minute=panel("Every minute of ad time",5);
      ring(minute,frac,frac==null?"—":(60*frac).toFixed(2)+" s");
      minute.append(make("p",focus+"’s share of every 60 seconds of selected FCT."));
      line(minute,"Prior year",prev==null?"—":(60*prev).toFixed(2)+" s");
    }
    if(page==="yearly"){
      const summary=panel(focus+" performance",8);
      table(summary,["Metric",ok?range(year-1):"Prior unavailable",range(year),"Change"],[
        ["FCT seconds",old,cur,delta],
        ["Share",pct(prev),pct(frac),prev!=null&&frac!=null?((frac-prev)*100).toFixed(2)+" pp":null],
        ["Channel rank",ok?rank(prior):null,rank(now),ok&&Number.isFinite(rank(prior)-rank(now))?rank(prior)-rank(now):null],
        ["Advertisers",ok?priorN:null,groups.Active.length,ok?groups.Active.length-priorN:null]
      ]);
      const change=panel("FCT change",4,"blue");
      metric(change,pct(growth),ok?num(delta)+" seconds vs last year":"No comparable base");
      link(change,"Explore zones","zones");
      const minute=panel("Share of every minute of selected FCT");
      for(const [y,v] of [[year-1,prev],[year,frac]]){
        if(v==null)continue;
        line(minute,range(y),pct(v)+"   ·   "+(60*v).toFixed(2)+" sec");
        const bar=make("progress");bar.max=1;bar.value=v;minute.append(bar);
      }
    }
    if(page==="tables")table(panel("Channel comparison"),headings,rows);
    if(page==="overview"||page==="zones"){
      const z=panel(highlight.join(" and "),page==="zones"?6:4,"mint");
      if(page==="zones"&&gap&&loss>=0&&loss<=gap){
        ring(z,loss/gap,pct(loss/gap));
        z.append(make("p","Share of the net FCT decline"));
        line(z,"Other zones",pct(1-loss/gap));
      }else metric(z,gap?pct(loss/gap):num(ok?-loss:null),gap?"of the net FCT decline":"FCT change in seconds");
      if(page==="overview")link(z,"Compare zones","zones");
      if(page==="zones"){
        const all=panel(focus+" across all zones",6);
        line(all,range(year),num(cur)+" sec");line(all,"Prior year",num(old));line(all,"Change",num(delta));line(all,"Year on year",pct(growth));
        table(panel("Zone comparison"),["Zone",focus+" FCT sec.","Prior FCT sec.","Peer FCT sec."],zones.map(([z,a,b,c])=>[z,a,ok?b:null,c]));
      }
    }
    if(["overview","activity"].includes(page)){
      const buyers=panel("Advertisers on "+focus,page==="overview"?8:12);
      link(buyers,"View movement","sales-analysis");
      const grid=make("div","","brief-grid");
      for(const k of ["Active","Retained","Lapsed","Added"]){
        const item=action("",()=>go("activity",k));
        metric(item,count(k),k);
        grid.append(item);
      }
      buyers.append(grid);
    }
    if(page==="sales-analysis"){
        const movement=panel("How the advertiser base changed",8);
        const flow=panel("Client retention",4,"mint");
        if(ok&&priorN)ring(flow,groups.Retained.length/priorN,pct(groups.Retained.length/priorN));
        else flow.append(make("p","No comparable base"));
        link(flow,"See lapsed clients","activity","Lapsed");
        if(ok){
          const values=[priorN,groups.Lapsed.length,groups.Retained.length,groups.Added.length,groups.Active.length];
          const chart=make("div","","brief-waterfall");
          const max=Math.max(...values,1);
          values.forEach((value,i)=>{
            const col=make("div"), bar=make("div","","brief-bar");
            bar.style.height=100*value/max+"%";
            if(i===1||i===3)bar.style.bottom=100*values[2]/max+"%";
            bar.append(make("b",(i===1?"−":i===3?"+":"")+num(value)));
            col.append(bar,make("span",["Prior","Lapsed","Retained","Added","Current"][i]));
            chart.append(col);
          });
          movement.append(chart);
          const follow=panel("Next steps for "+num(groups.Lapsed.length)+" lapsed advertisers");
          line(follow,"Still active on peers",num(wins));
          line(follow,"No current FCT on selected channels",num(groups.Lapsed.length-wins));
          link(follow,"Sales shortlist","shortlist","Win back");
        }else movement.append(make("p","Select a period with prior-year coverage."));
        exportRows=[["Movement","Advertisers"],...["Active","Retained","Lapsed","Added"].map(k=>[k,count(k)])];
    }
    if(page==="overview"||page==="opportunities"){
      const sales=panel("Who should we approach?",page==="overview"?8:12);
      for(const k of ["Win back","Prospect"]){
        const r=make("div","","brief-line");
        r.append(make("strong",count(k)),make("b",k),make("span",k==="Win back"?"Lapsed clients still on peers":"Peer clients absent in both periods"));
        link(r,"View list","shortlist",k);sales.append(r);
      }
      if(page==="opportunities"){
        link(sales,"Open sales shortlist","shortlist","Win back");
        metric(panel("Active on peers only",6,"blue"),num(ok?leads:null),"Advertisers to approach");
        metric(panel("Outside the shortlist",6),num(ok?groups.Lapsed.length-wins:null),"Lapsed clients without current peer FCT");
        exportRows=[["Group",...clientHead],...["Win back","Prospect"].flatMap(k=>groups[k].map(r=>[k,...r]))];
      }
    }
    if(page==="shortlist"||page==="activity"){
      if(page==="shortlist"){
        const summary=panel("Sales shortlist by group");
        table(summary,["Group","Prior on "+focus,"Current on "+focus,"Current on peers","Advertisers"],
          ok?[["Win back","Active","None","Active",wins],["Prospect","None","None","Active",prospects]]:[],false);
      }
      const choices=page==="activity"?(ok?["Active","Retained","Lapsed","Added"]:["Active"]):["Win back","Prospect"];
      if(!choices.includes(list))list=choices[0];
      const p=panel(focus+" · "+count(list)+" advertisers");
      for(const k of choices)p.append(action(k+"  "+count(k),()=>{list=k;paint();},k===list?"chosen":""));
      table(p,clientHead,groups[list].map(([n,a,b,c])=>[n,a,ok?b:null,c]));
    }
    if(page==="overview"||page==="sales-growth"){
      const plan=panel("What-if scenario",4,"blue");
      if(!gap){
        plan.append(make("p",ok?"No net FCT decline to recover.":"A prior period is required."));
        if(page==="sales-growth")exportRows=[];
      }
      else if(page==="overview"){
        metric(plan,"Recover "+target+"% of lost FCT",num(Math.ceil(gap*target/100/seconds))+" advertisers at "+num(seconds)+" seconds each");
      }else{
        line(plan,"FCT gap",num(gap)+" sec");
        plan.append(make("p","Target share of the gap"));
        plan.classList.add("brief-assumptions");
        const output=panel("Minimum advertisers needed",8,"mint");
        const comparisonTable=panel("How the target changes",8);
        const input=make("input");input.type="number";input.min=1;input.max=100000000;input.value=seconds;
        const label=make("label","Additional seconds per advertiser");
        label.append(input);
        for(const v of [25,50,75,100])plan.append(action(v+"%",()=>{target=v;paint();},v===target?"chosen":""));
        plan.append(label,make("p","Assumes equal additions and unchanged existing bookings."));
        input.oninput=()=>{
          comparisonTable.replaceChildren(make("h2","How the target changes"));
          csv.disabled=!input.value||!input.validity.valid;
          if(csv.disabled){output.replaceChildren(make("p","Enter a positive whole number up to 100,000,000."));return;}
          seconds=Number(input.value);
          const need=s=>Math.ceil(gap*target/100/s), gain=need(seconds)*seconds;
          output.replaceChildren(make("h2","Minimum advertisers needed"));
          metric(output,num(need(seconds)),num(gain)+" additional FCT seconds");
          const bar=make("progress");bar.max=gap;bar.value=gain;output.append(bar);
          line(output,pct(gain/gap)+" of gap",num(Math.max(0,gap-gain))+" seconds remain");
          table(comparisonTable,["Seconds per advertiser","Advertisers","Share of shortlist"],[...new Set([Math.max(1,Math.round(seconds/2)),seconds,seconds*2])].map(s=>[s,need(s),pct(ratio(need(s),leads))]));
        };
        input.oninput();
      }
      link(plan,page==="overview"?"Open planner":"Sales shortlist",page==="overview"?"sales-growth":"shortlist");
    }
    csv.disabled=exportRows.length<2;
  }
})();
