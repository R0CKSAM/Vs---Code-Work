// Briefing and original reports share filters, confirmation dialogs and CSV export.
(() => {
  const cards = el("briefCards"), scope = el("briefScope");
  const nav = document.querySelector(".workspace-nav");
  const insightSelections=new WeakMap();
  let v4Tab="zones";
  const titles = {v4:"Data tables V4",
    overview:"Performance overview", "overview/extra":"Extra", zones:"Zone performance",
    activity:"Advertisers", opportunities:"Sales opportunities",
    "sales-analysis":"Advertiser movement", "sales-growth":"Sales growth"
  };
  const make = (tag, text="", cls="") => node(tag,text,cls);
  const outlinePaths={
    layers:"M12 3 2 8l10 5 10-5ZM2 12l10 5 10-5M2 16l10 5 10-5",
    search:"M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0Zm-2 5 6 6",
    close:"M6 6l12 12M18 6 6 18",
    master:"M3 9h18L12 3ZM6 12v6m6-6v6m6-6v6M3 21h18",
    sister:"M9 3h6v6H9zM3 15h6v6H3zM15 15h6v6h-6zM12 9v3M6 15v-3h12v3",
    agency:"M3 21h18M5 21V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v16M9 7h.5m3 0h.5M9 11h.5m3 0h.5M9 21v-6h4v6M17 10h3v11",
    tag:"M3 4a1 1 0 0 1 1-1h8l9 9a1.5 1.5 0 0 1 0 2l-7 7a1.5 1.5 0 0 1-2 0l-9-9ZM9 8a1 1 0 1 1-2 0 1 1 0 0 1 2 0Z",
    home:"m3 10 9-7.5 9 7.5v9a2 2 0 0 1-2 2h-5v-8h-4v8H5a2 2 0 0 1-2-2Z",
    pin:"M20 10c0 5.5-8 12-8 12S4 15.5 4 10a8 8 0 0 1 16 0ZM15 10a3 3 0 1 1-6 0 3 3 0 1 1 6 0Z",
    target:"M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0ZM17 12a5 5 0 1 1-10 0 5 5 0 1 1 10 0ZM12 12h.01",
    trend:"m2 17 7-7 4.5 4.5L22 6m-7 0h7v7",
    chevron:"m4 16 8-8 8 8",
    calendar:"M6 5h12a3 3 0 0 1 3 3v10a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3V8a3 3 0 0 1 3-3ZM7 3v4m10-4v4M3 10h18M8 14h.01M12 14h.01M16 14h.01M8 17.5h.01M12 17.5h.01",
    filters:"M3 7h4m5 0h9M3 17h9m5 0h4M7 7a2.5 2.5 0 1 0 5 0 2.5 2.5 0 1 0-5 0Zm5 10a2.5 2.5 0 1 0 5 0 2.5 2.5 0 1 0-5 0Z",
    reset:"M3.5 4.5v6h6M4 10a8.5 8.5 0 1 1 1.7 7.8",
    check:"m4 12 5 5L20 6",
    screen:"M4 4h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2ZM12 18v3m-4 0h8",
    share:"M10 3a9.5 9.5 0 1 0 11 11H10ZM14 2v8h8a9 9 0 0 0-8-8Z",
    timer:"M9 2h6m-3 0v3m6 2 2-2M12 9v5m0-9a8.5 8.5 0 1 1 0 17 8.5 8.5 0 1 1 0-17Z",
    people:"M9 3a4 4 0 1 0 0 8 4 4 0 1 0 0-8ZM2 21v-2a5 5 0 0 1 5-5h4a5 5 0 0 1 5 5v2M16 3.3a4 4 0 0 1 0 7.4M18 14.3a5 5 0 0 1 4 4.9V21",
    rank:"M3 21V11h6V4h6v10h6v7H3Zm6-10v10m6-7v7"
  };
  function outlineIcon(icon){
    const svg=document.createElementNS("http://www.w3.org/2000/svg","svg");
    const path=document.createElementNS(svg.namespaceURI,"path");
    svg.setAttribute("viewBox","0 0 24 24");
    svg.setAttribute("aria-hidden","true");
    path.setAttribute("d",outlinePaths[icon]);
    svg.append(path);
    return svg;
  }
  function action(label, click, cls="") {
    const b = make("button",label,cls);
    b.type="button";
    b.onclick=click;
    return b;
  }
  const heading=el("reportTitle"), csv=el("briefDownload");
  csv.onclick=()=>{
    const label=tableRoutes.get(tableKey)?.label||heading.textContent;
    confirmCsvDownload(label,()=>downloadCsv(label+".csv",exportRows[0],generateRows?generateRows():exportRows.slice(1)));
  };
  const filters=action("",()=>toggleFilters(filterControls.hidden));
  const other=make("div","","brief-peers");
  const logo=workspaceRail.querySelector("img");
  logo.src=(document.body.dataset.appRoot || "")+"/assets/india-tv-logo.png";
  if(viewButtons.some(b=>!b.hidden && (b.dataset.view.startsWith("overview") || ["zones","activity"].includes(b.dataset.view))))nav.prepend(make("small","Performance"));
  if(["opportunities","sales-analysis","sales-growth"].some(canView))nav.querySelector('[data-view="opportunities"]').before(make("small","Sales"));
  nav.querySelector('[data-view="shortlist"]').hidden=true;
  nav.querySelector('[data-view="yearly"]').hidden=true;
  const library=el("reportLibrary"), bar=el("libraryBar");
  const libraryButton=nav.querySelector('[data-view="data-tables"]');
  const matrixFields=new Map([["overview/agency/master","master_agency"],["overview/agency/sister","sister_agency"],["overview/brand","brand"]]);
  for(const id of matrixFields.keys())titles[id]=viewButtons.find(b=>b.dataset.view===id).textContent.trim();
  for(const icon of nav.querySelectorAll(".workspace-icon[data-icon]")){
    icon.append(outlineIcon(icon.dataset.icon));
  }
  for(const [view,icon] of Object.entries({overview:"home",zones:"pin",activity:"people",
      opportunities:"target","sales-analysis":"trend"})){
    nav.querySelector('[data-view="'+view+'"] .workspace-icon')?.replaceChildren(outlineIcon(icon));
  }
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
  function registerCategory(group,toggle,menu){
    toggle.onclick=()=>{
      expandCategory(menu.hidden?group:null);
      if(!menu.hidden&&!compactNav.matches)menu.scrollIntoView({block:"nearest"});
    };
    menu.addEventListener("click",()=>{
      if(compactNav.matches){
        expandCategory(null);
        toggle.focus({preventScroll:true});
      }
    });
    categories.set(group,{menu,toggle});
  }
  if(canView("overview/agency/master")||canView("overview/agency/sister")){
    const agency=nav.querySelector('[aria-controls="overviewAgency"]');
    agency.hidden=false;
    registerCategory("overview/agency",agency,el("overviewAgency"));
  }
  if(tableGroups.length||canView("v4"))nav.append(make("small","Reports"));
  for(const [group,items] of tableGroups){
    const card=make("section","","library-card");
    card.append(make("h2",group));
    const first=items[0][0];
    const menu=make("div","","table-children");
    menu.id="reports-"+first;
    menu.hidden=true;
    menu.setAttribute("role","group");
    menu.setAttribute("aria-label",group);
    const toggle=make("button",shortNames[first],"brief-data-tab");
    toggle.type="button";
    toggle.dataset.tableGroup=first;
    toggle.title=group;
    toggle.setAttribute("aria-label",group);
    toggle.setAttribute("aria-controls",menu.id);
    toggle.setAttribute("aria-expanded","false");
    toggle.prepend(libraryButton.querySelector(".workspace-icon").cloneNode(true));
    for(const [key,label] of items){
      card.append(reportLink(key,label));
      menu.append(reportLink(key,label));
    }
    registerCategory(group,toggle,menu);
    nav.append(toggle,menu);
    library.append(card);
  }
  function syncCategories(){
    const group=view.startsWith("overview/agency/")?"overview/agency":tableRoutes.get(tableKey)?.group;
    expandCategory(compactNav.matches?null:group);
    for(const [name,{menu,toggle}] of categories){
      toggle.classList.toggle("current-category",name===group);
      for(const link of menu.children){
        link.setAttribute("aria-pressed",String(link.dataset.view?link.dataset.view===view:link.dataset.tableKey===tableKey));
      }
    }
    return categories.get(group);
  }
  function revealNavSelection(){
    const selected=nav.querySelector(".current-category")||nav.querySelector(':scope > button[aria-pressed=true]');
    if(!selected)return;
    if(!compactNav.matches){
      selected.scrollIntoView({block:"nearest",inline:"nearest"});
      return;
    }
    // Scroll the navigation only. A page scroll here can displace the report.
    const rail=nav.getBoundingClientRect(),tab=selected.getBoundingClientRect();
    if(tab.left<rail.left || tab.right>rail.right){
      nav.scrollBy({left:tab.left-rail.left+(tab.width-rail.width)/2,behavior:"instant"});
    }
  }
  compactNav.addEventListener("change",()=>{
    syncCategories();
    requestAnimationFrame(revealNavSelection);
  });
  new ResizeObserver(()=>{
    if(compactNav.matches)revealNavSelection();
  }).observe(nav);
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
  windowCard.append(make("h2","Reporting window"),periodText,yearsText);
  if(canView("tables/zones"))windowCard.append(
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
      if(!tableRoutes.get(tableKey)?.group)library.querySelector("[data-table-key]")?.click();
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
  if(tableGroups.length)nav.append(...shortcuts.values());
  if(canView("v4"))nav.append(fourth);
  nav.append(other);
  if(canView("v4"))layout.append(action("V4",()=>{
    v4Tab=/month/.test(tableKey)?"months":/shortlist|opportun/.test(tableKey)?"shortlist":/movement|activity|advertiser/.test(tableKey)?"movement":"zones";
    fourth.click();
  }));
  filterHeader.append(el("reportControls"));
  const detailButton=action("",()=>{
    const parent=tableRoutes.get(tableKey)?.parent;
    if(parent && history.state?.owner===filterStorageKey && history.state.detailFrom===parent && history.length>1){
      history.back();
      return;
    }
    if(parent)return selectReportView(viewButtons.find(b=>b.dataset.view===parent));
    if(view==="opportunities")resetSalesShortlist();
    openTable(view==="activity"?"overlap":"shortlist");
  });
  detailButton.hidden=true;
  detailButton.className="detail-button";
  heading.parentElement.after(detailButton,el("openDates"),filters,el("resetFilters"),el("applyFilters"));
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
    const category=syncCategories();
    const selected=category?.toggle||viewButtons.find(b=>b.dataset.view===parent)||tab;
    if(!category)selected.setAttribute("aria-pressed","true");
    if(compactNav.matches)revealNavSelection();
    else selected.scrollIntoView({block:"nearest",inline:"nearest"});
    if(category&&!compactNav.matches)category.menu.querySelector('[aria-pressed=true]').scrollIntoView({block:"nearest"});
  };
  el("openDates").prepend(outlineIcon("calendar"));
  for(const [button,icon,label,caption] of [
    [filters,"filters","Filters","Filters"],
    [el("resetFilters"),"reset","Reset filters"],
    [el("applyFilters"),"check","Apply filters","Apply"]
  ]){
    button.classList.add("header-action");
    button.title=label;
    button.setAttribute("aria-label",label);
    button.replaceChildren(outlineIcon(icon));
    if(caption)button.append(make("span",caption));
  }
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
    // The values sort picker is rendered in the top layer outside the filter header.
    if(!filterControls.hidden && !filterHeader.contains(e.target) &&
       !activityPicker.contains(e.target) && !e.target.closest("dialog")) toggleFilters(false);
  });
  el("openDates").addEventListener("click",()=>{filterControls.hidden=true;filters.setAttribute("aria-expanded","false");});
  let data, key, list="All", target=25, seconds=6000, exportRows=[], generateRows;
  let comparisonChannel="Aaj Tak";
  const overviewViews=new Set(["overview","overview/extra"]);
  const performanceViews=new Set([...overviewViews,"activity","zones",...matrixFields.keys()]);
  const scopeFields=["zone","master_agency","sister_agency","category","advertiser","brand","channel"];
  function drill(id,filters){
    const button=viewButtons.find(b=>b.dataset.view===id);
    if(button && !button.hidden)selectReportView(button,true,"",{filters,label:titles[view]});
  }
  function drillName(name,id,filters){
    const label=name||"Unassigned";
    if(!allowedView(id))return document.createTextNode(label);
    const button=action(label,()=>drill(id,filters),"report-drill");
    button.title="Open "+titles[id]+" for "+label;
    button.setAttribute("aria-label",button.title);
    return button;
  }
  function reportContext(){
    if(!performanceViews.has(view))return;
    const state=history.state;
    if(state?.owner===filterStorageKey && state.from && history.length>1){
      scope.append(action("← "+state.from,()=>history.back(),"report-back"));
    }
    for(const field of scopeFields){
      const values=active.getAll(field);
      if(!values.length || (field==="channel" && values.length!==1))continue;
      const label=(labels.get(field)||field)+" · "+values.map(v=>v||"Unassigned").join(", ");
      const clear=action(label+" ×",()=>clearReportFilter(field),"report-chip");
      clear.title=drillFilters[field]?"Remove temporary selection · "+label:"Remove "+label;
      clear.setAttribute("aria-label",clear.title);
      scope.append(clear);
    }
  }
  let restoring;
  const reportScrolls=".brief-zone-matrix .brief-table,.advertiser-results .brief-table,.advertiser-counts .brief-table,.impact-scroll,.ym-scroll";
  window.captureReport=()=>{
    if(reportMode || !performanceViews.has(view) || cards.dataset.page!==view)return;
    const sorted=cards.querySelector(".agency-matrix th[aria-sort]");
    const search=cards.querySelector(".agency-find");
    const selected=cards.querySelector(".advertiser-list")?.dataset;
    return {page:view,top:scroller.scrollTop,channel:selected?.channel,group:selected?.group,
      column:sorted?.cellIndex,ascending:sorted?.getAttribute("aria-sort")==="ascending",
      search:search?.dataset.query,exact:search?.dataset.exact==="true",
      scrolls:Array.from(cards.querySelectorAll(reportScrolls),el=>[el.scrollLeft,el.scrollTop,el.querySelectorAll("tbody tr").length])};
  };
  function go(id,group) {
    if(!canView(id))return;
    if(group) list=group;
    if(view===id) paint();
    else viewButtons.find(b=>b.dataset.view===id).click();
  }
  // Build sparse per-channel advertiser sets once per applied filter selection.
  function peerIndex(report,focus,section,prior){
    const byStation=section==="activity"||section==="sales-analysis";
    const overlap=section==="activity"&&!prior;
    const rankPeers=!byStation||overlap;
    const buyers=new Map(),byChannel=new Map(),names=new Map();
    for(const {name,by_channel} of report.clients){
      const id=name.trim().toLowerCase();
      if(overlap)names.set(id,name);
      const peers=rankPeers?[]:null;
      for(const [channel,seconds] of Object.entries(by_channel)){
        if(!(seconds>0))continue;
        if(byStation){
          if(!byChannel.has(channel))byChannel.set(channel,new Map());
          byChannel.get(channel).set(id,seconds);
        }
        if(peers && channel!==focus)peers.push([channel,seconds]);
      }
      if(!peers)continue;
      peers.sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0]));
      buyers.set(id,peers);
    }
    return {buyers,byChannel,names};
  }
  const scroller=el("briefing").parentElement;
  window.adexBriefing=async()=>{
    if(activityPicker.matches(".matrix-menu:popover-open"))activityPicker.hidePopover();
    const previousTop=cards.dataset.page===view?scroller.scrollTop:0;
    filterControls.hidden=true;
    filters.setAttribute("aria-expanded","false");
    const breakdown=matrixFields.get(view);
    const scopeParams=new URLSearchParams(active);
    scopeParams.set("_section",view);
    if(breakdown)scopeParams.set("breakdown",breakdown);
    const params=scopeParams.toString();
    const overview=overviewViews.has(view);
    const cached=data && key===params && dateCoverageKey!==undefined && revision===data.revision && availableDateMonths!==undefined?data:null;
    const fourthTab=view==="v4"?v4Tab:null;
    const needsZones=view==="zones"||fourthTab==="zones";
    const needsMonthly=fourthTab==="months";
    const peerPeriods=view==="sales-analysis"||view==="activity"||fourthTab==="movement"?2:
      fourthTab==="shortlist"||view==="opportunities"?1:0;
    if(cached && (!needsZones||cached.zoneReports) && (!needsMonthly||cached.points||cached.v4Months) && (!peerPeriods||cached.peers?.length>=peerPeriods)) {
      paint(previousTop); return;
    }
    const title=tableRoutes.get(tableKey)?.label||titles[view]||"Dashboard";
    const action=cards.dataset.page===view?"Updating":"Loading";
    const reportName=view==="overview"?"overview":title[0].toLowerCase()+title.slice(1);
    const current=beginReport(`${action} ${reportName}…`);
    csv.disabled=true;
    data=null;
    heading.textContent=title;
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
          if (response.points) query.set("comparison_side",i ? "prior" : "current");
          else {
            query.set("from",period.from);
            query.set("to",period.to);
          }
          const report=await get("/api/channel-clients?"+query,current.signal);
          if(report.revision!==response.revision)throw new Error("Data refreshed. Reload to compare channels.");
          return peerIndex(report,response.focus,view,i===1);
        }));
        if(current!==reportRequest)return;
        response.peers=peers;
      }
      if(needsZones && response.channels?.length && !response.zoneReports){
        const year=Math.max(...Object.keys(response.periods).map(Number));
        // V4 uses the current zone breakdown only, with prior FCT from briefing.
        const years=fourthTab==="zones"?[year]:[year,year-1];
        const reports=await Promise.all(years.map(y=>{
          const period=response.periods[y];
          if(!period||period.covered!==period.expected)return null;
          const query=new URLSearchParams(params);
          if (response.points) query.set("comparison_side",y===year ? "current" : "prior");
          else {
            query.set("from",period.from);
            query.set("to",period.to);
          }
          query.delete("years");
          return get("/api/zone-channels?"+query,current.signal);
        }));
        if(reports.some(r=>r&&r.revision!==response.revision))throw new Error("Data refreshed during comparison. Reload to use the latest figures.");
        response.zoneReports=reports;
      }
      if(current!==reportRequest) return;
      if(needsMonthly && response.channels?.length && !response.points && !response.v4Months){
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
  const scaledFct=new Intl.NumberFormat("en-IN",{maximumFractionDigits:2});
  let zoneUnit=preference("adex-zone-unit");
  if(!zoneUnits.has(zoneUnit))zoneUnit="Original";
  function zoneNumber(seconds){
    if(!seconds||zoneUnit==="Original")return displayMetric(seconds);
    const value=seconds/zoneUnits.get(zoneUnit);
    // Keep small nonzero amounts distinct from a zero or missing observation.
    if(Math.abs(value)<0.005)return (value<0?"↓ ":"")+"<0.01"+zoneUnit;
    return scaledFct.format(value)+zoneUnit;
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
    const tools=make("div","","matrix-controls");
    tools.append(group);
    header.append(panel.firstElementChild,tools);
    panel.append(header);
    return tools;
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
    return [0,1].includes(index)?1:-1;
  }
  function sortArrows(){
    const arrows=make("span","","year-arrows");
    arrows.setAttribute("aria-hidden","true");
    arrows.append(outlineIcon("chevron"),outlineIcon("chevron"));
    return arrows;
  }
  function matrixHeader(head,headers,tools,rows,update){
    const dimension=headers[0];
    const plural=dimension==="Brand"?"brands":dimension==="Zone"?"zones":"agencies";
    const prompt="Search "+plural;
    let column=restoring?.column??(dimension==="Zone"?1:headers.length-1),direction=restoring?.ascending?1:-1;
    if(column>=headers.length)column=headers.length-1;
    let query=restoring?.search??"",exact=Boolean(restoring?.exact);
    const count=make("span","","matrix-count");
    count.setAttribute("role","status");
    tools.previousElementSibling.append(count);
    const field=make("div","","matrix-filter");
    const toggle=action("",null,"agency-find");
    const caption=make("span");
    toggle.append(outlineIcon("search"),caption,outlineIcon("chevron"));
    const clear=action("",()=>{
      filter("",false);
      toggle.focus({preventScroll:true});
    },"matrix-clear");
    clear.title="Clear "+dimension.toLowerCase()+" search";
    clear.setAttribute("aria-label",clear.title);
    clear.append(outlineIcon("close"));
    field.append(toggle,clear);
    tools.prepend(field);
    const controls=headers.map((label,index)=>{
      const th=make("th");
      th.scope="col";
      const sort=action(label,()=>{
        direction=next(index);
        column=index;
        refresh(true);
      },"agency-sort");
      sort.append(sortArrows());
      th.append(sort);
      head.append(th);
      return {th,sort};
    });
    function filter(value,selected){
      query=value.trim();
      exact=selected;
      return refresh(false);
    }
    bindPicker(toggle,prompt,picker=>{
      const input=make("input","","agency-search");
      input.type="search";
      input.placeholder=prompt;
      input.setAttribute("aria-label",prompt);
      input.autocomplete="off";
      input.value=exact?"":query;
      const list=make("div","","activity-picker-list");
      const footer=make("div","","matrix-menu-footer");
      const reset=action("Clear",()=>{
        input.value="";
        input.oninput();
        input.focus({preventScroll:true});
      });
      const done=action("Done",close);
      footer.append(reset,done);
      picker.replaceChildren(input,list,footer);
      picker.style.width="min(344px, calc(100vw - 16px))";
      function close(){
        picker.hidePopover();
        toggle.focus({preventScroll:true});
      }
      function suggest(matches){
        list.replaceChildren();
        list.scrollTop=0;
        reset.disabled=!query&&!exact;
        done.textContent=query&&!exact&&matches.length?"Show "+num(matches.length):"Done";
        if(!matches.length)list.append(make("p","No matching "+plural+".","table-note"));
        let shown=0;
        function more(){
          const batch=matches.slice(shown,shown+40);
          for(const row of batch){
            const option=action(row.label||"Unassigned",()=>{
              filter(row.label,true);
              close();
            },"activity-picker-option");
            option.setAttribute("aria-pressed",String(exact&&row.label===query));
            list.append(option);
          }
          shown+=batch.length;
          if(shown===matches.length)list.onscroll=null;
        }
        list.onscroll=()=>{if(list.scrollTop+list.clientHeight>=list.scrollHeight-100)more();};
        more();
      }
      input.oninput=()=>suggest(filter(input.value,false));
      input.onkeydown=event=>{
        if(event.key==="Enter"&&!event.isComposing){event.preventDefault();close();}
      };
      // Pin an exact selection when reopening a long list, leaving search ready for a new name.
      suggest(exact?[...matching(),...rows.filter(row=>row.label!==query)]:matching());
      return ()=>{
        if(!matchMedia("(pointer: coarse)").matches){
          input.focus({preventScroll:true});
          input.select();
        }
      };
    });
    function matching(){
      if(exact)return rows.filter(row=>row.label===query);
      const key=query.toLowerCase();
      return key?rows.filter(row=>row.key.includes(key)):rows;
    }
    const collator=new Intl.Collator("en-IN",{numeric:true,sensitivity:"base"});
    function next(index){return index===column?-direction:index===0?1:-1;}
    function refresh(reorder){
      if(reorder)controls.forEach(({th,sort},index)=>{
        if(index===column)th.setAttribute("aria-sort",direction===1?"ascending":"descending");
        else th.removeAttribute("aria-sort");
        const by=headers[index]+(index?" current FCT":"");
        sort.title="Sort "+by+(next(index)===1?" ascending":" descending");
        sort.setAttribute("aria-label",sort.title);
      });
      if(reorder)rows.sort((a,b)=>{
        if(!column)return direction*collator.compare(a.label,b.label);
        // Sort on raw current FCT even when scaled values round to the same display.
        const delta=column===headers.length-1?a.currentTotal-b.currentTotal:
          a.cells[column-1][0]-b.cells[column-1][0];
        return direction*delta||collator.compare(a.label,b.label);
      });
      const visible=matching();
      const filtered=exact||Boolean(query);
      toggle.dataset.query=query;
      toggle.dataset.exact=String(exact);
      caption.textContent=filtered?query||"Unassigned":prompt;
      toggle.title=filtered?prompt+" · "+caption.textContent:prompt;
      toggle.setAttribute("aria-label",toggle.title);
      clear.hidden=!filtered;
      count.textContent=(filtered?num(visible.length)+" of ":"")+num(rows.length)+" "+
        (rows.length===1?(plural==="agencies"?"agency":dimension.toLowerCase()):plural);
      update(visible,filtered,reorder);
      return visible;
    }
    refresh(true);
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
        button.append(sortArrows());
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
  function advertiserGroups(clients,comparable){
    const groups={"Win back":[],Prospect:[],Retained:[],Added:[],Lapsed:[],Active:[]};
    for(const r of clients){
      if(r[1]>0)groups.Active.push(r);
      if(!comparable)continue;
      if(r[1]>0) groups[r[2]>0?"Retained":"Added"].push(r);
      else {
        if(r[2]>0)groups.Lapsed.push(r);
        if(r[3]>0)groups[r[2]>0?"Win back":"Prospect"].push(r);
      }
    }
    return groups;
  }
  function groupTotals(groups){
    return ["Lapsed","Retained","Added"].map(group=>{
      const buyers=groups[group];
      const sum=column=>buyers.reduce((s,r)=>s+Math.max(0,r[column]??0),0);
      const before=sum(2),after=sum(1);
      return [group,buyers.length,before,after,after-before];
    });
  }
  function advertiserFlow(card,counts,priorLabel,currentLabel,selectGroup){
    const {Lapsed:lapsed,Added:added,Retained:retained,Active:current}=counts;
    const previous=retained+lapsed;
    const totals=make("div","","buyer-totals");
    for(const [label,value,isCurrent] of [[priorLabel,previous,false],[currentLabel,current,true]]){
      const side=make("div");
      const total=isCurrent&&selectGroup&&canView("activity")?action("",()=>selectGroup("Active")):make("div");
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
      const n=counts[group];
      const button=action((n?num(n):"-")+" "+group.toLowerCase(),()=>selectGroup(group),group.toLowerCase());
      button.style.top=(group==="Retained"?split/2:146-n*unit/2)/146*100+"%";
      button.disabled=!n||!selectGroup||!canView("activity");
      plot.append(button);
    }
    card.append(plot);
  }
  function monthlyHeatmap(card,source,period){
    const points=source.monthly;
    const priorWindow=source.periods[Number(period.to.slice(0,4))-1];
    const months=source.points?.map(point=>{
      // Sums already include zero contribution from missing days. Fill an
      // entirely missing bucket only within a published reporting window.
      const current=point.current??(period.covered&&point.expected[0]?0:null);
      const prior=point.prior??(priorWindow?.covered&&point.priorId&&point.expected[1]?0:null);
      return {...point,current,prior};
    }) ?? Array.from({length:period.expected},(_,i)=>{
      const date=new Date(period.from+"-01T00:00:00Z");
      date.setUTCMonth(date.getUTCMonth()+i);
      const id=date.toISOString().slice(0,7);
      date.setUTCFullYear(date.getUTCFullYear()-1);
      const prior=points[date.toISOString().slice(0,7)],current=points[id];
      return {id,prior,current,priorId:date.toISOString().slice(0,7)};
    });
    const values=months.flatMap(m=>[m.prior,m.current]).filter(v=>v>0);
    const low=Math.min(...values),high=Math.max(...values);
    // One scale across both years keeps equal FCT values visually identical.
    const colors=["#e1f4e9","#b9e6d1","#80cfad","#4caf8e","#006953","#004535"];
    const highlights=[14,30,47,65,82,100].map(weight=>`color-mix(in srgb, var(--highlight) ${weight}%, white)`);
    const header=make("div","","heat-header"),note=make("span","","heat-note");
    const detail=make("span"),reserve=make("span");
    reserve.setAttribute("aria-hidden","true");
    note.append(detail,reserve);
    header.append(card.firstElementChild,note);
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
    const wrap=make("div","","heat-scroll");
    const hasPrior=months.some(m=>m.prior!=null);
    // Reserve space for the longest hover text so a wrapped coverage flag
    // cannot move the table out from under the pointer on a narrow screen.
    let longest=peakLabel;
    for(const m of months){
      const difference=!hasPrior?(m.current==null?"No coverage":num(m.current)+" sec"):
        m.prior==null||m.current==null?"No YoY comparison":wholeMetric(m.current-m.prior," sec",true)+" YoY";
      const coverage=[];
      m.recorded?.forEach((count,side)=>{
        if(count<m.expected[side] && (side?m.prior:m.current)!=null){
          coverage.push((side?"Prior":"Current")+" "+count+"/"+m.expected[side]+" days reported");
        }
      });
      m.description=[monthLabel(m.id),difference,...coverage].join(" · ");
      m.partial=coverage.length>0;
      if(m.description.length>longest.length)longest=m.description;
    }
    reserve.textContent=longest;
    reportInsights.heatmap(card,source.focus,source.grain,months,peak);
    const firstYear=Number(period.from.slice(0,4)),lastYear=Number(period.to.slice(0,4));
    const singleYear=firstYear===lastYear;
    const calendarMonths=source.grain==="monthly";
    const yearLabel=offset=>source.points&&!calendarMonths?(offset?"Prior year":"Current"):singleYear?"Year "+(lastYear-offset):
      "Years "+(firstYear-offset)+"–"+(lastYear-offset);
    const caption=source.focus+" "+(source.grain||"monthly")+" FCT in seconds"+(hasPrior?" and year-on-year change":"");
    function heatTable(group){
      const t=make("table");
      t.setAttribute("aria-label",caption);
      const head=t.createTHead().insertRow(),body=t.createTBody();
      head.append(make("th","FCT sec"));
      for(const m of group){
        const date=source.points&&!calendarMonths?null:new Date(m.id+"-01T00:00:00Z");
        const label=date?date.toLocaleDateString("en-GB",{month:"short",timeZone:"UTC"}):monthLabel(m.id);
        const y=Number(m.id.slice(0,4));
        const th=make("th",!date||singleYear?label:label+" "+String(y-1).slice(-2)+" / "+String(y).slice(-2));
        th.scope="col";
        th.tabIndex=0;
        th.dataset.period=m.id;
        th.setAttribute("aria-label",m.description);
        head.append(th);
      }
      for(const [field,label] of [["prior",yearLabel(1)],["current",yearLabel(0)],["change","YoY"]]){
        if(!hasPrior&&field!=="current")continue;
        const row=body.insertRow();
        if(field==="change")row.className="heat-change";
        const heading=make("th",label,field==="change"?"":"period-"+field);
        heading.scope="row";
        row.append(heading);
        for(const month of group){
          const v=month[field];
          const cell=make("td",num(v));
          if(field==="change"){
            if(month.current==null||month.prior==null)cell.title="No comparable period";
            else{
              const delta=month.current-month.prior;
              cell.textContent=month.prior===0?wholeMetric(delta," sec",true):signedShare(delta/month.prior);
              cell.className=delta>0?"increase":delta<0?"decline":"";
              cell.title=wholeMetric(delta," sec",true)+" YoY"+(month.prior===0?" · Prior FCT was 0 sec":"");
            }
          }
          else if(v==null)cell.title="No coverage";
          else if(v>0){
            const level=high===low?0:Math.round((colors.length-1)*(v-low)/(high-low));
            cell.style.setProperty("--heat-fill",colors[level]);
            cell.style.setProperty("--heat-highlight",highlights[level]);
            if(level>=4)cell.style.setProperty("--heat-ink","white");
          }
          if(field!=="change" && v!=null && month.recorded){
            const side=field==="prior"?1:0;
            if(month.recorded[side]<month.expected[side]){
              cell.title=month.recorded[side]+" of "+month.expected[side]+" days reported · Missing days count as 0 sec";
              cell.classList.add("partial-period");
            }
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
      return t;
    }
    card.append(wrap);
    if(months.some(m=>m.partial)){
      card.append(make("small","Dotted values include missing days counted as 0 sec.","coverage-note"));
    }
    // Keep a year in chronological bands. Longer time series retain a single scroll axis.
    if(!singleYear||!calendarMonths||months.length<2){
      wrap.append(heatTable(months));
      return;
    }
    // Budget for the longest formatted value so large FCT totals stay intact.
    const extraDigits=Math.max(0,num(high).length-8);
    let previousColumns=0;
    function arrange(width){
      if(!width)return;
      const cellWidth=(width<480?69:width<1060?74:82)+extraDigits*10;
      const capacity=Math.max(1,Math.floor((width-88)/cellWidth));
      const bands=Math.ceil(months.length/capacity);
      const columns=Math.ceil(months.length/bands);
      if(columns===previousColumns)return;
      previousColumns=columns;
      const active=wrap.contains(document.activeElement)?document.activeElement.dataset.period:null;
      detail.textContent=peakLabel;
      const tables=[];
      for(let i=0;i<months.length;i+=columns)tables.push(heatTable(months.slice(i,i+columns)));
      wrap.replaceChildren(...tables);
      if(active)wrap.querySelector('[data-period="'+active+'"]')?.focus({preventScroll:true});
    }
    arrange(wrap.clientWidth);
    new ResizeObserver(([entry])=>arrange(entry.contentRect.width)).observe(wrap);
  }
  // Bound DOM size for broad selections without truncating the list or its CSV.
  function wideAdvertisers(wrap,grid,rows,count,render){
    const body=grid.tBodies[0],header=grid.tHead.rows[0];
    const rowHeight=58,channelWidth=148;
    grid.classList.add("wide-buyers");
    grid.style.setProperty("--buyer-height",rowHeight+"px");
    grid.style.setProperty("--buyer-width",channelWidth+"px");
    grid.style.width="calc(var(--buyer-name) + "+(header.cells.length-1)*channelWidth+"px)";
    grid.setAttribute("aria-rowcount",rows.length+2);
    grid.tFoot.rows[0].setAttribute("aria-rowindex",rows.length+2);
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

  function showOverlap({title,period,focus,channel,rows,summary}){
    const dialog=el("advertiserDrill");
    const headings=["Advertiser",channel+" FCT (sec)",focus+" FCT (sec)","Other selected channels"];
    const head=make("tr");
    for(const label of headings){
      const th=make("th",label);
      th.scope="col";
      head.append(th);
    }
    el("drillHead").replaceChildren(head);
    el("drillTitle").textContent=title;
    el("drillStatus").classList.remove("loading-inline");
    const search=make("input","","overlap-search");
    search.type="search";
    search.placeholder="Find advertiser";
    search.setAttribute("aria-label",search.placeholder);
    const table=el("drillRows").closest(".table-scroll");
    table.before(search);
    dialog.classList.add("overlap-drill");
    const render=progressiveRows(el("drillRows"),el("growthDrillLoaded"));
    function filter(){
      const term=search.value.trim().toLowerCase();
      const matches=term?rows.filter(row=>row[0].toLowerCase().includes(term)):rows;
      el("drillStatus").textContent=period+" · "+(term?num(matches.length)+" of ":"")+summary;
      render(matches,([name,peerSeconds,focusSeconds,others])=>{
        const tr=make("tr");
        tr.append(make("td",name),make("td",displayMetric(peerSeconds),"number"),
          make("td",displayMetric(focusSeconds),"number"),make("td",others||"-",others?"also-on":"no-others"));
        return tr;
      },headings.length,"No matching advertisers.");
      el("drillCsv").disabled=!matches.length;
      drillExport={name:"Adex Advertiser overlap.csv",headings:[...headings,"Period","Group"],
        rows:matches.map(row=>[...row,period,title])};
    }
    search.oninput=filter;
    dialog.addEventListener("close",()=>{
      render([]);
      search.remove();
      dialog.classList.remove("overlap-drill");
    },{once:true});
    filter();
    dialog.showModal();
    table.scrollTo(0,0);
  }
  // Keep the list sparse even when the channel filter is unrestricted.
  function advertiserList({clients,focus,names,peers,covered,unreported,priorUnreported,priorLabel,currentLabel,resetResults}){
    const card=panel("Advertisers by channel",12,"advertiser-list");
    if(scope.querySelector(".report-back,.report-chip"))cards.prepend(card);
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
    const subsets=["Active","Retained","Lapsed","Added"];
    const groups=[...subsets,"All advertisers"];
    const scopes=columns.length>1?[combined,...columns]:columns;
    const selected=columns.find(c=>c.name===focus)||columns[0];
    const periodScope=priorLabel?"both periods":"the current period";
    const intro=make("p","Select a count to see advertisers. Totals count each advertiser once across "+
      (columns.length>1?"selected channels and ":"")+periodScope+".");
    if(!combined.comparable)intro.append(" Movement requires records in both periods.");
    card.append(intro);
    const summary=make("div","","advertiser-counts");
    const overview=scopes[0],shortcuts=new Map();
    const bar=make("div","","advertiser-groups");
    bar.setAttribute("role","group");
    bar.setAttribute("aria-label",overview.name);
    bar.append(make("h3",overview.name));
    const title=make("h3"),results=make("div","","advertiser-results");
    title.setAttribute("aria-live","polite");
    card.append(summary,bar,title,results);
    function counts(c){
      let retained=0;
      for(const id of c.now.keys())if(c.before.has(id))retained++;
      return [c.name,c!==combined&&unreported.has(c.name)?null:c.now.size,
        c.comparable?retained:null,c.comparable?c.before.size-retained:null,c.comparable?c.now.size-retained:null,
        c.now.size+c.before.size-retained];
    }
    const buttons=new Map();
    let chosen;
    function countButtons(tr,r,channel){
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
    }
    const channelCounts=columns.map(counts);
    table(summary,["Channel",...subsets,"Total advertisers"],channelCounts,false,
      (tr,r)=>countButtons(tr,r,columns[tr.sectionRowIndex]));
    const overviewCounts=columns.length>1?counts(combined):channelCounts[0];
    reportInsights.advertisers(card,names,overviewCounts,currentLabel,priorLabel);
    if(columns.length>1){
      const footer=summary.querySelector("table").createTFoot().insertRow();
      footer.append(make("td","Total"));
      groups.forEach(()=>footer.insertCell());
      countButtons(footer,overviewCounts,combined);
    }
    // These shortcuts always return to the full selection, even after a channel drill-down.
    for(const group of ["All advertisers",...subsets]){
      const count=overviewCounts[groups.indexOf(group)+1];
      const button=action(group,()=>show(overview,group));
      button.append(make("b",count?num(count):"-"));
      button.disabled=!count;
      if(!count)button.title=count==null?"Incomplete coverage":"No advertisers";
      shortcuts.set(group,button);
      bar.append(button);
    }
    function show(channel,group){
      const next=buttons.get(channel)?.get(group);
      if(chosen && chosen===next)return;
      chosen?.setAttribute("aria-pressed","false");
      next?.setAttribute("aria-pressed","true");
      chosen=next;
      for(const [name,button] of shortcuts){
        button.setAttribute("aria-pressed",String(channel===overview && name===group));
      }
      card.dataset.channel=channel.name;
      card.dataset.group=group;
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
      title.classList.toggle("sr-only",channel===overview);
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
      if(columns.length>1){
        header.append(make("th","All peers (sec)"),make("th","Total (sec)","buyer-total"));
        headers.push("All peers (sec) · vs "+reference.name+" · "+currentLabel,"Total · "+currentLabel+" (sec)");
        if(priorLabel)headers.push("Total · "+priorLabel+" (sec)");
      }
      const peerTotal=id=>(combined.now.get(id)||0)-(reference.now.get(id)||0);
      wrap.append(grid);
      results.append(wrap);
      const display=value=>value?num(value):"-";
      function amounts(target,now,before){
        target.append(make("strong",display(now)));
        if(priorLabel)target.append(make("small",display(before)));
      }
      function appendTotals(tr,peers,now,before){
        if(columns.length===1)return;
        const total=make("td","","buyer-total");
        amounts(total,now,before);
        tr.append(make("td",display(peers)),total);
      }
      // Sum the selected group from the sparse maps, independent of loaded rows.
      const included=new Set(filtered.map(row=>row.id));
      function sum(values){
        let seconds=0;
        for(const [id,value] of values)if(included.has(id))seconds+=value;
        return seconds;
      }
      const totals=ordered.map(c=>[unreported.has(c.name)?null:sum(c.now),
        priorLabel&&!priorUnreported.has(c.name)?sum(c.before):null]);
      const grand=totals.reduce(([now,before],[a,b])=>[now+(a??0),before+(b??0)],[0,0]);
      const peersTotal=grand[0]-(totals[ordered.indexOf(reference)][0]??0);
      const footer=grid.createTFoot().insertRow();
      footer.append(make("td","Total FCT (sec)"));
      for(const [now,before] of totals)amounts(footer.insertCell(),now,before);
      appendTotals(footer,peersTotal,...grand);
      function renderBuyer({id,name},left=0,right=ordered.length){
        const tr=make("tr");
        const label=make("td");
        const next=canView("overview/brand")?"overview/brand":"zones";
        label.append(drillName(name,next,{advertiser:name}));
        label.title=name;
        tr.append(label);
        if(left)tr.insertCell().colSpan=left;
        for(let i=left;i<right;i++){
          const c=ordered[i];
          const cell=make("td");
          const hasFct=c.now.has(id)||c.before.has(id);
          let target=cell;
          if(hasFct && columns.length>1 && allowedView(next)){
            target=action("",()=>drill(next,{advertiser:name,channel:c.name}),"report-figure");
            target.title="Open "+titles[next]+" · "+name+" · "+c.name;
            cell.append(target);
          }
          amounts(target,c.now.get(id),c.before.get(id));
          tr.append(cell);
        }
        if(right<ordered.length)tr.insertCell().colSpan=ordered.length-right;
        appendTotals(tr,peerTotal(id),combined.now.get(id),combined.before.get(id));
        return tr;
      }
      if(ordered.length>30 && filtered.length){
        wideAdvertisers(wrap,grid,filtered,ordered.length,renderBuyer);
      }else{
        const status=make("span","","sr-only");
        results.append(status);
        progressiveRows(body,status)(filtered,buyer=>renderBuyer(buyer),header.cells.length,"No matching advertisers.",false,restoring?.scrolls[1]?.[2]);
      }
      // Expand the full numeric matrix only on confirmed CSV download.
      exportRows=[headers];
      function csvAmounts(row,now,before){
        row.push(now);
        if(priorLabel)row.push(before);
      }
      generateRows=function*(){
        for(const {name,id} of filtered){
          const row=[name];
          for(const c of ordered){
            csvAmounts(row,unreported.has(c.name)?null:c.now.get(id)||0,
              priorUnreported.has(c.name)?null:c.before.get(id)||0);
          }
          if(columns.length>1){
            row.push(peerTotal(id));
            csvAmounts(row,combined.now.get(id)||0,combined.before.get(id)||0);
          }
          yield row;
        }
        const totalRow=["Total FCT (sec)"];
        for(const pair of totals)csvAmounts(totalRow,...pair);
        if(columns.length>1){
          totalRow.push(peersTotal);
          csvAmounts(totalRow,...grand);
        }
        yield totalRow;
      };
      csv.disabled=!filtered.length;
    }
    const initial=groups.includes(list) && (list==="Active"||selected.comparable)?list:"All advertisers";
    const saved=scopes.find(c=>c.name===restoring?.channel);
    if(saved && buttons.get(saved).has(restoring.group))show(saved,restoring.group);
    else show(initial==="All advertisers"?scopes[0]:selected,initial);
    list="All";
    return group=>show(selected,group);
  }
  function paint(previousTop=0){
    if(!data)return;
    generateRows=null;
    exportRows=[];
    const state=history.state;
    restoring=state?.owner===filterStorageKey && state.ui?.page===view && state.active===active.toString()?state.ui:null;
    renderPage(view);
    if(restoring){
      cards.querySelectorAll(reportScrolls).forEach((el,i)=>{
        const pos=restoring.scrolls[i];
        if(pos)el.scrollTo({left:pos[0],top:pos[1],behavior:"instant"});
      });
      previousTop=restoring.top;
      restoring=null;
      history.replaceState({...state,ui:null},"");
    }
    scroller.scrollTop=previousTop;
  }
  function coverageNote(){
    const gaps=Object.entries(data.missingDays||{});
    if(!gaps.length)return;
    const note=make("span","","coverage-note");
    note.title=gaps.map(([name,[now,prior]])=>name+" · Missing days "+now+" current, "+prior+" prior").join("\n");
    if(gaps.length===1){
      const [name,[now,prior]]=gaps[0];
      note.append(name+" missing "+[now&&now+" current",prior&&prior+" prior"].filter(Boolean).join(" and ")+(now+prior===1?" day":" days"));
    }else note.append(gaps.length+" channels with gaps");
    note.title="Recorded days only\n"+note.title;
    scope.append(note);
  }
  function renderPage(page){
    heading.textContent=tableRoutes.get(tableKey)?.label||titles[page];
    for(const b of viewButtons)b.setAttribute("aria-pressed",String(b.dataset.view===page));
    cards.replaceChildren();scope.replaceChildren();other.replaceChildren();
    cards.dataset.page=page;
    cards.classList.toggle("overview-layout",overviewViews.has(page));
    reportContext();
    csv.disabled=true;
    if(page==="v4"){
      coverageNote();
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
      coverageNote();
      panel("No matching activity").append(make("p","Change the selected channels, dates or filters."));return;
    }
    const range=y=>periods[y].label||dateLabel(periods[y].from,periods[y].to);
    const completePeriods=[year,year-1].every(y=>periods[y] && periods[y].expected===periods[y].covered);
    const breakdown=matrixFields.has(page);
    const ok=completePeriods && (breakdown||data.comparable);
    const now=channels.filter(r=>r[1]!=null), prior=channels.filter(r=>r[2]!=null).sort((a,b)=>b[2]-a[2]);
    const ranks=positions(now,1),oldRanks=positions(prior,2);
    const total=now.reduce((s,r)=>s+r[1],0), oldTotal=prior.reduce((s,r)=>s+r[2],0);
    const row=channels.find(r=>r[0]===focus), cur=row?.[1]??(data.currentCovered?0:null), old=ok?(row?.[2]??0):null;
    const delta=ok?cur-old:null, growth=ratio(delta,old), frac=ratio(cur,total), prev=ratio(old,oldTotal);
    reportDates={current:range(year),prior:ok?range(year-1):null};
    updateDateLabel();
    const comparison=ok?range(year-1)+" vs "+range(year):range(year);
    if(!ok&&!breakdown){
      const partial=data.points?.some(p=>p.prior!=null);
      const reason=!data.currentCovered?"No current records for "+focus:
        partial?"Prior period incomplete":"Prior year unavailable";
      scope.append(make("span",reason,"coverage-note"));
    }
    coverageNote();
    if(overviewViews.has(page) && ok && data.grain==="daily"){
      const from=data.points[0].id,to=data.points.at(-1).id;
      for(let y=Number(from.slice(0,4));y<=Number(to.slice(0,4));y++){
        if(new Date(Date.UTC(y-1,1,29)).getUTCDate()===29 && from<=y+"-02-28" && to>=y+"-03-01"){
          scope.append(make("span","Daily comparison excludes 29 Feb "+(y-1)+" · Monthly includes it","coverage-note"));
        }
      }
    }
    other.append(make("small","Comparison"),make("b",focus),...now.filter(r=>r[0]!==focus).slice(0,5).map(r=>make("span",r[0])));
    if(now.length>6)other.append(make("span","+"+(now.length-6)+" others"));
    const covered=new Set(data.coveredChannels??[focus]);
    const unreported=new Set(periods[year].unreported);
    const priorUnreported=new Set(periods[year-1]?.unreported);
    if(breakdown){
      const selected=active.getAll("channel");
      const names=[...new Set([focus,...(selected.length?selected:channels.map(r=>r[0]))])];
      const indexes=new Map(names.map((name,i)=>[name,i]));
      const areas=new Map(),totals=names.map(()=>[0,0]);
      for(const [label,station,current,previous] of data.breakdownRows){
        if(!completePeriods&&current==null)continue;
        if(!areas.has(label))areas.set(label,Array(names.length).fill([0,0]));
        const i=indexes.get(station);
        const pair=[current??0,completePeriods?previous??0:0];
        areas.get(label)[i]=pair;
        totals[i][0]+=pair[0];
        totals[i][1]+=pair[1];
      }
      if(!areas.size){
        panel(page==="overview/brand"?"No matching brands":"No matching agencies").append(make("p","Change the selected dates or filters."));
        return;
      }
      channelMatrix(titles[page],names,areas,totals,completePeriods);
      return;
    }
    const groups=advertiserGroups(clients,ok);
    const wins=groups["Win back"].length, prospects=groups.Prospect.length;
    const leads=page==="sales-growth"?data.impact.shortlistCount:wins+prospects;
    const priorN=groups.Retained.length+groups.Lapsed.length;
    const gap=ok?Math.max(0,-delta):0;
    const selectedZones=active.getAll("zone");
    const need=s=>Math.ceil(gap*target/100/s);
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
        const before=comparable?previous??0:completePeriods?previous:null;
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
      if(!completePeriods){
        const report=panel("Channel ranking",12,"year-channels year-ranks");
        const columns=[0,1,4,8];
        const labels=["Channel","Rank","FCT seconds","FCT share"];
        const dates=["","",range(year),""];
        function sort(){
          const {column,direction}=yearlySort;
          values.sort((a,b)=>{
            const x=sortKeys.get(a)[column],y=sortKeys.get(b)[column];
            const byName=()=>a[0].localeCompare(b[0],"en",{numeric:true,sensitivity:"base"});
            if(column===0)return direction*byName();
            if(x==null||y==null)return x==null&&y==null?byName():x==null?1:-1;
            return direction*(x-y)||byName();
          });
          exportRows=[["Channel","Rank",csvHeaders[4],"FCT share"],...values.map(r=>[r[0],sortKeys.get(r)[1],r[4],r[8]])];
          renderers.forEach(render=>render());
        }
        table(report,headers,values,false,(tr,r)=>{
          if(r[0]===focus)tr.classList.add("focus-channel");
          tr.cells[0].replaceChildren(drillName(r[0],"activity",{channel:r[0]}));
          const keys=sortKeys.get(r);
          tr.cells[1].textContent=num(keys[1]);
          tr.cells[3].textContent=pct(keys[8]);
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
        const name=make("span","","channel-name");
        name.append(drillName(r[0],"activity",{channel:r[0]}));
        paths.get(r).push(box);
        box.append(name,make("b",num(r[prior?3:4])),make("span",pct(sortKeys.get(r)[prior?7:8])));
        return box;
      };
      const period=(d,cls)=>{
        const h=make("div","","ym-side");
        h.append(make("span",d,cls),make("b","FCT seconds"),make("span","Share"));
        return h;
      };
      row("ym-rank ym-head",[period(range(year-1),"period-prior"),"Rank",period(range(year),"period-current"),"FCT change (sec)","Change (pp)"]);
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
          paths.get(r).push(svg);
        }
        track.append(make("b",num(k[10]),tone(k[2])),make("b",num(other[1]),tone(other[2])));
        track.querySelector("b").title=r[0]+" · "+r[1];
        track.lastElementChild.title=right[i][0]+" · "+right[i][1];
        const changes=changeCells(right[i]);
        paths.get(r).push(track.querySelector("b"));
        paths.get(right[i]).push(track.lastElementChild,...changes);
        row("ym-rank",[side(r,true),track,side(right[i],false),...changes]);
      });
      // Both endpoints, the curve and the change cells belong to the channel,
      // even when the other half of the horizontal row belongs to a rival.
      const channelParts=new WeakMap();
      for(const parts of paths.values()){
        for(const part of parts)channelParts.set(part,parts);
      }
      let hovered,focused,traced;
      function partsAt(target){
        for(let el=target;el&&el!==pane;el=el.parentNode){
          if(channelParts.has(el))return channelParts.get(el);
        }
      }
      function trace(parts){
        if(traced===parts)return;
        traced?.forEach(el=>el.classList.remove("traced"));
        parts?.forEach(el=>el.classList.add("traced"));
        traced=parts;
      }
      pane.addEventListener("pointerover",event=>{
        if(event.pointerType==="touch")return;
        hovered=partsAt(event.target);
        trace(hovered??focused);
      });
      pane.addEventListener("pointerleave",()=>{
        hovered=null;
        trace(focused);
      });
      pane.addEventListener("focusin",event=>{
        focused=event.target.matches(":focus-visible")?partsAt(event.target):null;
        trace(focused??hovered);
      });
      pane.addEventListener("focusout",()=>{
        focused=null;
        trace(hovered);
      });
    }
    function markChange(cell,value){
      if(value>0||value<0)cell.classList.add(value>0?"increase":"decline");
    }
    const canShowPeers=page==="sales-growth"||page==="zones"||(page==="activity"&&data.peers?.[0]);
    function overviewCharts(){
      yearlyChannels();
      const grain={daily:"Daily",weekly:"Weekly"}[data.grain]||"Monthly";
      if(data.points||focus==="India TV"){
        monthlyHeatmap(panel(focus+" · "+grain+" FCT",12,"monthly-heat"),data,periods[year]);
      }
    }
    if(data.currentCovered===false && !canShowPeers){
      panel("No current records for "+focus).append(make("p",canView("sales-growth")?
        "Choose another period or open Sales Growth for recorded totals.":"Choose another period."));
      if(page==="overview"){overviewCharts();csv.disabled=exportRows.length<2;}
      return;
    }
    if(!ok && ["opportunities","sales-analysis"].includes(page)){
      panel("Year-on-year comparison unavailable").append(
        make("p","Choose dates with records for "+focus+" in both years."),
        action("Change dates",event=>{
          event.stopPropagation(); // The outside-click handler would immediately close the picker.
          el("openDates").click();
        },"chosen")
      );
      return;
    }
    const clientHead=["Advertiser",focus+" FCT sec.","Prior FCT sec.","All peers (sec)","Top peer","Top peer (sec)"];
    const peersFor=name=>data.peers?.[0]?.buyers.get(name.trim().toLowerCase())||[];
    function clientRow([name,current,previous,peer]){
      const [leader,seconds]=peersFor(name)[0]||[];
      return [name,current,ok?previous:null,peer,leader,seconds];
    }
    function peerChart(title,headers,values,barIndex,description,box=panel(title,12,"peer-chart"),decorate=null){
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
        }
        if(decorate)decorate(tr,r);
      });
    }
    const signedChange=n=>n==null?"—":(n>0?"+":"")+num(n);
    if(page==="activity"||page==="sales-analysis"){
      const current=data.peers[0];
      const base=current.byChannel.get(focus)||new Map();
      const exclusiveToPeer=id=>!base.has(id)&&current.buyers.get(id)?.length===1;
      const stats=channels.map(([name])=>{
        const buyers=current.byChannel.get(name)||new Map();
        const previous=data.peers[1]?.byChannel.get(name)||new Map();
        let shared=0,retained=0,exclusive=0;
        for(const buyer of buyers.keys()){
          if(base.has(buyer))shared++;
          else if(page==="activity" && exclusiveToPeer(buyer))exclusive++;
          if(previous.has(buyer))retained++;
        }
        if(page==="activity"){
          if(unreported.has(name)||unreported.has(focus)){
            return [name,unreported.has(name)?null:buyers.size,null,null,null,null,null];
          }
          return [name,buyers.size,shared,buyers.size-shared,base.size-shared,unreported.size?null:exclusive,ratio(shared,buyers.size)];
        }
        if(!covered.has(name))return [name,completePeriods&&!priorUnreported.has(name)?previous.size:null,
          unreported.has(name)?null:buyers.size,null,null,null,null];
        return [name,previous.size,buyers.size,retained,buyers.size-retained,previous.size-retained,ratio(retained,previous.size)];
      });
      if(page==="activity"){
        const labels=overlapLabels(focus);
        const title="Which channels share advertisers with "+focus+"?";
        const box=panel(title,12,"peer-chart advertiser-comparison");
        const count=base.size?num(base.size)+(base.size===1?" advertiser":" advertisers"):"No advertisers";
        const description=unreported.has(focus)?"Overlap unavailable because "+focus+" has no records.":
          count+" ran ads on "+focus+". "+(unreported.size?"Exclusivity requires records for all selected channels.":labels.note);
        function overlapLinks(tr,row){
          const [channel,total,shared]=row;
          const peer=current.byChannel.get(channel)||new Map();
          const groups=[
            ["Advertisers on "+channel,peer,()=>true],
            ["On both "+channel+" and "+focus,peer,id=>base.has(id)],
            ["On "+channel+" but not on "+focus,peer,id=>!base.has(id)],
            ["On "+focus+" but not on "+channel,base,id=>!peer.has(id)],
            ["Only on "+channel,peer,exclusiveToPeer]
          ];
          for(let i=1;i<row.length;i++){
            const cell=tr.cells[i];
            if(!row[i]){cell.textContent="-";continue;}
            // The percentage opens the same intersection as the shared count.
            const group=i===6?2:i;
            const [title,source,include]=groups[group-1];
            const button=action(cell.firstChild.textContent,()=>{
              const rows=[];
              for(const id of source.keys()){
                if(!include(id))continue;
                const others=current.buyers.get(id).filter(([name])=>name!==channel).map(([name])=>name);
                rows.push([current.names.get(id),unreported.has(channel)?null:peer.get(id)||0,
                  unreported.has(focus)?null:base.get(id)||0,others.join(", ")]);
              }
              rows.sort((a,b)=>b[1]-a[1]||b[2]-a[2]||a[0].localeCompare(b[0]));
              const summary=group===2?num(shared)+" of "+num(total)+" advertisers on "+channel+" ("+pct(row[6])+")":
                num(rows.length)+(rows.length===1?" advertiser":" advertisers");
              showOverlap({title,period:range(year),focus,channel,rows,summary});
            },"report-drill");
            button.title="View advertisers · "+title;
            button.setAttribute("aria-label",title+" · "+button.textContent);
            button.setAttribute("aria-haspopup","dialog");
            cell.firstChild.replaceWith(button);
          }
        }
        peerChart(title,["Channel",labels.total,labels.both,labels.peerOnly,labels.focusOnly,labels.exclusive,labels.percent],
          stats.filter(r=>r[0]!==focus).sort((a,b)=>b[2]-a[2]),2,
          range(year)+" · "+description,box,overlapLinks);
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
        const priorValue=comparable?previous??0:completePeriods?previous:null;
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
    if(page==="overview")overviewCharts();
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
        const caption=make("span",total?label.split(" (")[0].replace(/ (\d{4}) \u2013 (.+) \1$/, "\u2013$2 $1"):label);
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
    function comparisonCards(peers){
      const names=data.impact.peerChannels??[...peers.keys()];
      if(!names.length)return;
      const source=data;
      const query=new URLSearchParams(active);
      query.set("_section","overview");
      const local=new Map();
      const waterfall=panel("",7,"fct-waterfall comparison-card");
      const flow=panel("",5,"buyer-card comparison-card");
      const selected=new Set(active.getAll("channel"));
      const inReport=name=>!selected.size||selected.has(name);
      const options=names.map(name=>[name,name,inReport(name)?"In channel filter":"Other channels"])
        .sort(([a],[b])=>Number(inReport(b))-Number(inReport(a))||a.localeCompare(b));
      const left=waterfall.firstElementChild,right=flow.firstElementChild;
      const fctBody=make("div","","comparison-body"),buyerBody=make("div","","comparison-body");
      waterfall.append(fctBody);
      flow.append(buyerBody);
      const button=make("button","","peer-picker"),caption=make("span");
      button.title="Change channel for both charts";
      button.append(caption);
      left.append(button,make("span","FCT change by advertiser group (seconds)","peer-title"));
      flow.setAttribute("aria-live","polite");
      let request;
      const bodies=[fctBody,buyerBody];
      function message(text){
        for(const body of bodies)body.replaceChildren(make("p",text));
      }
      function setLoading(busy){
        for(const body of bodies){
          body.parentElement.setAttribute("aria-busy",String(busy));
          body.querySelector(".comparison-loader")?.remove();
          // Keep the plots in layout while the new channel loads, including in a subgrid.
          for(const child of body.children)child.inert=busy;
          if(!busy)continue;
          const loader=make("div","","comparison-loader");
          const bars=make("span","","comparison-bars");
          bars.setAttribute("aria-hidden","true");
          for(let i=0;i<5;i++)bars.append(make("i"));
          loader.append(bars,make("span","Updating chart…"));
          body.append(loader);
        }
      }
      async function display(name){
        if(request){
          request.abort();
          request=null;
          setLoading(false);
        }
        caption.textContent=name;
        right.textContent="Advertisers on "+name;
        button.setAttribute("aria-label","Change channel for both charts, currently "+name);
        bindSinglePicker(button,"Comparison channel",()=>options,name,value=>{
          comparisonChannel=value;
          display(value);
        },"Search channels");
        const outside=!inReport(name);
        let peer=outside?local.get(name):peers.get(name);
        if(outside&&!local.has(name)){
          const pending=new AbortController();
          request=pending;
          setLoading(true);
          query.set("channel",name);
          try{
            const report=await get("/api/briefing?"+query,pending.signal);
            if(pending.signal.aborted||source!==data||!waterfall.isConnected)return;
            if(report.revision!==source.revision||report.focus!==name){
              message("The report changed. Refresh to compare channels.");
              return;
            }
            const row=report.channels?.find(r=>r[0]===name);
            if(row&&report.currentCovered){
              const rows=groupTotals(advertiserGroups(report.clients,true));
              peer={previous:row[2]??0,current:row[1]??0,rows,comparable:report.comparable,
                gaps:report.missingDays?.[name]};
            }
            local.set(name,peer);
          }catch(error){
            if(!pending.signal.aborted&&waterfall.isConnected)message("Could not load "+name+". "+error.message);
            return;
          }finally{
            if(request===pending){
              request=null;
              setLoading(false);
            }
          }
        }
        if(!peer||(!outside&&unreported.has(name))){
          message("No current FCT records for "+name+" with these filters.");
          return;
        }
        const {current,previous,rows}=peer;
        const comparable=completePeriods&&(outside?peer.comparable:covered.has(name));
        const counts=Object.fromEntries(rows.map(([group,n])=>[group,n]));
        counts.Active=counts.Retained+counts.Added;
        if(comparable){
          const {plot,summary}=waterfallChart(previous,current,rows);
          fctBody.replaceChildren(plot,summary);
        }else fctBody.replaceChildren(make("p","Prior-year comparison unavailable for this channel."));
        buyerBody.replaceChildren();
        advertiserFlow(buyerBody,counts,comparable?range(year-1):null,range(year));
        const notes=[];
        if(outside)notes.push("Outside the channel filter");
        if((peer.gaps??source.missingDays?.[name])?.some(Boolean))notes.push("Recorded days only");
        if(notes.length)buyerBody.append(make("small",notes.join(" · "),"peer-note"));
      }
      display(names.includes(comparisonChannel)?comparisonChannel:
        names.includes("Aaj Tak")?"Aaj Tak":names.find(inReport)??names[0]);
    }
    function competitorWaterfalls(){
      if(focus!=="India TV"||!data.impact?.peers)return;
      const peers=new Map(channels.filter(([name])=>name!==focus).map(([name,current,previous])=>
        [name,{current:current??0,previous:previous??0,groups:new Map()}]));
      for(const name of active.getAll("channel")){
        if(name!==focus&&!peers.has(name))peers.set(name,null);
      }
      for(const [name,...row] of data.impact.peers)peers.get(name)?.groups.set(row[0],row);
      for(const peer of peers.values()){
        if(peer)peer.rows=["Lapsed","Retained","Added"].map(k=>peer.groups.get(k)??[k,0,0,0,0]);
      }
      comparisonCards(peers);
      if(!ok||!peers.size)return;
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
        const {plot,summary}=waterfallChart(previous,current,peer.rows);
        tile.append(plot,summary);
      }
    }
    function overviewInsight(){
      // A missing group in a covered period is zero. Missing source coverage is unknown.
      const available=cur!=null;
      function comparison(subject,before,current,kind="seconds",context=""){
        const priorValue=ok?before:null;
        const currentValue=available?current:null;
        const gap=kind==="gap", share=kind==="share", count=kind==="count";
        const unit=count?"":" sec";
        function display(value){
          if(value==null)return "Unavailable";
          if(share)return pct(value);
          if(gap)return value===0?"Level":num(Math.abs(value))+(value>0?" ahead":" behind");
          return value===0?(count?"–":"No FCT"):num(value)+unit;
        }
        let difference=null,change="",percent="";
        if(priorValue!=null&&currentValue!=null){
          difference=currentValue-priorValue;
          if(!difference)change="No change";
          else if(share)change=wholeMetric(difference*100," pp",true);
          else{
            change=wholeMetric(difference,unit,true);
            if(!gap)percent=priorValue>0?signedShare(difference/priorValue):"New";
          }
        }
        return {subject,context,prior:display(priorValue),current:display(currentValue),change,percent,
          tone:difference>0?"gain":difference<0?"loss":"neutral"};
      }
      function breakdown(rows){
        let leader,second,gain,loss;
        for(const [name,current,previous] of rows){
          if(!name||name==="Unassigned")continue;
          const c=current??0,p=previous??0;
          if(c>0){
            if(!leader||c>leader.c){
              second=leader;
              leader={name,c,p};
            }else if(!second||c>second.c)second={name,c,p};
          }
          if(!ok)continue;
          const delta=c-p;
          if(delta>(gain?.delta??0))gain={name,c,p,delta};
          if(delta<(loss?.delta??0))loss={name,c,p,delta};
        }
        const options=[];
        function add(row,context){
          if(row&&!options.some(item=>item.subject===row.name)){
            options.push(comparison(row.name,row.p,row.c,"seconds",context));
          }
        }
        add(gain,"Largest gain");
        add(loss,"Largest drop");
        add(leader,"Top by FCT");
        if(second){
          options.push(comparison(leader.name+" + "+second.name,leader.p+second.p,
            leader.c+second.c,"seconds","Current top two"));
        }
        return options.length?options:[{subject:"No named results for these filters."}];
      }

      const matchup=[],selected=active.getAll("channel");
      const pair=["India TV","Aaj Tak"];
      const rival=channels.find(r=>r[0]==="Aaj Tak");
      if(selected.length&&pair.some(name=>!selected.includes(name))){
        matchup.push({subject:"Select both channels in Filters to compare FCT."});
      }else if(focus!=="India TV"||!rival||!available||pair.some(name=>unreported.has(name))){
        matchup.push({subject:"Both channels need records for this period."});
      }else{
        const comparable=ok&&covered.has("Aaj Tak")&&!priorUnreported.has("Aaj Tak");
        const other=rival[1]??0,before=rival[2]??0;
        matchup.push(comparison("India TV’s FCT gap in seconds",comparable?old-before:null,cur-other,"gap"));
        if(comparable&&cur+other>0&&old+before>0){
          matchup.push(comparison("India TV’s share of both channels’ FCT",old/(old+before),cur/(cur+other),"share"));
        }
      }
      const buyers=[comparison("Active advertisers",priorN,groups.Active.length,"count")];
      const bonus=[];
      if(ok){
        let oldBuyerFct=0,newBuyerFct=0;
        for(const [group,n,p,c] of groupTotals(groups)){
          oldBuyerFct+=p;
          newBuyerFct+=c;
          if(n)bonus.push(comparison("FCT from "+num(n)+" "+group.toLowerCase()+
            (n===1?" advertiser":" advertisers"),p,c));
        }
        if(priorN&&groups.Active.length){
          buyers.push(comparison("Average FCT per active advertiser",Math.round(oldBuyerFct/priorN),
            Math.round(newBuyerFct/groups.Active.length)));
        }
      }
      if(now.length>1&&(!ok||prior.length>1)){
        bonus.push(comparison("Total FCT across selected channels",oldTotal,total));
      }
      if(data.points?.length>1){
        const peak=data.points.reduce((best,p)=>p.current>(best?.current??0)?p:best,null);
        if(peak&&(!ok||peak.prior!=null)){
          const label=ok?monthLabel(peak.priorId)+" → "+monthLabel(peak.id):monthLabel(peak.id);
          bonus.push(comparison("Current peak · "+label,peak.prior,peak.current));
        }
      }
      const fctTitle=ok&&prev!=null&&frac!=null?
        "Share of selected FCT · "+pct(prev)+" → "+pct(frac):"Total FCT seconds";
      const topics=[
        [focus+" FCT",[comparison(fctTitle,old,cur)],"screen","insight-fct"],
        ["Agency",breakdown(data.impact?.master_agency??[]),"agency","insight-agency"],
        ["Zone",breakdown(zones),"pin","insight-zone"],
        ["Advertiser",breakdown(clients),"people","insight-advertiser"],
        ["Brand",breakdown(data.impact?.brand??[]),"tag","insight-brand"],
        ["India TV vs Aaj Tak",matchup,"rank","insight-matchup"],
        ["Category",breakdown(data.impact?.category??[]),"layers","insight-category"],
        ["Advertiser base",buyers,"trend","insight-buyers"]
      ];
      if(bonus.length)topics.push(["Also worth noting",bonus,"target","insight-extra"]);
      const bar=make("section","","overview-insight");
      bar.setAttribute("aria-label","AI Insights");
      const head=make("div","","insight-head");
      const dates=make("div","","insight-range");
      dates.append(make("strong",focus),make("span",ok?"Prior · "+compactPeriod(range(year-1)):"Prior unavailable"),
        make("b","→"),make("span","Current · "+compactPeriod(range(year))));
      if(Object.keys(data.missingDays??{}).length)dates.append(make("small","Recorded days only"));
      head.append(make("b","AI Insights","insight-title"),dates);
      bar.title="Calculated from filtered dashboard data using preset rules.";
      const list=make("ol","","insight-list");
      list.setAttribute("aria-live","polite");
      const choices=insightSelections.get(data)??[];
      function point(title,options,icon,cls){
        const item=make("li","",cls);
        // Stack variants in the same grid area so Shuffle leaves the charts in place.
        for(const {subject,context,prior,current,change,percent,tone} of options){
          const line=make("div","","insight-finding");
          const heading=make("div","","insight-heading");
          const label=make("strong",title,"insight-label");
          label.prepend(outlineIcon(icon));
          heading.append(label);
          if(change){
            const badge=make("b",change,"insight-value "+tone);
            if(percent)badge.append(make("span",percent));
            heading.append(badge);
          }
          const name=make("div",subject,"insight-subject");
          if(context)name.prepend(make("small",context+" · "));
          line.append(heading,name);
          if(prior!=null){
            const values=make("div","","insight-detail");
            for(const [period,value] of [["Prior",prior],["Current",current]]){
              const side=make("span",period+" ");
              side.append(make("strong",value));
              values.append(side);
            }
            line.append(values);
          }
          item.append(line);
        }
        list.append(item);
        return index=>{
          for(const line of item.children)line.setAttribute("aria-hidden",String(line!==item.children[index]));
        };
      }
      const items=topics.map(topic=>point(...topic));
      function show(shuffle){
        items.forEach((display,i)=>{
          const options=topics[i][1];
          if(shuffle||choices[i]==null){
            let available=[...options.keys()];
            // Brands can have the same name and figures as their advertiser.
            if(topics[i][3]==="insight-brand"){
              const buyer=topics[3][1][choices[3]];
              const distinct=available.filter(j=>options[j].change!==buyer.change||
                options[j].subject.replace(/\s/g,"")!==buyer.subject.replace(/\s/g,""));
              if(distinct.length)available=distinct;
            }
            if(available.length>1)available=available.filter(j=>j!==choices[i]);
            choices[i]=available[Math.floor(Math.random()*available.length)];
          }
          display(choices[i]);
        });
        insightSelections.set(data,choices);
      }
      show(false);
      if(topics.some(([,options])=>options.length>1)){
        const growth=action("Shuffle",()=>{
          show(true);
          for(const effect of growth.getAnimations({subtree:true})){
            if(effect.animationName==="insight-rise")effect.currentTime=0;
          }
        },"insight-growth");
        growth.setAttribute("aria-label","Shuffle insights");
        growth.title="Shuffle insights for these filters";
        head.append(growth);
      }
      bar.append(head,list);
      return bar;
    }
    function leaderGap(){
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
        const benchmarkName=earlier&&earlier.names!==names?earlier.names+" → "+names:names;
        exportRows.push([focus,"Top peer FCT",benchmarkName,earlier?.best,best,earlier?best-earlier.best:null],
          [focus,"Margin vs top peer",benchmarkName,earlier?.margin,margin,earlier?margin-earlier.margin:null]);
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
    }
    function overviewKpis(){
      const strip=make("div","","yr-strip");
      function kpi(icon,title,value,before,difference,format=signedChange){
        const item=make("div");
        const label=make("b",title,"kpi-label");
        label.prepend(outlineIcon(icon));
        item.append(label,make("strong",value));
        strip.append(item);
        if(!ok)return;
        const note=make("div",before+" prior");
        if(difference!=null){
          const change=make("b",format(difference));
          markChange(change,difference);
          note.append(" · ",change);
        }
        item.append(note);
      }
      const rankNow=ranks.get(cur),rankBefore=oldRanks.get(old);
      kpi("screen",focus+" FCT",num(cur)+" sec",num(old),growth,signedShare);
      kpi("share","FCT share",pct(frac),pct(prev),prev!=null&&frac!=null?(frac-prev)*100:null,x=>wholeMetric(x," pp",true));
      const perHour=share=>share==null?null:Math.round(3600*share);
      const duration=seconds=>seconds==null?"\u2014":Math.floor(seconds/60)+" min "+String(seconds%60).padStart(2,"0")+" sec";
      const currentTime=perHour(frac),priorTime=perHour(prev);
      kpi("timer","FCT per hour",duration(currentTime),duration(priorTime),
        currentTime==null||priorTime==null?null:currentTime-priorTime,
        seconds=>(seconds<0?"\u2212":seconds>0?"+":"")+duration(Math.abs(seconds)));
      strip.lastElementChild.title=focus+" FCT per 60 minutes of selected channels\u2019 combined FCT";
      kpi("people","Active advertisers",num(groups.Active.length),num(priorN),ok?groups.Active.length-priorN:null);
      kpi("rank","Channel rank",rankNow?rankNow+" of "+now.length:"—",rankBefore?"#"+rankBefore:"—",
        rankBefore&&rankNow?rankBefore-rankNow:null,x=>signedChange(x)+(Math.abs(x)===1?" place":" places"));
      reportInsights.overview(strip,{focus,cur,old,frac,prev,active:groups.Active.length,
        priorActive:ok?priorN:null,count:now.length,rankNow,rankBefore:ok?rankBefore:null,
        current:range(year),prior:ok?range(year-1):null,gaps:data.missingDays?.[focus]?.some(Boolean)});
      cards.prepend(strip,overviewInsight());
    }
    function zoneSummary(){
      const z=panel(focus+" · Zone FCT (sec)",6,"zone-summary");
      const zoneTitle=make("div","","fct-title");
      zoneTitle.append(z.firstElementChild);
      link(zoneTitle,"Compare zones","zones");
      z.append(zoneTitle);
      if(selectedZones.length){
        const reset=action("↻",()=>clearReportFilter("zone"),"zone-reset");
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
        exportRows.push([focus,"Zone",name,ok?previous:null,current,ok?current-previous:null]);
        const change=ok&&previous>0?(current-previous)/previous:null;
        const tile=action("",()=>{
          const values=name==="Other"?zones.map(([zone])=>zone).filter(zone=>bucket(zone)==="Other"):[name];
          drill(canView("activity")?"activity":"zones",{zone:values.length?values:["Unassigned"]});
        },"zone-line");
        tile.disabled=!canView("activity")&&!canView("zones");
        const hint=tile.disabled?"":canView("activity")?"View advertisers in ":"Compare ";
        tile.dataset.seconds=String(current);
        tile.append(make("b",name),make("span",ok?displayMetric(previous):"—"),make("b",displayMetric(current)),
          zoneChange(change,ok?current-previous:null));
        tile.title=hint+name+" · "+(ok?"Change: "+(current>previous?"+":"")+num(current-previous)+" sec":"Prior period unavailable");
        tile.setAttribute("aria-label",hint+name+" · Prior "+num(ok?previous:null)+" · Current "+num(current)+" FCT seconds · YoY "+pct(change));
        grid.append(tile);
      }
      const footer=make("div","","zone-line zone-total");
      exportRows.push([focus,"Zone total","Total",old,cur,delta]);
      footer.append(make("b","Total"),make("span",displayMetric(old)),make("b",displayMetric(cur)),zoneChange(growth,delta));
      grid.append(footer);
      z.append(grid);
    }
    if(page==="zones"){
      const [current,previous]=data.zoneReports??[];
      if(!current){
        panel("Zone comparison unavailable").append(make("p","Choose a period with complete data."));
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
      channelMatrix("Zone",names,areas,totals,previous);
      return;
    }
    function channelMatrix(dimension,names,areas,totals,previous){
      const z=panel("FCT seconds by channel",12,"brief-zone-matrix agency-matrix");
      const tools=zoneToolbar(z);
      const key=make("div","","zone-key");
      key.append(make("b","Current · "+range(year)),make("b",previous?"Prior · "+range(year-1):"Prior unavailable"),
        make("span","Highest FCT in row"));
      if(previous)key.append(make("small","YoY change (%)"));
      if(canView("activity"))key.append(make("small","Select a name or value to see advertisers.","drill-hint"));
      z.append(key);
      const wrap=make("div","","brief-table"), matrix=make("table");
      matrix.setAttribute("aria-label","FCT seconds by "+dimension.toLowerCase()+" and channel");
      const headers=[dimension,...names,"Total"];
      const totalComparable=previous && names.every(name=>covered.has(name));
      const head=matrix.createTHead().insertRow();
      const body=matrix.createTBody();
      const csvHeader=[dimension,"Channel",range(year)+" FCT sec.",previous?range(year-1)+" FCT sec.":"Prior unavailable","YoY","Leader"];
      const field=matrixFields.get(page)||"zone";
      function matrixRow(area,cells,footer=false,exportOnly=false){
        const tr=exportOnly?null:make("tr"),records=[];
        if(tr){
          const rowLabel=make("th");
          rowLabel.append(footer?area:drillName(area,"activity",{[field]:area}));
          rowLabel.scope="row";
          tr.append(rowLabel);
        }
        const max=Math.max(...cells.map(c=>c[0]));
        // Compute YoY from the combined seconds. Only channels compete for the lead.
        const sum=cells.reduce(([cur,prev],[v,b])=>[cur+v,prev+b],[0,0]);
        [...cells,sum].forEach(([value,base],i)=>{
          const isTotal=i===names.length;
          const comparable=isTotal?totalComparable:previous&&covered.has(names[i]);
          const priorValue=previous && (isTotal||!priorUnreported.has(names[i]))?base:null;
          const currentValue=!isTotal&&unreported.has(names[i])?null:value;
          const yoy=comparable?ratio(currentValue-priorValue,priorValue):null;
          const leader=!isTotal&&value>0&&value===max;
          const isNew=breakdown&&comparable&&priorValue===0&&currentValue>0;
          if(exportOnly||footer)records.push([area,headers[i+1],currentValue,priorValue,
            isNew?"New":csvPct(yoy),leader?"Yes":""]);
          if(exportOnly)return;
          const cell=make("td","",leader?"zone-leader":"");
          const currentFct=zoneValue("Current",currentValue);
          const linked=!footer&&!isTotal&&canView("activity")&&(currentValue||priorValue);
          const pair=linked?action("",()=>drill("activity",{[field]:area,channel:names[i]}),"report-figure"):make("div");
          if(linked){
            pair.title="View advertisers · "+(area||"Unassigned")+" · "+names[i];
            pair.setAttribute("aria-label",pair.title+" · Current "+num(currentValue)+" sec"+(previous?" · Prior "+num(priorValue)+" sec":""));
          }
          pair.append(currentFct);
          if(previous){
            pair.classList.add("zone-comparison");
            const priorFct=zoneValue("Prior",priorValue);
            const change=make("span",isNew?"New":signedShare(yoy),"zone-yoy");
            markChange(change,yoy);
            change.title=!comparable?"Incomplete channel coverage for these periods":
              isNew?"Current FCT with no FCT in the prior period":
              yoy==null?"YoY requires positive prior FCT":"Year-on-year change in FCT";
            pair.append(priorFct,change);
          }
          cell.append(pair);
          tr.append(cell);
        });
        return {tr,records};
      }
      const rows=Array.from(areas,([label,cells])=>({
        label,key:(label||"Unassigned").toLowerCase(),cells,currentTotal:cells.reduce((sum,c)=>sum+c[0],0)
      }));
      let restoreCount=restoring?.scrolls[0]?.[2]||0;
      let insightsReady=false;
      matrixHeader(head,headers,tools,rows,(visible,filtered,reorder)=>{
        const sums=filtered?names.map(()=>[0,0]):totals;
        exportRows=[csvHeader];
        const count=visible.length;
        if(filtered)for(const row of visible){
          row.cells.forEach(([value,base],i)=>{
            sums[i][0]+=value;
            sums[i][1]+=base;
          });
        }
        if(!reorder||!insightsReady){
          reportInsights.matrix(z,dimension,names,visible,sums,totalComparable,filtered);
          insightsReady=true;
        }
        let footer;
        wrap.onscroll=null;
        generateRows=null;
        if(count){
          const total=matrixRow("Total",sums,true);
          footer=total.tr;
          if(filtered)footer.cells[0].textContent="Total ("+count+")";
          generateRows=function*(){
            for(const row of visible)yield* matrixRow(row.label,row.cells,false,true).records;
            yield* total.records;
          };
        }else{
          footer=make("tr");
          const empty=make("th");
          empty.scope="row";
          const status=make("span","No matches");
          status.setAttribute("role","status");
          empty.append(status);
          footer.append(empty);
          footer.insertCell().colSpan=headers.length-1;
        }
        body.replaceChildren(footer);
        csv.disabled=!count;
        wrap.scrollTop=0;
        const batch=Math.max(20,Math.min(150,Math.floor(1200/headers.length)));
        let shown=0;
        function append(size){
          const slice=visible.slice(shown,shown+size);
          footer.before(...slice.map(row=>matrixRow(row.label,row.cells).tr));
          shown+=slice.length;
          if(shown>=count)wrap.onscroll=null;
        }
        wrap.onscroll=()=>{
          if(wrap.scrollTop+wrap.clientHeight>=wrap.scrollHeight-350)append(batch);
        };
        append(Math.max(batch,restoreCount));
        restoreCount=0;
      });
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
      const counts=Object.fromEntries(Object.entries(groups).map(([name,rows])=>[name,rows.length]));
      advertiserFlow(buyers,counts,ok?range(year-1):null,range(year),group=>selectAdvertisers(group));
      if(page==="overview"){
        competitorWaterfalls();
        overviewKpis();
      }
    }
    if(page==="overview/extra"){
      exportRows=[["Channel","Breakdown","Name",ok?range(year-1)+" (sec)":"Prior unavailable",range(year)+" (sec)","Change (sec)"]];
      zoneSummary();
      leaderGap();
      if(focus==="India TV"){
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
            for(const r of items)exportRows.push([focus,title+" · "+group,r.name,r.prior,r.current,ok?r.current-r.prior:null]);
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
              const label=make("th");
              label.append(drillName(name,kind==="advertiser"?"overview/brand":"activity",{[kind]:name}));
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
            const restoreRows=restoring?.scrolls[Array.from(cards.querySelectorAll(reportScrolls)).indexOf(viewport)]?.[2]||0;
            while(shown<limit && shown<restoreRows)appendBatch();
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
      selectAdvertisers=advertiserList({clients,focus,names,peers:data.peers,covered,unreported,priorUnreported,resetResults,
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
          comparisonTable.append(make("p",leads?num(leads)+" shortlisted "+(leads===1?"advertiser":"advertisers")+
            " across selected channels.":"No shortlisted advertisers for these filters."));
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
