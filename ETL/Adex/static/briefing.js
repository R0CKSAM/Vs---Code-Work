// Briefing and original reports share filters, confirmation dialogs and CSV export.
(() => {
  const cards = el("briefCards"), scope = el("briefScope");
  const nav = document.querySelector(".workspace-nav");
  let overviewFinding;
  let v4Tab="zones";
  const titles = {v4:"Data tables V4",
    overview:"Performance overview", zones:"Zone performance",
    activity:"Advertisers", opportunities:"Sales opportunities",
    "sales-analysis":"Advertiser movement", "sales-growth":"Sales growth"
  };
  const make = (tag, text="", cls="") => node(tag,text,cls);
  function action(label, click, cls="") {
    const b = make("button",label,cls);
    b.type="button";
    b.onclick=click;
    return b;
  }
  const heading=make("h1"), csv=action("↓  CSV",()=>{
    const label=tableRoutes.get(tableKey)?.label||heading.textContent;
    confirmCsvDownload(label,()=>downloadCsv(label+".csv",exportRows[0],exportAdvertisers?exportAdvertisers():exportRows.slice(1)));
  });
  const filters=action("Filters",()=>toggleFilters(filterControls.hidden));
  const other=make("div","","brief-peers");
  const logo=workspaceRail.querySelector("img");
  logo.src="/assets/india-tv-logo.png";
  if(["overview","zones","activity"].some(canView))nav.prepend(make("small","Performance"));
  if(["opportunities","sales-analysis","sales-growth"].some(canView))nav.querySelector('[data-view="opportunities"]').before(make("small","Sales"));
  nav.querySelector('[data-view="shortlist"]').hidden=true;
  nav.querySelector('[data-view="yearly"]').hidden=true;
  const library=el("reportLibrary"), bar=el("libraryBar");
  const libraryButton=nav.querySelector('[data-view="data-tables"]');
  const reportLink=(key,label)=>{
    const button=action(label,()=>{
      if(key==="activity")activityYear=undefined;
      openTable(key);
    });
    button.dataset.tableKey=key;
    return button;
  };
  const compactNav=matchMedia("(max-width:850px)");
  const categories=new Map();
  const shortNames={overview:"Channel",zones:"Yearly zones",activity:"Advertisers",opportunities:"Agencies",category:"Category & brand"};
  function expandCategory(group){
    for(const [name,{toggle,menu}] of categories){
      menu.hidden=name!==group;
      toggle.setAttribute("aria-expanded",String(!menu.hidden));
    }
  }
  if(canView("reports"))nav.append(make("small","Reports"));
  for(const [group,items] of canView("reports")?tableGroups:[]){
    const card=make("section","","library-card");
    card.append(make("h2",group));
    const first=items[0][0];
    const menu=make("div","","table-children");
    menu.id="reports-"+first;
    menu.hidden=true;
    menu.setAttribute("role","group");
    menu.setAttribute("aria-label",group);
    const toggle=action(shortNames[first],()=>{
      expandCategory(menu.hidden?group:null);
      if(!menu.hidden&&!compactNav.matches)menu.scrollIntoView({block:"nearest"});
    },"brief-data-tab");
    toggle.dataset.tableGroup=first;
    toggle.title=group;
    toggle.setAttribute("aria-label",group);
    toggle.setAttribute("aria-controls",menu.id);
    toggle.setAttribute("aria-expanded","false");
    toggle.prepend(make("span","","workspace-icon"));
    for(const [key,label] of items){
      card.append(reportLink(key,label));
      menu.append(reportLink(key,label));
    }
    menu.addEventListener("click",()=>{
      if(compactNav.matches){
        expandCategory(null);
        toggle.focus({preventScroll:true});
      }
    });
    categories.set(group,{menu,toggle});
    nav.append(toggle,menu);
    library.append(card);
  }
  function syncCategories(){
    const group=tableRoutes.get(tableKey)?.group;
    expandCategory(compactNav.matches?null:group);
    for(const [name,{menu,toggle}] of categories){
      toggle.classList.toggle("current-category",name===group);
      for(const link of menu.children){
        link.setAttribute("aria-pressed",String(link.dataset.tableKey===tableKey));
      }
    }
  }
  compactNav.addEventListener("change",syncCategories);
  document.addEventListener("pointerdown",event=>{
    if(compactNav.matches&&!event.target.closest(".table-children,[data-table-group]"))expandCategory(null);
  });
  nav.addEventListener("keydown",event=>{
    if(event.key!=="Escape")return;
    const toggle=nav.querySelector("[data-table-group][aria-expanded=true]");
    if(toggle){
      expandCategory(null);
      toggle.focus({preventScroll:true});
    }
  });
  const windowCard=make("section","","library-card library-window");
  const periodText=make("strong"), yearsText=make("p");
  windowCard.append(make("h2","Reporting window"),periodText,yearsText,
    make("p","Yearly zone reports compare matching calendar months. Select a value to see its advertisers."));
  library.append(windowCard);
  window.updateLibraryDates=()=>{
    const months=availableDateMonths;
    periodText.textContent=months?.length ? dateLabel(active.get("from")||months[0],active.get("to")||months.at(-1))
      : months===undefined?"Loading dates...":"No matching dates";
    const names=active.getAll("channel");
    yearsText.textContent=names.length ? names.length+(names.length===1?" selected channel":" selected channels"):"All matching channels";
  };
  const layouts=new Map([["classic","V1"],["new","V2"],["hybrid","V3"]]);
  // Browser preferences are optional, including in storage-restricted viewer sessions.
  function preference(name){
    try{return sessionStorage.getItem(name);}catch{return null;}
  }
  function savePreference(name,value){
    try{sessionStorage.setItem(name,value);}catch{ /* The in-page selection still applies. */ }
  }
  let version=preference("adex-table-layout");
  if(!layouts.has(version))version="new";
  const layout=make("div","","library-tabs layout-choice");
  layout.setAttribute("role","group");
  layout.setAttribute("aria-label","Table layout");
  const shortcuts=new Map();
  for(const [key,label] of layouts){
    const option=action(label,()=>switchLayout(key));
    option.title={classic:"Original tables",new:"Redesigned tables",hybrid:"Compact tables with visual comparisons"}[key];
    layout.append(option);
    const shortcut=key==="new"?libraryButton:action("Data tables "+label,()=>{
      switchLayout(key);
      if(!tableRoutes.get(tableKey)?.group)openTable("overview");
    });
    if(shortcut!==libraryButton)shortcut.prepend(libraryButton.querySelector(".workspace-icon").cloneNode(true));
    shortcuts.set(key,shortcut);
  }
  function applyLayout(){
    const report=!!tableRoutes.get(tableKey)?.group;
    const home=view==="data-tables";
    document.body.classList.toggle("library-report",report&&version==="new");
    document.body.classList.toggle("classic-report",report&&version==="classic");
    document.body.classList.toggle("hybrid-report",report&&version==="hybrid");
    document.body.classList.toggle("hybrid-library",home&&version==="hybrid");
    let i=0;
    for(const [key,shortcut] of shortcuts){
      layout.children[i++].setAttribute("aria-pressed",String(key===version));
      shortcut.setAttribute("aria-pressed",String((report||home)&&key===version));
    }
    if(report&&view==="zones")syncZoneLayout();
  }
  function switchLayout(value){
    version=value;
    savePreference("adex-table-layout",value);
    applyLayout();
    document.querySelector(".adex-workspace main").scrollTop=0;
  }
  libraryButton.addEventListener("click",()=>switchLayout("new"));
  window.refreshLibrary=()=>{
    const group=tableRoutes.get(tableKey)?.group;
    const home=view==="data-tables";
    document.body.classList.toggle("library-home",home);
    applyLayout();
    bar.hidden=!group&&!home;
    bar.replaceChildren();
    if(!home&&!group)return;
    const channels=active.getAll("channel");
    other.replaceChildren(make("small",channels.length?channels.length+" channels":"All channels"),
      ...channels.slice(0,6).map((c,i)=>make(i?"span":"b",c)));
    if(channels.length>6)other.append(make("span","+"+(channels.length-6)+" others"));
    window.updateLibraryDates();
    if(home){
      bar.append(layout);
      if(reportRequest){reportRequest.abort();finishReport(reportRequest);}
      return;
    }
    const tabs=make("div","","library-tabs");
    for(const [key,label] of tableGroups.find(([g])=>g===group)[1]){
      const t=reportLink(key,label);
      t.setAttribute("aria-pressed",String(key===tableKey));
      tabs.append(t);
    }
    bar.append(tabs,layout,action("Report library \u2192",()=>selectReportView(libraryButton),"library-back"));
  };
  const fourth=nav.querySelector('[data-view="v4"]');
  if(canView("reports"))nav.append(...shortcuts.values(),fourth);
  nav.append(other);
  layout.append(action("V4",()=>{
    v4Tab=/month/.test(tableKey)?"months":/shortlist|opportun/.test(tableKey)?"shortlist":/movement|activity|advertiser/.test(tableKey)?"movement":"zones";
    fourth.click();
  }));
  filterHeader.prepend(heading,el("openDates"),filters,el("resetFilters"),el("applyFilters"),csv);
  filterHeader.append(el("reportControls"),reportDownload);
  const detailButton=action("",()=>{
    const parent=tableRoutes.get(tableKey)?.parent;
    if(parent)return selectReportView(viewButtons.find(b=>b.dataset.view===parent));
    if(view==="opportunities")resetSalesShortlist();
    openTable(view==="activity"?"overlap":"shortlist");
  });
  detailButton.hidden=true;
  heading.after(detailButton);
  window.syncBriefingMode=(mode,tab)=>{
    const old=mode==="old";
    document.body.classList.toggle("old-report",old);
    el("briefing").hidden=old;
    csv.hidden=old;
    const route=tableRoutes.get(tableKey);
    const group=route?.group;
    const parent=route?.parent;
    const detailKey=view==="activity"?"overlap":view==="opportunities"?"shortlist":null;
    detailButton.hidden=!parent && (old || !detailKey);
    detailButton.textContent=parent?"← "+(parent==="activity"?"Advertisers":"Opportunities"):tableRoutes.get(detailKey)?.label||"";
    other.hidden=false;
    filterControls.hidden=true;
    filters.setAttribute("aria-expanded","false");
    if(old){
      tab.setAttribute("aria-pressed","false");
      heading.textContent=group==="Yearly Zone Performance"?group:route?.label||"Data tables";
    }
    if(!old && reportRequest){
      reportRequest.abort();
      finishReport(reportRequest);
    }
    syncCategories();
    const category=categories.get(group);
    const selected=category?.toggle||viewButtons.find(b=>b.dataset.view===parent)||tab;
    if(!category)selected.setAttribute("aria-pressed","true");
    selected.scrollIntoView({block:"nearest",inline:"nearest"});
    if(category&&!compactNav.matches)category.menu.querySelector('[aria-pressed=true]').scrollIntoView({block:"nearest"});
  };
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
    if(!open) filters.focus({preventScroll:true});
  }
  document.addEventListener("keydown",e=>{
    if(e.key==="Escape" && !filterControls.hidden && !document.querySelector("dialog[open]") &&
       el("filterValues").hidden && el("datePanel").hidden) toggleFilters(false);
  },true);
  document.addEventListener("pointerdown",e=>{
    if(!filterControls.hidden && !filterHeader.contains(e.target) && !e.target.closest("dialog")) toggleFilters(false);
  });
  el("openDates").addEventListener("click",()=>{filterControls.hidden=true;filters.setAttribute("aria-expanded","false");});
  let data, key, list="All", target=25, seconds=6000, exportRows=[], exportAdvertisers;
  function go(id,group) {
    if(!canView(id))return;
    if(group) list=group;
    if(view===id) paint();
    else viewButtons.find(b=>b.dataset.view===id).click();
  }
  // Build sparse per-channel advertiser sets once per applied filter selection.
  function peerIndex(report,focus){
    const buyers=new Map(),byChannel=new Map();
    for(const {name,by_channel} of report.clients){
      const id=name.trim().toLowerCase();
      const peers=[];
      for(const [channel,seconds] of Object.entries(by_channel)){
        if(!(seconds>0))continue;
        if(!byChannel.has(channel))byChannel.set(channel,new Map());
        byChannel.get(channel).set(id,seconds);
        if(channel!==focus)peers.push([channel,seconds]);
      }
      peers.sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0]));
      buyers.set(id,peers);
    }
    return {buyers,byChannel};
  }
  const scroller=el("briefing").parentElement;
  const currentPage=()=>view;
  window.adexBriefing=async()=>{
    const previousTop=cards.dataset.page===currentPage()?scroller.scrollTop:0;
    filterControls.hidden=true;
    filters.setAttribute("aria-expanded","false");
    const scopeParams=new URLSearchParams(active);
    if(sectionGrants)scopeParams.set("_section",view==="v4"?"reports":view);
    const params=scopeParams.toString();
    const overview=view==="overview";
    const needsImpact=overview && data?.focus==="India TV" && !data.impact?.category;
    const cached=data && !needsImpact && key===params && dateCoverageKey!==undefined && revision===data.revision && availableDateMonths!==undefined?data:null;
    const fourthTab=view==="v4"?v4Tab:null;
    const needsZones=view==="zones"||fourthTab==="zones";
    const needsMonthly=fourthTab==="months";
    const peerPeriods=view==="sales-analysis"||view==="activity"||fourthTab==="movement"?2:
      fourthTab==="shortlist"||view==="opportunities"?1:0;
    if(cached && (!needsZones||cached.zoneReports) && (!needsMonthly||cached.v4Months) && (!peerPeriods||cached.peers?.length>=peerPeriods)) {
      paint(previousTop); return;
    }
    const current=beginReport("Preparing sales briefing…");
    csv.disabled=true;
    data=null;
    heading.textContent=tableRoutes.get(tableKey)?.label||titles[view];
    scope.replaceChildren();
    cards.replaceChildren();
    other.replaceChildren();
    try {
      const response=cached||await get("/api/briefing?"+(overview?"impact=1&":"")+params,current.signal);
      if(current!==reportRequest) return;
      if(peerPeriods && response.channels?.length){
        const year=Math.max(...Object.keys(response.periods).map(Number));
        const peers=await Promise.all(Array.from({length:peerPeriods},async(_,i)=>{
          if(response.peers?.[i])return response.peers[i];
          const period=response.periods[year-i];
          if(!period||!period.covered)return null;
          const query=new URLSearchParams(params);
          query.set("from",period.from);
          query.set("to",period.to);
          const report=await get("/api/channel-clients?"+query,current.signal);
          if(report.revision!==response.revision)throw new Error("Data refreshed. Reload to compare channels.");
          return peerIndex(report,response.focus);
        }));
        if(current!==reportRequest)return;
        response.peers=peers;
      }
      if(needsZones && response.channels?.length && !response.zoneReports){
        const year=Math.max(...Object.keys(response.periods).map(Number));
        const reports=await Promise.all([year,year-1].map(y=>{
          const period=response.periods[y];
          if(!period||period.covered!==period.expected)return null;
          const query=new URLSearchParams(params);
          query.set("from",period.from);
          query.set("to",period.to);
          query.delete("years");
          return get("/api/zone-channels?"+query,current.signal);
        }));
        if(reports.some(r=>r&&r.revision!==response.revision))throw new Error("Data refreshed during comparison. Reload to use the latest figures.");
        response.zoneReports=reports;
      }
      if(current!==reportRequest) return;
      if(needsMonthly && response.channels?.length && !response.v4Months){
        if(response.focus==="India TV" && response.monthly)response.v4Months=response.monthly;
        else if(response.comparable){
          const y=Math.max(...Object.keys(response.periods).map(Number));
          const q=new URLSearchParams(params);
          q.set("channel",response.focus);
          q.set("from",response.periods[y-1].from);
          q.set("to",response.periods[y].to);
          q.set("insights","1");
          const report=await get("/api/report?"+q,current.signal);
          if(current!==reportRequest)return;
          const i=report.insights.chart_channels.indexOf(response.focus);
          if(report.revision!==response.revision||i<0)throw new Error("Monthly comparison unavailable. Refresh the report.");
          response.v4Months=Object.fromEntries(report.insights.trend.map(p=>[p.month,p.seconds[i]]));
        }
      }
      data=response; key=params; revision=data.revision;
      paint(previousTop);
    } catch(err) {
      if(!current.signal.aborted) cards.replaceChildren(make("p",err.message));
    } finally {finishReport(current);}
  };
  const num=x=>x==null?"—":number.format(x);
  const pct=share.format;
  const csvPct=x=>x==null?"—":(100*x).toFixed(2)+"%";
  const ratio=(a,b)=>b>0 && a!=null?a/b:null;
  const zoneUnits=new Map([["Original",1],["L",100000],["M",1000000]]);
  let zoneUnit=preference("adex-zone-unit");
  if(!zoneUnits.has(zoneUnit))zoneUnit="Original";
  function zoneNumber(seconds){
    if(!seconds||zoneUnit==="Original")return displayMetric(seconds);
    return wholeMetric(seconds/zoneUnits.get(zoneUnit),zoneUnit);
  }
  function zoneValue(period,seconds){
    const prior=period==="Prior";
    const value=make(prior?"small":"b",zoneNumber(seconds));
    if(seconds)value.dataset.seconds=seconds;
    value.title=seconds==null?period+" FCT unavailable":period+" FCT · "+num(seconds)+" seconds";
    return value;
  }
  function zoneToolbar(panel){
    const header=make("div","","zone-toolbar");
    const group=make("div","","zone-units");
    group.setAttribute("role","group");
    group.setAttribute("aria-label","FCT display units");
    for(const [unit,label] of [["Original","Original seconds"],["L","Lakhs (1,00,000 seconds)"],["M","Millions (10,00,000 seconds)"]]){
      const button=action(unit,()=>{
        if(zoneUnit===unit)return;
        zoneUnit=unit;
        savePreference("adex-zone-unit",unit);
        for(const option of group.children)option.setAttribute("aria-pressed",String(option===button));
        for(const value of panel.querySelectorAll("[data-seconds]"))value.textContent=zoneNumber(Number(value.dataset.seconds));
      });
      button.title=label;
      button.setAttribute("aria-label",label);
      button.setAttribute("aria-pressed",String(unit===zoneUnit));
      group.append(button);
    }
    header.append(panel.firstElementChild,group);
    panel.append(header);
  }
  function panel(title, size=12, tone="") {
    const p=make("article","","span"+size+" "+tone);
    const heading=make("h2",title);
    const focus=data?.focus;
    if(focus && title.startsWith(focus+" · ")){
      const label=make("span");
      label.append(make("b",focus,"focus-name"),title.slice(focus.length));
      heading.replaceChildren(label);
    }
    p.append(heading);
    cards.append(p);
    return p;
  }
  const metric=(p,value,label)=>p.append(make("strong",value,"brief-value"),make("p",label));
  function line(p,label,value) {
    const row=make("div","","brief-line");
    row.append(make("span",label),make("b",value)); p.append(row);
  }
  function link(p,label,id,group) {
    if(canView(id))p.append(action(label+"  ↗",()=>go(id,group),"brief-link"));
  }
  function positions(rows,column){
    const ranks=new Map();
    rows.forEach((row,i)=>{
      const seconds=row[column];
      if(seconds>0&&!ranks.has(seconds))ranks.set(seconds,i+1);
    });
    return ranks;
  }
  const yearlySort={column:4,direction:-1};
  function nextYearDirection(index){
    if(yearlySort.column===index)return -yearlySort.direction;
    return [0,1,10].includes(index)?1:-1;
  }
  function table(p,headers,rows,save=true,decorate=null,sorting=null) {
    if(save&&!sorting)exportRows=[headers,...rows];
    const wrap=make("div","","brief-table"),t=make("table");
    const head=t.createTHead().insertRow(),body=t.createTBody();
    const columns=sorting?.columns??headers.map((_,i)=>i);
    const sortKeys=sorting?.keys;
    const channelCols=headers.map(h=>["Channel","Peer channel","Top peer"].includes(h));
    columns.forEach((index,j)=>{
      const h=headers[index],th=make("th");
      const label=sorting?.labels[j]??h;
      if(label.startsWith("Prior "))th.className="period-prior";
      else if(label.startsWith("Current"))th.className="period-current";
      if(sortKeys){
        const button=action(sorting.labels[j],()=>{
          yearlySort.direction=nextYearDirection(index);
          yearlySort.column=index;
          sorting.sort();
        },"year-sort");
        const arrows=make("span","","year-arrows");
        arrows.setAttribute("aria-hidden","true");
        button.append(arrows);
        th.scope="col";
        if(sorting.dates[j])button.append(make("small",sorting.dates[j]));
        th.append(button);
      }else th.textContent=h;
      head.append(th);
    });
    let i=0;
    function more(){
      for(const r of rows.slice(i,i+100)){
        const tr=body.insertRow();
        for(const index of columns){
          const v=r[index];
          tr.append(make("td",typeof v==="number"?num(v):v??"—",channelCols[index]?"channel-name":""));
        }
        if(decorate)decorate(tr,r);
      }
      i+=100;
    }
    function sortRows(){
      const {column,direction}=yearlySort;
      Array.from(head.cells).forEach((th,j)=>{
        const index=columns[j];
        if(index===column)th.setAttribute("aria-sort",direction===1?"ascending":"descending");
        else th.removeAttribute("aria-sort");
        const next=nextYearDirection(index)===1?"ascending":"descending";
        const button=th.firstElementChild;
        button.title="Sort "+(index===1?"by current rank":headers[index])+" "+next;
        button.setAttribute("aria-label",headers[index]+", "+button.title);
      });
      body.replaceChildren();
      wrap.scrollTop=0;
      i=0;
      more();
    }
    if(sortKeys)sorting.renderers.push(sortRows);
    else more();
    wrap.onscroll=()=>{if(i<rows.length && wrap.scrollTop+wrap.clientHeight>=wrap.scrollHeight-120) more();};
    wrap.append(t);p.append(wrap);
    if(!rows.length)p.append(make("p","No matching records."));
  }
  function ring(p,value,label) {
    const box=make("div","","brief-ring"), svg=document.createElementNS("http://www.w3.org/2000/svg","svg");
    svg.setAttribute("viewBox","0 0 120 120");
    for(const fill of [false,true]){
      const c=document.createElementNS(svg.namespaceURI,"circle");
      for(const [k,v] of Object.entries({cx:60,cy:60,r:51,pathLength:100,fill:"none",stroke:fill?"#006953":"#dce5e9","stroke-width":8}))
        c.setAttribute(k,v);
      if(fill)c.setAttribute("stroke-dasharray",Math.min(100,Math.max(0,value*100))+" 100");
      svg.append(c);
    }
    box.append(svg,make("b",label));p.append(box);
  }
  function groupTotals(groups){
    return ["Lapsed","Retained","Added"].map(group=>{
      const buyers=groups[group];
      const sum=column=>buyers.reduce((s,r)=>s+Math.max(0,r[column]??0),0);
      const before=sum(2),after=sum(1);
      return [group,buyers.length,before,after,after-before];
    });
  }
  function advertiserFlow(card,groups,priorLabel,currentLabel,selectGroup){
    const lapsed=groups.Lapsed.length,added=groups.Added.length;
    const retained=groups.Retained.length;
    const previous=retained+lapsed,current=groups.Active.length;
    const totals=make("div","","buyer-totals");
    for(const [label,value,isCurrent] of [[priorLabel,previous,false],[currentLabel,current,true]]){
      const side=make("div");
      const total=isCurrent&&canView("activity")?action("",()=>selectGroup("Active")):make("div");
      total.append(make("b",label && value?num(value):"-")," active");
      side.append(make("small",label||"Prior unavailable"),total);
      totals.append(side);
    }
    card.append(totals);
    if(!priorLabel||!(previous||current)){
      card.append(make("p",priorLabel?"No active advertisers in either period.":"Prior-year movement unavailable for this selection."));
      return;
    }
    const plot=make("div","","buyer-flow");
    const svg=document.createElementNS("http://www.w3.org/2000/svg","svg");
    svg.setAttribute("viewBox","0 0 600 146");
    svg.setAttribute("preserveAspectRatio","none");
    svg.setAttribute("aria-hidden","true");
    plot.append(svg);
    const unit=94/Math.max(previous,current);
    if(Math.min(retained,lapsed,added)*unit<26)plot.classList.add("thin-bands");
    function shape(tag,attrs){
      const node=document.createElementNS(svg.namespaceURI,tag);
      for(const [key,value] of Object.entries(attrs))node.setAttribute(key,value);
      svg.append(node);
    }
    function cap(x,y,height,fill){
      if(height)shape("rect",{x,y,width:8,height,rx:2,fill});
    }
    // Keep the last 24% of each branch level so both label lines sit on the band.
    const split=retained*unit,loss=unit*lapsed,gain=unit*added;
    function branch(height,fill,mirror){
      if(!height)return;
      const bottom=146-height;
      shape("path",{fill,transform:mirror?"translate(600 0) scale(-1 1)":"translate(0 0)",
        d:`M8 ${split} C64 ${split} 64 ${bottom} 120 ${bottom} H264 V146 H120 C64 146 64 ${split+height} 8 ${split+height} Z`});
    }
    if(split)shape("rect",{x:8,y:0,width:584,height:split,fill:"#dce3e9"});
    branch(loss,"#ffe1b2",false);
    branch(gain,"#ccebbf",true);
    cap(0,0,previous*unit,"#153638");
    cap(592,0,current*unit,"#153638");
    cap(264,146-loss,loss,"#bc5905");
    cap(328,146-gain,gain,"#357a23");
    for(const group of ["Lapsed","Retained","Added"]){
      const n=groups[group].length;
      const button=action((n?num(n):"-")+" "+group.toLowerCase(),()=>selectGroup(group),group.toLowerCase());
      button.style.top=(group==="Retained"?split/2:146-n*unit/2)/146*100+"%";
      button.disabled=!n||!canView("activity");
      plot.append(button);
    }
    card.append(plot);
  }
  async function monthlyHeatmap(card,source,period,params){
    const status=make("p","Loading monthly FCT…");
    card.append(status);
    try{
      let points;
      if(source.monthly){
        points=new Map(Object.entries(source.monthly));
      }else{
        // Older running servers do not include monthly totals in the briefing.
        const query=new URLSearchParams(params);
        query.set("channel","India TV");
        query.set("from",String(Number(period.from.slice(0,4))-1)+period.from.slice(4));
        query.set("to",period.to);
        query.set("insights","1");
        if(!source.monthlyRequest)source.monthlyRequest=get("/api/report?"+query,reportRequest?.signal);
        const response=await source.monthlyRequest;
        if(!card.isConnected||source!==data)return;
        if(response.revision!==source.revision)throw new Error("Data refreshed. Reload to compare months.");
        const {chart_channels,trend}=response.insights;
        const index=chart_channels.indexOf("India TV");
        if(index<0)throw new Error("No India TV monthly data in this selection.");
        points=new Map(trend.map(point=>[point.month,point.seconds[index]]));
      }
      const months=Array.from({length:period.expected},(_,i)=>{
        const date=new Date(period.from+"-01T00:00:00Z");
        date.setUTCMonth(date.getUTCMonth()+i);
        const id=date.toISOString().slice(0,7);
        date.setUTCFullYear(date.getUTCFullYear()-1);
        const prior=points.get(date.toISOString().slice(0,7)),current=points.get(id);
        return {id,prior,current,change:current!=null&&prior>0?(current-prior)/prior:null};
      });
      const values=months.flatMap(m=>[m.prior,m.current]).filter(v=>v>0);
      const low=Math.min(...values),high=Math.max(...values);
      // One scale across both years keeps equal FCT values visually identical.
      const colors=["#e1f4e9","#b9e6d1","#80cfad","#4caf8e","#006953","#004535"];
      const highlights=["#f7e9da","#efd3b6","#deb58c","#ca9766","#905126","#603317"];
      const header=make("div","","heat-header"),detail=make("span","","heat-note");
      status.remove();
      header.append(card.firstElementChild,detail);
      card.append(header);
      const peak=months.reduce((best,m)=>m.current>(best?.current||0)?m:best,null);
      const peakLabel=peak?"Current peak · "+monthLabel(peak.id)+" · "+num(peak.current)+" sec":"";
      detail.textContent=peakLabel;
      if(high>low){
        const legend=make("div","","heat-key");
        legend.setAttribute("aria-label","FCT seconds from "+num(low)+" to "+num(high));
        legend.append(num(low));
        for(const color of colors){
          const chip=make("i");
          chip.style.background=color;
          legend.append(chip);
        }
        legend.append(num(high));
        header.append(legend);
      }
      const wrap=make("div","","heat-scroll"),t=make("table");
      t.setAttribute("aria-label","India TV monthly FCT in seconds and year-on-year change");
      const head=t.createTHead().insertRow(),body=t.createTBody();
      const firstYear=Number(period.from.slice(0,4)),lastYear=Number(period.to.slice(0,4));
      const singleYear=firstYear===lastYear;
      const yearLabel=offset=>singleYear?"Year "+(lastYear-offset):
        "Years "+(firstYear-offset)+"–"+(lastYear-offset);
      head.append(make("th","FCT sec"));
      for(const m of months){
        const date=new Date(m.id+"-01T00:00:00Z");
        const label=date.toLocaleDateString("en-GB",{month:"short",timeZone:"UTC"});
        const y=date.getUTCFullYear();
        const th=make("th",singleYear?label:label+" "+String(y-1).slice(-2)+" / "+String(y).slice(-2));
        th.scope="col";
        th.tabIndex=0;
        const difference=m.change==null?"No YoY comparison":wholeMetric(m.current-m.prior," sec",true)+" YoY";
        th.setAttribute("aria-label",monthLabel(m.id)+" · "+difference);
        head.append(th);
      }
      for(const [field,label] of [["prior",yearLabel(1)],["current",yearLabel(0)],["change","YoY"]]){
        const row=body.insertRow();
        const heading=make("th",label,field==="change"?"":"period-"+field);
        heading.scope="row";
        row.append(heading);
        for(const month of months){
          const v=month[field];
          const cell=make("td",v==null?"—":field==="change"?signedShare(v):displayMetric(v,number));
          if(v==null)cell.title=field==="change"?"No comparable prior value":"No monthly coverage";
          else if(field==="change")cell.className=v>0?"increase":v<0?"decline":"";
          else if(v>0){
            const level=high===low?0:Math.round((colors.length-1)*(v-low)/(high-low));
            cell.style.setProperty("--heat-fill",colors[level]);
            cell.style.setProperty("--heat-highlight",highlights[level]);
            if(level>=4)cell.style.color="white";
          }
          row.append(cell);
        }
      }
      let selected=0;
      function highlight(cell){
        const index=cell?.cellIndex||0;
        if(index===selected)return;
        for(const row of t.rows){
          if(selected)row.cells[selected].classList.remove("heat-active");
          if(index)row.cells[index].classList.add("heat-active");
        }
        selected=index;
        detail.textContent=index?head.cells[index].getAttribute("aria-label"):peakLabel;
      }
      t.onpointerover=event=>highlight(event.target.closest("th,td"));
      t.onpointerleave=()=>highlight(t.contains(document.activeElement)?document.activeElement:null);
      t.addEventListener("focusin",event=>highlight(event.target));
      t.addEventListener("focusout",()=>highlight(null));
      t.onclick=event=>{
        const index=event.target.closest("th,td")?.cellIndex;
        if(index)head.cells[index].focus({preventScroll:true});
      };
      wrap.append(t);
      card.append(wrap);
    }catch(error){
      delete source.monthlyRequest;
      if(card.isConnected)status.textContent=error.message;
    }
  }
  // Bound DOM size for broad selections without truncating the list or its CSV.
  function wideAdvertisers(wrap,grid,rows,count,render){
    const body=grid.tBodies[0],header=grid.tHead.rows[0];
    const rowHeight=58,channelWidth=148;
    grid.classList.add("wide-buyers");
    grid.style.setProperty("--buyer-height",rowHeight+"px");
    grid.style.setProperty("--buyer-width",channelWidth+"px");
    grid.style.width="calc(var(--buyer-name) + "+(header.cells.length-1)*channelWidth+"px)";
    grid.setAttribute("aria-rowcount",rows.length+1);
    for(const th of header.cells)th.title=th.textContent;
    function spacer(height){
      const tr=make("tr"),cell=make("td");
      tr.setAttribute("aria-hidden","true");
      cell.colSpan=header.cells.length;
      cell.style.height=height+"px";
      tr.append(cell);
      return tr;
    }
    let last="";
    function draw(){
      const first=Math.max(0,Math.floor(wrap.scrollTop/rowHeight)-6);
      const end=Math.min(rows.length,Math.ceil((wrap.scrollTop+wrap.clientHeight)/rowHeight)+6);
      const left=Math.max(0,Math.floor(wrap.scrollLeft/channelWidth)-3);
      const right=Math.min(count,Math.ceil((wrap.scrollLeft+wrap.clientWidth)/channelWidth)+3);
      const key=[first,end,left,right].join();
      if(key===last)return;
      last=key;
      const visible=document.createDocumentFragment();
      if(first)visible.append(spacer(first*rowHeight));
      for(let i=first;i<end;i++){
        const tr=render(rows[i],left,right);
        tr.setAttribute("aria-rowindex",i+2);
        visible.append(tr);
      }
      if(end<rows.length)visible.append(spacer((rows.length-end)*rowHeight));
      body.replaceChildren(visible);
    }
    wrap.onscroll=draw;
    new ResizeObserver(draw).observe(wrap);
    draw();
  }

  // Keep the list sparse even when the channel filter is unrestricted.
  function advertiserList({clients,focus,names,peers,covered,priorLabel,currentLabel,resetResults}){
    const card=panel("Advertisers by channel",12,"advertiser-list");
    const [current,prior]=peers;
    const rows=clients.map(([name])=>({name,id:name.trim().toLowerCase()}));
    const columns=names.map(name=>({
      name,now:current.byChannel.get(name)||new Map(),before:(priorLabel && prior?.byChannel.get(name))||new Map(),
      comparable:Boolean(priorLabel && covered.has(name))
    }));
    // Classify the union separately. A buyer switching channels is still retained across the selection.
    const combined={name:"All selected channels",now:new Map(),before:new Map(),
      comparable:columns.every(c=>c.comparable)};
    for(const channel of columns){
      for(const field of ["now","before"]){
        const totals=combined[field];
        for(const [id,seconds] of channel[field])totals.set(id,(totals.get(id)||0)+seconds);
      }
    }
    const groups=["All advertisers","Active","Retained","Lapsed","Added"];
    const scopes=columns.length>1?[combined,...columns]:columns;
    const selected=columns.find(c=>c.name===focus)||columns[0];
    const intro=make("p",priorLabel?"Select a count to see advertisers. All advertisers includes both periods.":"Select a count to see advertisers in the current period.");
    if(columns.length>1)intro.append(" The combined row counts each advertiser once.");
    if(!combined.comparable)intro.append(" Movement requires complete coverage in both periods.");
    card.append(intro);
    const summary=make("div","","advertiser-counts");
    const title=make("h3"),results=make("div","","advertiser-results");
    title.setAttribute("aria-live","polite");
    card.append(summary,title,results);
    const counts=scopes.map(c=>{
      let retained=0;
      for(const id of c.now.keys())if(c.before.has(id))retained++;
      return [c.name,c.now.size+c.before.size-retained,c.now.size,
        c.comparable?retained:null,c.comparable?c.before.size-retained:null,c.comparable?c.now.size-retained:null];
    });
    const buttons=new Map();
    let chosen;
    table(summary,["Channel",...groups],counts,false,(tr,r)=>{
      const channel=scopes[tr.sectionRowIndex];
      const actions=new Map();
      buttons.set(channel,actions);
      if(channel===selected)tr.classList.add("focus-channel");
      groups.forEach((group,i)=>{
        const cell=tr.cells[i+1],value=r[i+1];
        if(!value){
          cell.textContent="-";
          cell.title=value==null?"Incomplete coverage":"No advertisers";
          return;
        }
        const button=action(num(value),()=>show(channel,group));
        button.setAttribute("aria-label",channel.name+" · "+group+" · "+num(value));
        button.setAttribute("aria-pressed","false");
        actions.set(group,button);
        cell.replaceChildren(button);
      });
    });
    function show(channel,group){
      const next=buttons.get(channel)?.get(group);
      if(chosen && chosen===next)return;
      chosen?.setAttribute("aria-pressed","false");
      next?.setAttribute("aria-pressed","true");
      chosen=next;
      const filtered=rows.filter(({id})=>{
        const active=channel.now.has(id),previous=channel.before.has(id);
        if(group==="Active")return active;
        if(group==="Retained")return active && previous;
        if(group==="Lapsed")return previous && !active;
        if(group==="Added")return active && !previous;
        return active || previous;
      });
      const amount=id=>channel.now.get(id)||0;
      filtered.sort((a,b)=>amount(b.id)-amount(a.id) ||
        (channel.before.get(b.id)||0)-(channel.before.get(a.id)||0) || a.name.localeCompare(b.name));
      title.textContent=channel.name+" · "+group+" · "+(filtered.length?num(filtered.length):"-");
      resetResults(results);
      const reference=channel===combined?selected:channel;
      const ordered=channel===combined?columns:[channel,...columns.filter(c=>c!==channel)];
      const dates=make("div","","comparison-dates");
      dates.append("FCT seconds ",make("span","Current · "+currentLabel,"period-current"));
      if(priorLabel)dates.append(" ",make("span","Prior · "+priorLabel,"period-prior"));
      if(columns.length>1)dates.append(" · Current peers of ",make("b",reference.name,"channel-name"));
      results.append(dates);
      const wrap=make("div","","brief-table table-scroll"),grid=make("table");
      const header=grid.createTHead().insertRow(),body=grid.createTBody();
      header.append(make("th","Advertiser"));
      const headers=["Advertiser"];
      for(const c of ordered){
        const th=make("th",c.name,c===reference?"period-current":"");
        header.append(th);
        headers.push(c.name+" · "+currentLabel+" (sec)");
        if(priorLabel)headers.push(c.name+" · "+priorLabel+" (sec)");
      }
      const extra=["All peers (sec)","Top peer","Top peer (sec)"];
      if(columns.length>1){
        for(const label of extra)header.append(make("th",label));
        headers.push(...extra.map(label=>label+" · vs "+reference.name+" · "+currentLabel));
      }
      function peerValues(id){
        const [peer,peerSeconds]=current.buyers.get(id)?.find(([name])=>name!==reference.name)||[];
        const focusSeconds=reference===selected?0:selected.now.get(id)||0;
        const total=(combined.now.get(id)||0)-(reference.now.get(id)||0);
        return focusSeconds>(peerSeconds||0)?[total,focus,focusSeconds]:[total,peer,peerSeconds];
      }
      wrap.append(grid);
      results.append(wrap);
      const display=value=>value?num(value):"-";
      function renderBuyer({id,name},left=0,right=ordered.length){
        const tr=make("tr");
        const label=make("td",name);
        label.title=name;
        tr.append(label);
        if(left)tr.insertCell().colSpan=left;
        for(let i=left;i<right;i++){
          const c=ordered[i];
          const cell=make("td");
          cell.append(make("strong",display(c.now.get(id))));
          if(priorLabel)cell.append(make("small",display(c.before.get(id))));
          tr.append(cell);
        }
        if(right<ordered.length)tr.insertCell().colSpan=ordered.length-right;
        if(columns.length>1){
          const [total,leader,seconds]=peerValues(id);
          const top=make("td",leader||"-","channel-name");
          top.title=top.textContent;
          tr.append(make("td",display(total)),top,make("td",display(seconds)));
        }
        return tr;
      }
      if(ordered.length>30 && filtered.length){
        wideAdvertisers(wrap,grid,filtered,ordered.length,renderBuyer);
      }else{
        const status=make("span","","sr-only");
        results.append(status);
        progressiveRows(body,status)(filtered,buyer=>renderBuyer(buyer),header.cells.length,"No matching advertisers.");
      }
      // Expand the full numeric matrix only on confirmed CSV download.
      exportRows=[headers];
      exportAdvertisers=function*(){
        for(const {name,id} of filtered){
          const row=[name];
          for(const c of ordered){
            row.push(c.now.get(id)||0);
            if(priorLabel)row.push(c.before.get(id)||0);
          }
          if(columns.length>1)row.push(...peerValues(id));
          yield row;
        }
      };
      csv.disabled=!filtered.length;
    }
    const initial=groups.includes(list) && (list==="Active"||selected.comparable)?list:"All advertisers";
    show(initial==="All advertisers"?scopes[0]:selected,initial);
    list="All";
    return group=>show(selected,group);
  }
  function paint(previousTop=0){
    if(!data)return;
    const page=currentPage();
    exportAdvertisers=null;
    renderPage(page);
    scroller.scrollTop=previousTop;
  }
  function renderPage(page){
    heading.textContent=tableRoutes.get(tableKey)?.label||titles[page];
    for(const b of viewButtons)b.setAttribute("aria-pressed",String(b.dataset.view===page));
    cards.replaceChildren();scope.replaceChildren();other.replaceChildren();
    cards.dataset.page=page;
    csv.disabled=true;
    if(page==="v4"){
      renderV4(cards,data,v4Tab,tab=>{v4Tab=tab;window.adexBriefing()},(title,rows)=>{
        heading.textContent=title;
        exportRows=rows;
        csv.disabled=rows.length<2;
      });
      return;
    }
    const {periods,focus,channels,zones,clients}=data;
    const year=Math.max(...Object.keys(periods).map(Number));
    // Prior-only matches represent lapsed business when the current window is covered.
    if(!channels?.length){
      panel("No matching activity").append(make("p","Change the selected channels, dates or filters."));return;
    }
    const range=y=>dateLabel(periods[y].from,periods[y].to);
    const completePeriods=[year,year-1].every(y=>periods[y] && periods[y].expected===periods[y].covered);
    const ok=data.comparable && completePeriods;
    const now=channels.filter(r=>r[1]!=null), prior=channels.filter(r=>r[2]!=null).sort((a,b)=>b[2]-a[2]);
    const ranks=positions(now,1),oldRanks=positions(prior,2);
    const total=now.reduce((s,r)=>s+r[1],0), oldTotal=prior.reduce((s,r)=>s+r[2],0);
    const row=channels.find(r=>r[0]===focus), cur=row?.[1]??(data.currentCovered?0:null), old=ok?(row?.[2]??0):null;
    const delta=ok?cur-old:null, growth=ratio(delta,old), frac=ratio(cur,total), prev=ratio(old,oldTotal);
    const dates=make("b","","comparison-dates");
    if(ok)dates.append(make("span",range(year-1),"period-prior")," vs ");
    dates.append(make("span",range(year),"period-current"));
    if(!ok)dates.append(" · Incomplete coverage, comparison unavailable");
    const comparison=dates.textContent;
    scope.append(dates,make("span",now.length+" reporting channels"),make("span",active.getAll("inhouse").length?"Inhouse "+active.getAll("inhouse").join(", "):"All inhouse values"));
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
    const need=s=>Math.ceil(gap*target/100/s);
    const covered=new Set(data.coveredChannels??[focus]);
    function periodKey(){
      const key=make("section","","yr-periods");
      key.append(make("span",ok?"Prior · "+range(year-1):"Prior unavailable"),
        make("span","Current · "+range(year)));
      return key;
    }
    function yearlyChannels(){
      const selected=new Map(channels.map(row=>[row[0],row]));
      for(const name of active.getAll("channel")){
        if(!selected.has(name))selected.set(name,[name,null,null]);
      }
      const renderers=[];
      const sortKeys=new Map();
      const values=Array.from(selected.values(),([name,current,previous])=>{
        const comparable=completePeriods&&covered.has(name);
        const before=comparable?previous??0:null;
        const after=comparable?current??0:current;
        const diff=comparable?after-before:null;
        const priorShare=ratio(before,oldTotal),currentShare=ratio(after,total);
        const shift=priorShare==null||currentShare==null?null:(currentShare-priorShare)*100;
        const yoy=ratio(diff,before);
        const last=oldRanks.get(before)??null,currentRank=ranks.get(after)??null;
        const move=last&&currentRank?last-currentRank:null;
        const row=[name,(last??"—")+" → "+(currentRank??"—"),move,before,after,csvPct(yoy),diff,
          csvPct(priorShare),csvPct(currentShare),shift?.toFixed(2)??null];
        sortKeys.set(row,[name,currentRank,move,before,after,yoy,diff,priorShare,currentShare,shift,last]);
        return row;
      });
      const headers=["Channel","Rank","Δ Rank","Prior FCT","Current FCT","YoY","Δ Sec","Prior share","Current share","Δ Share (pp)"];
      const csvHeaders=[...headers];
      csvHeaders[1]="Rank: prior → current";
      csvHeaders[3]=periods[year-1]?range(year-1)+" FCT sec":"Prior unavailable";
      csvHeaders[4]=range(year)+" FCT sec";
      function sort(){
        const {column,direction}=yearlySort;
        values.sort((a,b)=>{
          const x=sortKeys.get(a)[column],y=sortKeys.get(b)[column];
          const byName=()=>a[0].localeCompare(b[0],"en",{numeric:true,sensitivity:"base"});
          if(column===0)return direction*byName();
          if(x==null||y==null)return x==null&&y==null?byName():x==null?1:-1;
          return direction*(x-y)||byName();
        });
        exportRows=[csvHeaders,...values];
        renderers.forEach(render=>render());
      }
      const dates=["",periods[year-1]?range(year-1):"Unavailable",range(year),""];
      if(!values.length||!completePeriods){
        const columns=[0,10,1,2];
        const report=panel("Channel ranking",12,"year-channels year-ranks");
        const labels=["Channel","Prior year","Current","Change"];
        const fields=[...headers,"Prior rank"];
        table(report,fields,values,false,(tr,r)=>{
          if(r[0]===focus)tr.classList.add("focus-channel");
          const keys=sortKeys.get(r);
          const cell=tr.cells[3];
          const diff=keys[columns[3]];
          tr.cells[1].textContent=num(keys[10]);
          tr.cells[2].textContent=num(keys[1]);
          cell.textContent=diff==null?"—":diff===0?"Same":(diff>0?"Up ":"Down ")+Math.abs(diff);
          markChange(cell,diff);
        },{keys:sortKeys,columns,sort,renderers,labels,dates});
        sort();
        return;
      }
      const ranked=index=>values.slice().sort((a,b)=>(sortKeys.get(b)[index]??-1)-(sortKeys.get(a)[index]??-1)||a[0].localeCompare(b[0]));
      const left=ranked(3),right=ranked(4);
      const chart=panel("Channel rank movement",12,"ym");
      exportRows=[csvHeaders,...right];
      const moves=right.filter(r=>sortKeys.get(r)[2]);
      const facts=[moves.find(r=>r[2]>0),moves.find(r=>r[2]<0)].filter(Boolean);
      const note=make("div","","ym-note");
      for(const r of facts){
        if(note.childNodes.length)note.append(" ");
        note.append(make("b",r[0],r[0]===focus?"focus-name":"channel-name")," moved from "+sortKeys.get(r)[10]+" to "+sortKeys.get(r)[1]+".");
      }
      chart.append(note);
      const legend=make("div","","ym-key");
      for(const [label,cls] of [["Gained","gain"],["Lost","loss"],["Unchanged","flat"]])legend.append(make("span",label,cls));
      chart.append(legend);
      const pane=make("div","","ym-scroll");
      chart.append(pane);
      function row(cls,items){
        const line=make("div","","ym-row "+cls);
        for(const v of items)line.append(typeof v==="string"?make("span",v):v);
        pane.append(line);
      }
      // Follow the same channel across both sorted lists, including crossing paths.
      const paths=new Map();
      const side=(r,prior)=>{
        const box=make("div","","ym-side"+(r[0]===focus?" selected":""));
        const name=make("span",r[0],"channel-name");name.title=r[0];
        const parts=paths.get(r);
        parts.push(box);
        for(const event of ["mouseenter","mouseleave"]){
          box.addEventListener(event,()=>parts.forEach(el=>el.classList.toggle("traced",event==="mouseenter")));
        }
        box.append(name,make("b",num(r[prior?3:4])),make("span",pct(sortKeys.get(r)[prior?7:8])));
        return box;
      };
      const period=(d,cls)=>{
        const h=make("div","","ym-side");
        h.append(make("span",d,cls),make("b","FCT seconds"),make("span","Share"));
        return h;
      };
      row("ym-rank ym-head",[period(dates[1],"period-prior"),"Rank",period(dates[2],"period-current"),"FCT change (sec)","Change (pp)"]);
      pane.querySelector(".ym-head").lastChild.title="Current FCT share minus prior FCT share in percentage points";
      const indices=new Map(right.map((r,i)=>[r,i]));
      const tone=n=>n>0?"gain":n<0?"loss":"flat";
      const changeCells=r=>{
        const k=sortKeys.get(r);
        return [make("b",wholeMetric(k[6],"",true),tone(k[6])),make("b",wholeMetric(k[9]," pp",true),tone(k[9]))];
      };
      for(const r of left)paths.set(r,[]);
      left.forEach((r,i)=>{
        const k=sortKeys.get(r),other=sortKeys.get(right[i]);
        const track=make("div","","ym-track "+tone(k[2]));
        if(k[10]!=null&&k[1]!=null){
          const svg=document.createElementNS("http://www.w3.org/2000/svg","svg");
          const path=document.createElementNS(svg.namespaceURI,"path");
          const dy=(indices.get(r)-i)*46;
          svg.setAttribute("viewBox","0 0 100 46");
          svg.setAttribute("preserveAspectRatio","none");
          path.setAttribute("d","M0 23 C40 23 60 "+(23+dy)+" 100 "+(23+dy));
          path.setAttribute("vector-effect","non-scaling-stroke");
          svg.append(path);track.append(svg);
        }
        track.append(make("b",num(k[10]),tone(k[2])),make("b",num(other[1]),tone(other[2])));
        track.title=r[0]+" · "+r[1];
        const changes=changeCells(right[i]);
        paths.get(r).push(track,track.querySelector("b"));
        paths.get(right[i]).push(track.lastElementChild,...changes);
        row("ym-rank",[side(r,true),track,side(right[i],false),...changes]);
      });
    }
    function markChange(cell,value){
      if(value>0||value<0)cell.classList.add(value>0?"increase":"decline");
    }
    exportRows=[];
    if(data.currentCovered===false && !["sales-growth","zones","activity"].includes(page)){
      panel("Incomplete coverage for "+focus).append(make("p","Some selected months have no channel records. Choose another period or open Sales Growth for recorded totals."));
      if(page==="overview"){yearlyChannels();csv.disabled=exportRows.length<2;}
      return;
    }
    if(!ok && ["opportunities","sales-analysis"].includes(page)){
      panel("Prior-year data unavailable").append(make("p","Select a period with matching months in both years."));
      return;
    }
    const clientHead=["Advertiser",focus+" FCT sec.","Prior FCT sec.","All peers (sec)","Top peer","Top peer (sec)"];
    const peersFor=name=>data.peers?.[0]?.buyers.get(name.trim().toLowerCase())||[];
    function clientRow([name,current,previous,peer]){
      const [leader,seconds]=peersFor(name)[0]||[];
      return [name,current,ok?previous:null,peer,leader,seconds];
    }
    function peerChart(title,headers,values,barIndex,description,box=panel(title,12,"peer-chart")){
      if(page==="sales-growth")box.classList.add("peer-growth");
      box.replaceChildren(box.firstElementChild);
      box.append(make("p",description));
      if(page==="sales-analysis"){
        box.classList.add("peer-movement");
        const legend=make("div","","peer-key");
        legend.append(make("span","Retained"),make("span","Added"),make("span","No comparison"));
        box.append(legend);
      }
      if(!values.length){
        box.append(make("p","Select another channel with matching data to compare."));
        return;
      }
      const peak=values.reduce((n,r)=>Math.max(n,r[barIndex]||0),1);
      table(box,headers,values,false,(tr,r)=>{
        if(r[0]===focus)tr.classList.add("peer-focus");
        const cell=tr.cells[barIndex],bar=make("i");
        cell.classList.add("peer-value");
        bar.style.width=100*(r[barIndex]||0)/peak+"%";
        cell.append(bar);
        if(page==="sales-analysis"&&r[2]>0&&r[3]!=null){
          const retained=make("i");
          retained.style.width=100*r[3]/r[2]+"%";
          bar.append(retained);
          bar.title=num(r[3])+" retained · "+num(r[4])+" added";
        }
        if(page==="sales-growth"){
          tr.cells[3].textContent=signedChange(r[3]);
          tr.cells[4].textContent=signedShare(r[4]);
          tr.cells[5].textContent=pct(r[5]);
          for(const index of [3,4])markChange(tr.cells[index],r[index]);
        }else if(page==="sales-analysis"||page==="activity"){
          tr.cells[6].textContent=pct(r[6]);
          if(page==="activity")r.forEach((v,i)=>{if(i && !v)tr.cells[i].textContent="-";});
        }
      });
    }
    const signedChange=n=>n==null?"—":(n>0?"+":"")+num(n);
    if(page==="activity"||page==="sales-analysis"){
      const base=data.peers[0].byChannel.get(focus)||new Map();
      const stats=channels.map(([name])=>{
        const buyers=data.peers[0].byChannel.get(name)||new Map();
        const previous=data.peers[1]?.byChannel.get(name)||new Map();
        let shared=0,retained=0,exclusive=0;
        for(const buyer of buyers.keys()){
          if(base.has(buyer))shared++;
          else if(page==="activity" && data.peers[0].buyers.get(buyer)?.length===1)exclusive++;
          if(previous.has(buyer))retained++;
        }
        if(page==="activity")return [name,buyers.size,shared,buyers.size-shared,base.size-shared,exclusive,ratio(shared,buyers.size)];
        if(!covered.has(name))return [name,null,buyers.size,null,null,null,null];
        return [name,previous.size,buyers.size,retained,buyers.size-retained,previous.size-retained,ratio(retained,previous.size)];
      });
      if(page==="activity"){
        const labels=overlapLabels(focus);
        const title="Which channels share advertisers with "+focus+"?";
        const box=panel(title,12,"peer-chart advertiser-comparison");
        const count=base.size?num(base.size)+(base.size===1?" advertiser":" advertisers"):"No advertisers";
        peerChart(title,["Channel",labels.total,labels.both,labels.peerOnly,labels.focusOnly,labels.exclusive,labels.percent],
          stats.filter(r=>r[0]!==focus).sort((a,b)=>b[2]-a[2]),2,
          range(year)+" · "+count+" ran ads on "+focus+". "+labels.note,box);
        const percentHeader=box.querySelector("thead th:last-child");
        if(percentHeader)percentHeader.title=labels.percentHint;
      }else{
        const headers=["Channel","Prior active","Current active","Retained","Added","Lapsed","Retention"];
        stats.sort((a,b)=>b[2]-a[2]);
        peerChart("Advertiser movement by channel",headers,stats,2,comparison+" · Active advertisers by channel");
        exportRows=[headers,...stats.map(r=>[...r.slice(0,6),csvPct(r[6])])];
      }
    }
    if(page==="sales-growth"){
      const stats=channels.map(([name,current,previous])=>{
        const comparable=completePeriods && covered.has(name);
        const priorValue=comparable?previous??0:null;
        const currentValue=comparable?current??0:current;
        const diff=comparable?currentValue-priorValue:null;
        const rate=ratio(diff,priorValue);
        return [name,priorValue,currentValue,diff,rate,ratio(currentValue,total)];
      });
      const headers=["Channel",range(year-1)+" (sec)",range(year)+" (sec)","Change (sec)","YoY","Current share"];
      peerChart("FCT growth by channel",headers,stats,2,ok?comparison:range(year)+" · Recorded FCT only where coverage is incomplete");
      exportRows=[headers,...stats.map(([name,before,after,diff,rate,mix])=>
        [name,before,after,diff,csvPct(rate),csvPct(mix)])];
      csv.disabled=!stats.length;
      if(!stats.length)return;
      const comparisonHeaders=["Channel",range(year)+" FCT sec.",range(year-1)+" FCT sec.","Share","YoY"];
      const comparisonRows=stats.map(([name,before,after,,rate,mix])=>[name,after,before,csvPct(mix),csvPct(rate)]);
      cards.lastElementChild.append(action("Export FCT comparison",()=>confirmCsvDownload("FCT comparison",
        ()=>downloadCsv("FCT comparison.csv",comparisonHeaders,comparisonRows)),"brief-link"));
      if(!ok)return;
    }
    if(page==="overview"){
      if(focus==="India TV")monthlyHeatmap(panel("India TV · Monthly FCT",12,"monthly-heat"),data,periods[year],active);
      yearlyChannels();
    }
    function advertiserGroupTable(movement,breakdown){
      table(movement,["Group","Advertisers",range(year-1)+" (sec)",range(year)+" (sec)","FCT change (sec)"],breakdown,false,
        (tr,r)=>{
          tr.cells[4].textContent=signedChange(r[4]);
          markChange(tr.cells[4],r[4]);
        });
      const rest=delta-breakdown.reduce((sum,r)=>sum+r[4],0);
      if(rest)movement.append(make("small","Other FCT outside these groups · "+signedChange(rest)+" sec"));
    }
    function fctWaterfall(){
      const card=panel(focus+" · FCT change by advertiser group (seconds)",page==="overview"?7:8,"fct-waterfall");
      if(!ok){
        card.append(make("p","Prior-year comparison unavailable for this period."));
        return;
      }
      const rows=groupTotals(groups);
      const {plot,summary}=waterfallChart(old,cur,rows);
      if(page==="overview"){
        card.append(plot,summary);
        return;
      }
      const data=make("div");
      data.hidden=true;
      const toggle=action("View data ›",()=>{
        if(!data.childElementCount)advertiserGroupTable(data,rows);
        data.hidden=!data.hidden;
        toggle.textContent=data.hidden?"View data ›":"Hide data";
        toggle.setAttribute("aria-expanded",String(!data.hidden));
      },"brief-link");
      toggle.setAttribute("aria-expanded","false");
      const head=make("div","","wf-head");
      head.append(card.firstElementChild,toggle);
      card.append(head,plot,summary,data);
    }
    function waterfallChart(old,cur,rows){
      const delta=cur-old,growth=ratio(delta,old);
      const [lapsed,retained,added]=rows;
      const bars=[[range(year-1),0,old,old,"prior"]];
      let running=old;
      function step(label,value){
        bars.push([label,running,running+value,value,value<0?"loss":"gain"]);
        running+=value;
      }
      for(const row of [retained,lapsed,added])step(row[0],row[4]);
      if(cur!==running)step("Other",cur-running);
      bars.push([range(year),0,cur,cur,"current"]);
      const levels=bars.flatMap(r=>[r[1],r[2]]);
      const low=Math.min(...levels),span=Math.max(...levels)-low||1;
      const position=n=>100*(n-low)/span+"%";
      const plot=make("div","","wf-plot");
      for(const [label,start,end,value,tone] of bars){
        const column=make("div","","wf-col "+tone);
        const bar=make("div","","wf-bar");
        bar.style.bottom=position(Math.min(start,end));
        bar.style.height=100*Math.abs(end-start)/span+"%";
        if(label==="Retained" && retained[2]>0){
          const [, ,before,after]=retained;
          const common=Math.min(before,after),peak=Math.max(before,after);
          // Retained starts above the lapsed FCT still in the running total.
          bar.style.bottom=position(start-before);
          bar.style.height=100*peak/span+"%";
          bar.classList.add("wf-retained");
          bar.style.setProperty("--common",100*common/peak+"%");
          const detail=make("small",num(before)+" \u2192 "+num(after),"wf-before-after");
          detail.title="Prior to current retained FCT (seconds)";
          bar.title=detail.title+": "+detail.textContent;
          column.append(detail);
        }
        bar.style.setProperty("--wf-start",bar.style.bottom);
        bar.style.setProperty("--wf-size",bar.style.height);
        const total=tone==="prior"||tone==="current";
        const amount=make("b",total?num(value):signedChange(value));
        if(label==="Retained" && retained[2]>0){
          amount.append(make("em",signedShare(value/retained[2])));
        }
        amount.style.bottom=position(Math.max(start,end));
        const caption=make("span",total?label.replace(/ (\d{4}) \u2013 (.+) \1$/, "\u2013$2 $1"):label);
        if(total)caption.title=label;
        column.append(bar,amount,caption);
        if(tone!=="current"){
          const connector=make("i");
          connector.style.bottom=position(end);
          column.append(connector);
        }
        plot.append(column);
      }
      const summary=make("div","","wf-summary");
      summary.append(make("span","Net change"),make("b",signedChange(delta)+" sec"));
      if(growth!=null){
        const yoy=make("b",signedShare(growth)+" YoY");
        markChange(yoy,growth);
        summary.append(yoy);
      }
      const lost=-Math.min(0,retained[4])-Math.min(0,lapsed[4]);
      if(lost && bars.length===5){
        const note=added[4]>lost
          ?"New advertiser FCT exceeded losses by "+num(added[4]-lost)+" sec."
          :"New advertisers offset "+pct(added[4]/lost)+" of the FCT lost.";
        summary.append(make("span",note,"wf-offset"));
      }
      return {plot,summary};
    }
    function competitorWaterfalls(){
      if(focus!=="India TV"||!data.impact?.peers)return;
      const peers=new Map(channels.filter(([name])=>name!==focus).map(([name,current,previous])=>
        [name,{current:current??0,previous:previous??0,groups:new Map()}]));
      for(const name of active.getAll("channel")){
        if(name!==focus&&!peers.has(name))peers.set(name,null);
      }
      if(!peers.size)return;
      for(const [name,...row] of data.impact.peers)peers.get(name)?.groups.set(row[0],row);
      const card=panel("India TV vs competitors",12,"wf-comparison");
      const header=make("div","","wf-head");
      header.append(card.firstElementChild,periodKey());
      const context=make("div","","wf-context");
      context.append(make("span","FCT change by advertiser group (seconds) · Each chart has its own scale"));
      const reference=make("div","","wf-reference");
      reference.append(make("b","India TV"),make("span",num(cur)+" sec"));
      if(growth!=null){
        const change=make("strong",signedShare(growth)+" YoY");
        markChange(change,growth);
        reference.append(change);
      }
      context.append(reference);
      const grid=make("div","","wf-peers");
      card.append(header,context,grid);
      if(peers.size>4){
        grid.classList.add("many");
        grid.tabIndex=0;
        grid.setAttribute("aria-label","Competitor FCT charts");
      }
      for(const [name,peer] of peers){
        const tile=make("section","","wf-peer");
        const title=make("div","","wf-peer-title");
        const heading=make("h3",name);
        const rank=ranks.get(peer?.current);
        if(rank){
          const badge=make("b","#"+rank,"wf-rank");
          badge.title="Current FCT rank among all reporting channels";
          heading.prepend(badge);
        }
        title.append(heading);
        tile.append(title);
        grid.append(tile);
        if(!covered.has(name)||!peer){
          tile.append(make("p",!covered.has(name)?"Incomplete channel coverage for these periods.":"No FCT in the selected filters."));
          continue;
        }
        const {current,previous}=peer;
        const rate=ratio(current-previous,previous);
        if(rate!=null&&growth!=null){
          const pp=(rate-growth)*100;
          const diff=make("span",pp===0?"Same YoY growth as India TV":
            "YoY growth "+wholeMetric(Math.abs(pp)," pp ")+(pp>0?"above":"below")+" India TV");
          diff.title="Channel YoY growth minus India TV YoY growth, in percentage points";
          markChange(diff,pp);
          title.append(diff);
        }else title.append(make("span","YoY comparison unavailable"));
        const rows=["Lapsed","Retained","Added"].map(k=>peer.groups.get(k)??[k,0,0,0,0]);
        const {plot,summary}=waterfallChart(previous,current,rows);
        tile.append(plot,summary);
      }
    }
    function overviewInsight(){
      const facts=new Map();
      const addFact=(id,text)=>facts.set(id,text);
      const top=items=>items.reduce((a,b)=>!a||b[1]>a[1]?b:a,null);
      const bestZone=top(zones);
      if(cur>0&&bestZone?.[1]>0&&zones.filter(r=>r[1]>0).length>1){
        addFact("zone",bestZone[0]+" accounted for "+pct(bestZone[1]/cur)+" of "+focus+" FCT ("+num(bestZone[1])+" seconds).");
      }
      const buyer=top(groups.Active);
      if(buyer&&cur>0)addFact("buyer",buyer[0]+" accounted for "+pct(buyer[1]/cur)+" of "+focus+" FCT, with "+num(buyer[1])+" seconds.");
      if(now.length>1&&cur!=null){
        const peer=top(now.filter(r=>r[0]!==focus));
        if(peer&&peer[1]!==cur)addFact("gap",focus+(cur>peer[1]?" led ":" trailed ")+peer[0]+" by "+num(Math.abs(cur-peer[1]))+" FCT seconds.");
      }
      if(ok){
        if(groups.Retained.length&&cur>0){
          const kept=groups.Retained.reduce((sum,r)=>sum+r[1],0);
          addFact("returning",num(groups.Retained.length)+" returning advertisers contributed "+pct(kept/cur)+" of "+focus+" FCT ("+num(kept)+" seconds).");
        }
        if(groups.Lapsed.length){
          const lost=groups.Lapsed.reduce((sum,r)=>sum+r[2],0);
          addFact("lapsed",num(groups.Lapsed.length)+" advertisers who bought "+num(lost)+" FCT seconds on "+focus+" last year did not return this period.");
        }
        const losses=zones.map(([name,c,p])=>[name,(p??0)-(c??0)]).filter(r=>r[1]>0).sort((a,b)=>b[1]-a[1]);
        if(losses.length){
          const affected=losses.slice(0,2);
          const lost=affected.reduce((sum,r)=>sum+r[1],0);
          addFact("loss",focus+" lost "+num(lost)+" FCT seconds in "+affected.map(r=>r[0]).join(" and ")+" compared with the same period last year.");
        }
        if(priorN)addFact("retention",focus+" retained "+num(groups.Retained.length)+" of "+num(priorN)+" prior advertisers ("+pct(groups.Retained.length/priorN)+").");
        if(groups.Added.length){
          const added=groups.Added.reduce((sum,r)=>sum+r[1],0);
          addFact("added",num(groups.Added.length)+" advertisers new to "+focus+" versus the prior period contributed "+num(added)+" FCT seconds.");
        }
        if(wins)addFact("wins",num(wins)+" former "+focus+" advertisers still bought FCT on other selected channels.");
      }
      if(!facts.size)addFact("scope",focus+" recorded "+num(cur)+" FCT seconds in "+range(year)+".");
      const storageKey="adex-overview-finding";
      if(!facts.has(overviewFinding)){
        const last=preference(storageKey);
        const choices=[...facts.keys()].filter(id=>facts.size===1||id!==last);
        overviewFinding=choices[Math.floor(Math.random()*choices.length)];
        savePreference(storageKey,overviewFinding);
      }
      const bar=make("div","","overview-insight");
      const copy=make("div","","insight-copy");
      copy.setAttribute("aria-live","polite");
      copy.setAttribute("aria-atomic","true");
      const ids=[...facts.keys()];
      let index=ids.indexOf(overviewFinding);
      for(const [id,text] of facts){
        const line=make("span",text);
        line.setAttribute("aria-hidden",String(id!==overviewFinding));
        copy.append(line);
      }
      bar.append(make("b","AI Insights"),copy);
      bar.title="Calculated from filtered dashboard data using preset rules.";
      if(ids.length===1){
        bar.append(make("div","","insight-growth"));
        return bar;
      }
      const growth=action("",()=>{
        copy.children[index].setAttribute("aria-hidden","true");
        index=(index+1)%ids.length;
        copy.children[index].setAttribute("aria-hidden","false");
        overviewFinding=ids[index];
        savePreference(storageKey,overviewFinding);
        for(const effect of growth.getAnimations({subtree:true})){
          if(effect.animationName==="insight-rise")effect.currentTime=0;
        }
      },"insight-growth");
      growth.title="Next insight";
      growth.setAttribute("aria-label",growth.title);
      bar.append(growth);
      return bar;
    }
    function yearlyDetails(){
      const summary=panel(focus+" \u00b7 Gap to leader",6,"yr-chart yr-gap");
      const gapHeader=make("div","","fct-title");
      gapHeader.append(summary.firstElementChild);
      link(gapHeader,"Explore zones","zones");
      summary.append(gapHeader);
      const signedSec=n=>(n>0?"+":"")+num(n);
      function benchmark(rows,column,value,y){
        if(value==null)return null;
        const peers=rows.filter(r=>r[0]!==focus && r[column]>0);
        if(!peers.length)return null;
        const best=peers.reduce((max,r)=>Math.max(max,r[column]),0);
        const names=peers.filter(r=>r[column]===best).map(r=>r[0]).join(", ");
        return {names,best,value,margin:value-best,date:range(y)};
      }
      const latest=benchmark(now,1,cur,year);
      const earlier=ok?benchmark(prior,2,old,year-1):null;
      if(!latest){
        summary.append(make("p","No other channel reported positive FCT in "+range(year)+"."));
      }else{
        const {names,best,margin}=latest;
        const status=margin<0?"behind":margin>0?"ahead of":"with";
        if(margin>=0)gapHeader.firstElementChild.textContent=focus+" \u00b7 "+(margin?"Lead over runner-up":"Joint leader");
        const hero=make("div","","gap-hero");
        const amount=make("strong",margin?num(Math.abs(margin))+" sec":"Tied");
        markChange(amount,margin);
        hero.append(amount,make("b",status+" "+names));
        if(margin<0&&cur>0)hero.append(make("span",signedShare(-margin/cur)+" FCT to tie"));
        summary.append(hero);
        const grid=make("div","","gap-grid");
        grid.append(...["FCT (sec)","Top peer",focus,"Margin"].map(t=>make("small",t)));
        for(const r of [earlier,latest]){
          if(!r)continue;
          const peer=make("div");
          peer.append(make("b",num(r.best)),make("small",r.names,"channel-name"));
          const diff=make("b",signedSec(r.margin));
          markChange(diff,r.margin);
          grid.append(make("span",r.date,r===latest?"period-current":"period-prior"),peer,make("b",num(r.value)),diff);
        }
        summary.append(grid);
        const note=make("div","","gap-note");
        if(earlier){
          const swing=margin-earlier.margin;
          const change=margin<0&&earlier.margin<0?(swing>0?"Gap narrowed":"Gap widened"):
            margin>0&&earlier.margin>0?(swing>0?"Lead widened":"Lead narrowed"):
            swing>0?"Margin improved":"Margin fell";
          const label=make("b",swing?change+" by "+num(Math.abs(swing))+" sec":"Margin unchanged");
          markChange(label,swing);
          note.append(label,make("span",focus+" "+signedSec(cur-old)+" sec \u00b7 "+
            (names===earlier.names?names:"Top peer FCT")+" "+signedSec(best-earlier.best)+" sec"));
        }else note.append(make("span","Prior comparison unavailable"));
        summary.append(note);
      }
      const strip=make("div","","yr-strip");
      strip.append(periodKey());
      function kpi(title,value,before,difference,format=signedChange){
        const item=make("div");
        item.append(make("b",title),make("strong",value));
        const note=make("div",ok?before+" prior":"Prior unavailable");
        if(difference!=null){
          const change=make("b",format(difference));
          markChange(change,difference);
          note.append(" · ",change);
        }
        item.append(note);
        strip.append(item);
      }
      const rankNow=ranks.get(cur),rankBefore=oldRanks.get(old);
      kpi(focus+" FCT",num(cur)+" sec",num(old),growth,signedShare);
      kpi("FCT share",pct(frac),pct(prev),prev!=null&&frac!=null?(frac-prev)*100:null,x=>wholeMetric(x," pp",true));
      const perHour=share=>share==null?null:Math.round(3600*share);
      const duration=seconds=>seconds==null?"\u2014":Math.floor(seconds/60)+" min "+String(seconds%60).padStart(2,"0")+" sec";
      const currentTime=perHour(frac),priorTime=perHour(prev);
      kpi("FCT per hour",duration(currentTime),duration(priorTime),
        currentTime==null||priorTime==null?null:currentTime-priorTime,
        seconds=>(seconds<0?"\u2212":seconds>0?"+":"")+duration(Math.abs(seconds)));
      strip.lastElementChild.title=focus+" FCT per 60 minutes of selected channels\u2019 combined FCT";
      kpi("Active advertisers",num(groups.Active.length),num(priorN),ok?groups.Active.length-priorN:null);
      kpi("Channel rank",rankNow?rankNow+" of "+now.length:"—",rankBefore?"#"+rankBefore:"—",
        rankBefore&&rankNow?rankBefore-rankNow:null,x=>signedChange(x)+(Math.abs(x)===1?" place":" places"));
      cards.prepend(strip,overviewInsight());
      zoneSummary();
      cards.append(summary);
    }
    function zoneSummary(){
      const z=panel(focus+" · Zone FCT (sec)",6,"zone-summary");
      const zoneTitle=make("div","","fct-title");
      zoneTitle.append(z.firstElementChild);
      link(zoneTitle,"Compare zones","zones");
      z.append(zoneTitle);
      if(selectedZones.length){
        const reset=action("↻",()=>{
          active.delete("zone");
          draft.delete("zone");
          updateDraft();
          refreshView();
        },"zone-reset");
        reset.title="Show all zones";
        reset.setAttribute("aria-label",reset.title);
        zoneTitle.querySelector("h2").append(reset);
      }
      const grid=make("div","","zone-tiles");
      const totals=new Map(["North","East","West","South","GOVT","Other"].map(name=>[name,[0,0]]));
      const bucket=name=>totals.has(name)?name:"Other";
      for(const [name,current,previous] of zones){
        const pair=totals.get(bucket(name));
        pair[0]+=current??0;
        pair[1]+=previous??0;
      }
      const selected=new Set(selectedZones.map(bucket));
      const sorted=[...totals].filter(([name])=>!selected.size||selected.has(name))
        .sort(([a,[x]],[b,[y]])=>y-x||a.localeCompare(b));
      const head=make("div","","zone-line zone-head");
      let descending=true;
      const order=action("Current ↓",()=>{
        descending=!descending;
        order.textContent=descending?"Current ↓":"Current ↑";
        order.title=descending?"Sort current FCT lowest first":"Sort current FCT highest first";
        const rows=[...grid.querySelectorAll(":scope > button")];
        rows.sort((a,b)=>(descending?-1:1)*(Number(a.dataset.seconds)-Number(b.dataset.seconds))||
          a.firstElementChild.textContent.localeCompare(b.firstElementChild.textContent));
        footer.before(...rows);
      },"zone-order");
      order.title="Sort current FCT lowest first";
      head.append(make("span","Zone"),make("span","Prior year"),order,make("span","Change (sec)"));
      const dates=make("div","","zone-line zone-dates");
      dates.append(make("span"),make("span",ok?range(year-1):"Unavailable"),make("span",range(year)),make("span"));
      grid.append(head,dates);
      function zoneChange(rate,difference){
        const cell=make("b",difference?signedChange(difference):displayMetric(difference),difference>0?"up":difference<0?"down":"");
        if(difference)cell.append(make("small",rate==null?"New":signedShare(rate)));
        return cell;
      }
      for(const [name,[current,previous]] of sorted){
        const change=ok&&previous>0?(current-previous)/previous:null;
        const tile=action("",()=>{
          const values=name==="Other"?zones.map(([zone])=>zone).filter(zone=>bucket(zone)==="Other"):[name];
          // Keep unapplied edits separate from the filters behind the displayed numbers.
          for(const params of [active,draft]){
            params.delete("zone");
            for(const value of values.length?values:["Unassigned"])params.append("zone",value);
          }
          updateDraft();
          go("zones");
        },"zone-line");
        tile.disabled=!canView("zones");
        tile.dataset.seconds=String(current);
        tile.append(make("b",name),make("span",ok?displayMetric(previous):"—"),make("b",displayMetric(current)),
          zoneChange(change,ok?current-previous:null));
        tile.title=(tile.disabled?"":"Compare ")+name+" · "+(ok?"Change: "+(current>previous?"+":"")+num(current-previous)+" sec":"Prior period unavailable");
        tile.setAttribute("aria-label",(tile.disabled?"":"Compare ")+name+" · Prior "+num(ok?previous:null)+" · Current "+num(current)+" FCT seconds · YoY "+pct(change));
        grid.append(tile);
      }
      const footer=make("div","","zone-line zone-total");
      footer.append(make("b","Total"),make("span",displayMetric(old)),make("b",displayMetric(cur)),zoneChange(growth,delta));
      grid.append(footer);
      z.append(grid);
    }
    if(page==="zones"){
      const [current,previous]=data.zoneReports??[];
      if(!current){
        panel("Zone comparison unavailable").append(make("p","Choose a period with complete monthly data."));
        return;
      }
      const names=[...new Set([focus,...current.channels,...(previous?.channels??[])])];
      const areas=new Map();
      const totals=names.map(()=>[0,0]);
      for(const [period,report] of [current,previous].entries()){
        if(!report)continue;
        const indexes=report.channels.map(name=>names.indexOf(name));
        for(const zone of report.zones){
          if(!areas.has(zone.name))areas.set(zone.name,names.map(()=>[0,0]));
          const cells=areas.get(zone.name);
          zone.cells.forEach(({seconds},i)=>{
            cells[indexes[i]][period]+=seconds;
            totals[indexes[i]][period]+=seconds;
          });
        }
      }
      const z=panel("FCT seconds by zone and channel",12,"brief-zone-matrix");
      zoneToolbar(z);
      const key=make("div","","zone-key");
      key.append(make("b","Current · "+range(year)),make("b",previous?"Prior · "+range(year-1):"Prior unavailable"),
        make("span","Zone leader"));
      z.append(key);
      const wrap=make("div","","brief-table"), matrix=make("table");
      const headers=["Zone",...names,"Total"];
      const totalComparable=previous && names.every(name=>covered.has(name));
      const head=matrix.createTHead().insertRow();
      headers.forEach(label=>head.append(make("th",label)));
      const body=matrix.createTBody();
      exportRows=[["Zone","Channel",range(year)+" FCT sec.",previous?range(year-1)+" FCT sec.":"Prior unavailable","YoY","Leader"]];
      const sorted=[...areas].sort((a,b)=>b[1][0][0]-a[1][0][0]||a[0].localeCompare(b[0]));
      for(const [area,cells] of [...sorted,["Total",totals]]){
        const tr=body.insertRow();
        tr.append(make("th",area));
        const max=Math.max(...cells.map(c=>c[0]));
        // Compute YoY from the combined seconds. Only channels compete for the lead.
        const sum=cells.reduce(([cur,prev],[v,b])=>[cur+v,prev+b],[0,0]);
        [...cells,sum].forEach(([value,base],i)=>{
          const isTotal=i===names.length;
          const comparable=isTotal?totalComparable:previous&&covered.has(names[i]);
          const priorValue=comparable?base:null;
          const yoy=ratio(value-priorValue,priorValue);
          const leader=!isTotal&&value>0&&value===max;
          const cell=make("td","",leader?"zone-leader":"");
          const currentFct=zoneValue("Current",value);
          if(previous){
            const pair=make("div","","zone-comparison");
            const priorFct=zoneValue("Prior",priorValue);
            const change=make("span",signedShare(yoy),"zone-yoy");
            markChange(change,yoy);
            change.title=!comparable?"Incomplete channel coverage for these periods":
              yoy==null?"YoY requires positive prior FCT":"Year-on-year change in FCT";
            pair.append(currentFct,priorFct,change);
            cell.append(pair);
          }else cell.append(currentFct);
          tr.append(cell);
          exportRows.push([area,headers[i+1],value,priorValue,csvPct(yoy),leader?"Yes":""]);
        });
      }
      wrap.append(matrix);
      z.append(wrap);
    }
    let selectAdvertisers=group=>go("activity",group);
    if(page==="overview" || (page==="activity" && data.currentCovered!==false)){
      if(page==="overview")fctWaterfall();
      const buyers=panel("Advertisers on "+focus,page==="overview"?5:12,"buyer-card");
      const header=make("div","","fct-title");
      header.append(buyers.firstElementChild);
      link(header,"View movement","sales-analysis");
      buyers.append(header);
      advertiserFlow(buyers,groups,ok?range(year-1):null,range(year),group=>selectAdvertisers(group));
      if(page==="overview"){
        if(ok)competitorWaterfalls();
        yearlyDetails();
      }
      if(page==="overview"&&focus==="India TV"){
        function impactSection(title,plural,rows){
          const kind=title.toLowerCase();
          const insights=panel("India TV · "+title+" impact",12,"buyer-impact "+kind+"-impact");
          const header=make("div","","fct-title");
          header.append(insights.firstElementChild);
          if(kind==="advertiser")link(header,"Active advertisers","activity","Active");
          const grid=make("div","","impact-grid");
          insights.append(header,periodKey(),grid);
          const leaders=[],gains=[],addedGains=[],losses=[],batches=[5,15,25,50,100];
          for(const [name,current,prior] of rows){
            if(!current&&!prior)continue;
            const item={name,current:current??0,prior:ok?(prior??0):null};
            if(current>0)leaders.push(item);
            if(!ok)continue;
            if(current>0 && !(prior>0))addedGains.push(item);
            if(item.current>item.prior)gains.push(item);
            if(item.current<item.prior)losses.push(item);
          }
          function impact(group,items,tone){
            const box=make("div","",items===addedGains?"new-entry":tone);
            const heading=make("b",group);
            box.append(heading);
            grid.append(box);
            if(!items.length){
              box.append(make("small","No matching "+plural));
              return;
            }
            const seconds=tone==="top"?r=>r.current:r=>r.current-r.prior;
            items.sort((a,b)=>Math.abs(seconds(b))-Math.abs(seconds(a))||a.name.localeCompare(b.name,"en"));
            const limit=Math.min(items.length,batches.at(-1));
            items.length=limit;
            const total=make("strong"),note=make("small");
            const viewport=make("div","","impact-scroll");
            box.append(total,note,viewport);
            const table=make("table");
            viewport.append(table);
            table.setAttribute("aria-label",title+" impact: "+group+" in FCT seconds");
            const head=table.createTHead().insertRow();
            for(const label of [title,"Prior year","Current","Change"]){
              const th=make("th",label);
              th.scope="col";
              head.append(th);
            }
            const body=table.createTBody();
            function impactRow({name,prior,current}){
              const row=make("tr");
              const label=make("th",name);
              label.scope="row";
              const diff=ok?current-prior:null;
              const isNew=prior===0&&current>0;
              const seconds=diff==null?"—":diff===0?"-":signedChange(diff)+" sec";
              const cell=make("td",seconds,isNew?"new-entry":diff>0?"gain":diff<0?"loss":"");
              if(diff)cell.append(make("small",isNew?"New":signedShare(ratio(diff,prior))));
              row.append(label,make("td",displayMetric(prior)),make("td",displayMetric(current)),cell);
              return row;
            }
            let shown=0,sum=0;
            function appendBatch(){
              const end=Math.min(limit,batches.find(n=>n>shown));
              const batch=items.slice(shown,end);
              body.append(...batch.map(impactRow));
              sum=batch.reduce((s,r)=>s+seconds(r),sum);
              shown=end;
              heading.textContent="Top "+shown+" · "+group;
              total.textContent=(tone==="up"?"+":"")+num(sum)+" sec";
              note.textContent=tone==="top"&&cur>0?pct(sum/cur)+" of India TV FCT":tone==="top"?"Current FCT":
                items===addedGains?"No FCT on India TV in the prior period":"YoY change for listed "+plural;
              viewport.classList.toggle("impact-start",shown===batches[0]&&shown<limit);
              if(shown===limit)viewport.removeEventListener("scroll",loadMore);
            }
            function loadMore(){
              if(viewport.scrollTop>0&&viewport.scrollHeight-viewport.scrollTop<=viewport.clientHeight*1.35)appendBatch();
            }
            appendBatch();
            if(shown===limit)return;
            viewport.tabIndex=0;
            viewport.setAttribute("role","region");
            viewport.setAttribute("aria-label",title+" · "+group+" · Scroll for up to "+limit+" rows");
            viewport.addEventListener("scroll",loadMore,{passive:true});
            // Measure the original five rows so wrapping and zoom never clip the last one.
            const fifth=body.rows[shown-1];
            new ResizeObserver(()=>{
              const height=fifth.getBoundingClientRect().bottom-table.getBoundingClientRect().top;
              if(height>0)viewport.style.maxHeight=Math.ceil(height)+"px";
            }).observe(table);
          }
          impact("Current FCT",leaders,"top");
          if(ok){
            impact("FCT gains",gains,"up");
            impact("New "+kind+" gains",addedGains,"up");
            impact("FCT declines",losses,"down");
          }
        }
        if(data.impact?.category)impactSection("Category","categories",data.impact.category);
        impactSection("Advertiser","advertisers",clients);
        if(data.impact?.brand)impactSection("Brand","brands",data.impact.brand);
      }
    }
    if(page==="sales-analysis"){
        fctWaterfall();
        const flow=panel("Client retention",4,"mint");
        if(ok&&priorN)ring(flow,groups.Retained.length/priorN,pct(groups.Retained.length/priorN));
        else flow.append(make("p","No comparable base"));
        link(flow,"See lapsed clients","activity","Lapsed");
        const follow=panel("Next steps for "+num(groups.Lapsed.length)+" lapsed advertisers");
        line(follow,"Still active on peers",num(wins));
        line(follow,"No current FCT on selected channels",num(groups.Lapsed.length-wins));
        link(follow,"Win back list","opportunities","Win back");
    }
    function recoveryScenario(){
      const plan=panel("What-if scenario",4,"blue");
      if(!gap)plan.append(make("p",ok?"No net FCT decline to recover.":"A prior period is required."));
      return plan;
    }
    function selectButton(button,selected){
      button.classList.toggle("chosen",selected);
      button.setAttribute("aria-pressed",String(selected));
    }
    function resetResults(results){
      // Preserve enough space for the current viewport when a list shrinks.
      if(results.childElementCount)results.style.minHeight="min(60vh, "+results.offsetHeight+"px)";
      results.replaceChildren();
    }
    if(page==="opportunities"){
      const choices=["All","Win back","Prospect"];
      if(!choices.includes(list))list="All";
      const sales=panel("Who should we approach?",8,"approach-card");
      for(const k of choices.slice(1)){
        const r=make("div","","brief-line");
        const open=action("View list  ↓",()=>{
          showShortlist(k);
          buttons.get(k).focus({preventScroll:true});
          p.scrollIntoView({block:"start"});
        },"brief-link");
        open.setAttribute("aria-label","View list · "+k);
        r.append(make("strong",num(groups[k].length)),make("b",k),
          make("span",k==="Win back"?"Lapsed clients still on peers":"Peer clients absent in both periods"),open);
        sales.append(r);
      }
      const plan=recoveryScenario();
      if(gap)metric(plan,"Recover "+target+"% of lost FCT",num(need(seconds))+" advertisers at "+num(seconds)+" seconds each");
      link(plan,"Open planner","sales-growth");
      const chartTitle="Where shortlisted advertisers are buying";
      const chart=panel(chartTitle,12,"peer-chart");
      const p=panel(focus+" · Sales shortlist",12,"sales-shortlist");
      const buttons=new Map(), results=make("div");
      for(const k of choices){
        const button=action(k+"  "+num(k==="All"?leads:groups[k].length),()=>showShortlist(k));
        buttons.set(k,button);
        p.append(button);
      }
      p.append(make("p","Win back includes former clients still active on peers. Prospects ran on peers but had no FCT on "+focus+" in either period."));
      p.append(results);
      function showShortlist(group){
        if(group===list && results.childElementCount)return;
        list=group;
        for(const [name,button] of buttons)selectButton(button,name===group);
        const shortlist=group==="All"?choices.slice(1):[group];
        const byPeer=new Map(now.filter(r=>r[0]!==focus).map(([name])=>[name,[name,0,0,0]]));
        for(const k of shortlist)for(const [buyer] of groups[k]){
          for(const [peer,sec] of peersFor(buyer)){
            const entry=byPeer.get(peer);
            if(entry){entry[1]+=sec;entry[k==="Win back"?2:3]++;}
          }
        }
        peerChart(chartTitle,["Peer channel","FCT seconds","Win back","Prospects"],
          [...byPeer.values()].sort((a,b)=>b[1]-a[1]),1,range(year)+" · "+group+" · Advertisers can appear on multiple channels.",chart);
        const rows=shortlist.flatMap(k=>groups[k].map(r=>[k,...clientRow(r)])).sort((a,b)=>b[4]-a[4]);
        resetResults(results);
        table(results,["Group",...clientHead],rows);
        csv.disabled=!rows.length;
      }
      showShortlist(list);
      line(p,"Lapsed clients without current peer FCT · excluded",num(groups.Lapsed.length-wins));
    }
    if(page==="activity"){
      const names=[...new Set([focus,...active.getAll("channel"),...channels.map(r=>r[0])])];
      selectAdvertisers=advertiserList({clients,focus,names,peers:data.peers,covered,resetResults,
        currentLabel:range(year),priorLabel:completePeriods?range(year-1):null});
      return;
    }
    if(page==="sales-growth"){
      const plan=recoveryScenario();
      if(gap){
        line(plan,"FCT gap",num(gap)+" sec");
        plan.append(make("p","Target share of the gap"));
        plan.classList.add("brief-assumptions");
        const output=panel("Minimum advertisers needed",8,"mint");
        const comparisonTable=panel("How the target changes",8);
        const planHeaders=["Seconds per advertiser","Advertisers","Share of shortlist"];
        let planRows=[];
        const exportPlan=action("Export scenario",()=>confirmCsvDownload("Recovery scenario",
          ()=>downloadCsv("Recovery scenario.csv",planHeaders,planRows)),"brief-link");
        const input=make("input");input.type="number";input.min=1;input.max=100000000;input.value=seconds;
        const label=make("label","Additional seconds per advertiser");
        label.append(input);
        const targets=new Map();
        for(const v of [25,50,75,100]){
          const button=action(v+"%",()=>{
            if(v===target)return;
            target=v;
            for(const [value,control] of targets)selectButton(control,value===target);
            updatePlan();
          });
          targets.set(v,button);
          selectButton(button,v===target);
          plan.append(button);
        }
        plan.append(label,make("p","Assumes equal additions and unchanged existing bookings."));
        function updatePlan(){
          comparisonTable.replaceChildren(make("h2","How the target changes"));
          if(!input.value||!input.validity.valid){output.replaceChildren(make("p","Enter a positive whole number up to 100,000,000."));return;}
          seconds=Number(input.value);
          const gain=need(seconds)*seconds;
          output.replaceChildren(make("h2","Minimum advertisers needed"));
          metric(output,num(need(seconds)),num(gain)+" additional FCT seconds");
          const bar=make("progress");bar.max=gap;bar.value=gain;output.append(bar);
          line(output,pct(gain/gap)+" of gap",num(Math.max(0,gap-gain))+" seconds remain");
          planRows=[...new Set([Math.max(1,Math.round(seconds/2)),seconds,seconds*2])].map(s=>[s,need(s),csvPct(ratio(need(s),leads))]);
          table(comparisonTable,planHeaders,planRows,false,
            (tr,r)=>{tr.cells[2].textContent=pct(ratio(r[1],leads));});
          comparisonTable.append(exportPlan);
        }
        input.oninput=updatePlan;
        updatePlan();
      }
      link(plan,"Sales opportunities","opportunities");
    }
    csv.disabled=exportRows.length<2;
  }
})();
