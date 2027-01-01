// Briefing and original reports share filters, confirmation dialogs and CSV export.
(() => {
  const cards = el("briefCards"), scope = el("briefScope");
  const nav = document.querySelector(".workspace-nav");
  let v4Tab="zones";
  const titles = {v4:"Data tables V4",testing:"Testing",
    overview:"Performance overview", "overview/extra":"Extra", zones:"Zone performance",
    "activity/summary":"Advertisers by channel", activity:"Advertiser FCT (Seconds)", opportunities:"Sales opportunities",
    "sales-analysis":"Advertiser movement", "sales-growth":"Sales growth"
  };
  const make = (tag, text="", cls="") => node(tag,text,cls);
  const outlinePaths={
    forecast:"M3 3v18h18M6 15l5-6 4 4 6-9M16 4h5v5",
    flask:"M9 3h6M10 3v6L4 19q-1 2 2 2h12q3 0 2-2L14 9V3M8 13h8",
    layers:"M12 3 2 8l10 5 10-5ZM2 12l10 5 10-5M2 16l10 5 10-5",
    search:"M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0Zm-2 5 6 6",
    close:"M6 6l12 12M18 6 6 18",
    expand:"M14 4h6v6M20 4l-6.5 6.5M10 20H4v-6M4 20l6.5-6.5",
    collapse:"M20 10h-6V4M14 10l6-6M4 14h6v6M10 14l-6 6",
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
  if(viewButtons.some(b=>!b.hidden && (b.dataset.view.startsWith("overview") || ["zones","activity","predictions"].includes(b.dataset.view))))nav.prepend(make("small","Performance"));
  if(["opportunities","sales-analysis","sales-growth"].some(canView))nav.querySelector('[data-view="opportunities"]').before(make("small","Sales"));
  nav.querySelector('[data-view="shortlist"]').hidden=true;
  nav.querySelector('[data-view="yearly"]').hidden=true;
  const library=el("reportLibrary"), bar=el("libraryBar");
  const libraryButton=nav.querySelector('[data-view="data-tables"]');
  const matrixFields=new Map([["overview/agency/master","master_agency"],["overview/agency/sister","sister_agency"],["overview/brand","brand"]]);
  const predictionViews=viewButtons.map(b=>b.dataset.view).filter(id=>reportSection(id)==="predictions");
  for(const id of [...matrixFields.keys(),...predictionViews])titles[id]=viewButtons.find(b=>b.dataset.view===id).textContent.trim();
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
  function setExpanded({toggle,menu},expanded){
    menu.hidden=!expanded;
    toggle.setAttribute("aria-expanded",String(expanded));
  }
  function expandCategory(group){
    // Performance sections stay independent in the sidebar. Compact menus
    // share the same popup position, so only one can be visible there.
    for(const [name,category] of categories){
      const expanded=category.independent && !compactNav.matches ? category.sidebarOpen : name===group;
      setExpanded(category,expanded);
    }
  }
  function registerCategory(group,toggle,menu,independent=false){
    const category={menu,toggle,independent,sidebarOpen:true};
    categories.set(group,category);
    toggle.onclick=()=>{
      if(independent && !compactNav.matches){
        category.sidebarOpen=!category.sidebarOpen;
        setExpanded(category,category.sidebarOpen);
      }else{
        expandCategory(menu.hidden?group:null);
      }
      if(!menu.hidden&&!compactNav.matches)menu.scrollIntoView({block:"nearest"});
    };
    menu.addEventListener("click",()=>{
      if(compactNav.matches){
        expandCategory(null);
        toggle.focus({preventScroll:true});
      }
    });
  }
  const performanceGroups=new Map();
  for(const toggle of nav.querySelectorAll(".overview-child[aria-expanded]")){
    const menu=el(toggle.getAttribute("aria-controls"));
    const destinations=menu.querySelectorAll("[data-view]:not([hidden])");
    if(!destinations.length)continue;
    toggle.hidden=false;
    registerCategory(menu.id,toggle,menu,true);
    for(const tab of destinations)performanceGroups.set(tab.dataset.view,menu.id);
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
    const group=tableKey?tableRoutes.get(tableKey)?.group:performanceGroups.get(view);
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
    const toggle=nav.querySelector(compactNav.matches?'[data-table-group][aria-expanded=true]':'[data-table-group]:not(.overview-child)[aria-expanded=true]');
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
  const overviewViews=new Set(["overview","overview/extra"]);
  const performanceViews=new Set([...overviewViews,"activity","activity/summary","zones","testing",...predictionViews,...matrixFields.keys()]);
  const preview=previewReports.length?window.createMatrixPreview(cards,previewReports,titles,preference,savePreference):null;
  const matrixLayout=window.createMatrixLayout(cards,outlineIcon,accountName);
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
  // Pin the comparison key above data coverage only on taller sidebars.
  const pinChannels=matchMedia("(min-width: 851px) and (min-height: 820px)");
  function placeChannels(){
    if(pinChannels.matches)nav.after(other);
    else nav.append(other);
  }
  pinChannels.addEventListener("change",placeChannels);
  placeChannels();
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
  // The same controls follow the table from its title row to the page header.
  const scroller=el("briefing").parentElement;
  const matrixTools=make("div","","matrix-controls");
  matrixTools.id="matrixTools";
  matrixTools.setAttribute("role","group");
  matrixTools.setAttribute("aria-label","FCT table controls");
  const headerBar=filterHeader.parentElement;
  const laptop=matchMedia("(min-width:851px) and (max-width:1699px)");
  let toolRow=null,toolsPinned=false;
  function moveTools(parent,before=null){
    if(matrixTools.parentElement===parent)return;
    if(parent.moveBefore && matrixTools.isConnected){
      parent.moveBefore(matrixTools,before);
    }else{
      const focused=matrixTools.contains(document.activeElement)?document.activeElement:null;
      parent.insertBefore(matrixTools,before);
      focused?.focus({preventScroll:true});
    }
  }
  function pinTools(pinned,height){
    if(pinned===toolsPinned)return;
    const atEnd=pinned && scroller.scrollHeight-scroller.clientHeight-scroller.scrollTop<=2;
    // Preserve scroll geometry while the tools are away, including on phones
    // where the title and controls can wrap onto separate lines.
    toolRow.style.minHeight=pinned?height+"px":"";
    toolsPinned=pinned;
    placeMatrixTools();
    // An End key jump can pin a second toolbar line and shorten the viewport.
    // Fit the last rows before preserving the new bottom edge.
    if(atEnd){
      const matrix=readingTable();
      if(matrix)fitMatrixEnd(matrix);
      scroller.scrollTop=scroller.scrollHeight;
    }
  }
  const toolVisibility=new IntersectionObserver(entries=>{
    const entry=entries.at(-1);
    if(entry.target!==toolRow || !entry.rootBounds)return;
    pinTools(scroller.scrollTop>0 && !entry.isIntersecting &&
      entry.boundingClientRect.bottom<=entry.rootBounds.top,entry.boundingClientRect.height);
  },{root:scroller});
  // A fast return can reach the top a frame before the observer delivers.
  scroller.addEventListener("scroll",()=>{
    if(toolsPinned && scroller.scrollTop<=0)pinTools(false);
  },{passive:true});
  function clearMatrixTools(){
    toolVisibility.disconnect();
    matrixLayout.clear();
    toolRow=null;
    toolsPinned=false;
    matrixTools.replaceChildren();
    matrixTools.remove();
  }
  function placeMatrixTools(){
    if(!toolRow)return;
    const testing=view==="testing";
    if(!toolsPinned){
      matrixTools.classList.remove("compact");
      moveTools(toolRow);
      return;
    }
    const dense=laptop.matches;
    const pending=el("applyFilters").classList.contains("pending");
    // Testing adds a table selector. Advertiser FCT has a separate Compare action.
    const available=headerBar.clientWidth-(pending?(dense?40:150):0);
    const baseWidth=dense?(innerWidth<1250?925:1100):1560;
    const rowWidth=baseWidth-(testing?0:dense?140:170)+(detailButton.hidden?0:dense?120:210);
    // Allow for the hamburger and account menu when the sidebar is closed.
    const required=rowWidth+(document.body.classList.contains("rail-closed")?95:0);
    const inline=available>=required;
    // Reserve space for the full Advertiser FCT (Seconds) heading when pinned.
    const titleRoom=view==="activity"?350:210;
    matrixTools.classList.toggle("compact",inline && (dense || available<required+titleRoom));
    moveTools(inline?filterHeader:filterSiteHeader,inline?detailButton:null);
  }
  const toolSize=new ResizeObserver(placeMatrixTools);
  headerBar.addEventListener("tablelayout",()=>{
    placeMatrixTools();
    const matrix=readingTable();
    if(matrix)fitMatrixEnd(matrix);
  });
  toolSize.observe(headerBar);
  toolSize.observe(el("applyFilters"));
  laptop.addEventListener("change",placeMatrixTools);
  window.syncBriefingMode=(mode,tab)=>{
    const old=mode==="old";
    if(old)clearMatrixTools();
    document.body.classList.toggle("old-report",old);
    el("briefing").hidden=old;
    csv.hidden=old;
    const route=tableRoutes.get(tableKey);
    const group=route?.group;
    const parent=route?.parent;
    const detailKey=view==="activity"?"overlap":view==="opportunities"?"shortlist":null;
    detailButton.hidden=!parent && (old || !detailKey);
    detailButton.textContent=parent?"← "+(parent==="activity"?"Advertisers":"Opportunities"):tableRoutes.get(detailKey)?.label||"";
    if(!parent && detailKey==="overlap"){
      const [verb,...target]=detailButton.textContent.split(" ");
      detailButton.replaceChildren(verb,make("span"," "+target.join(" "),"compare-target"));
    }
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
    if(!filterControls.hidden && !filterHeader.contains(e.target) &&
       !activityPicker.contains(e.target) && !e.target.closest("dialog")) toggleFilters(false);
  });
  el("openDates").addEventListener("click",()=>{filterControls.hidden=true;filters.setAttribute("aria-expanded","false");});
  let data, key, list="All", target=25, seconds=6000, exportRows=[], generateRows;
  const scopeFields=["zone","master_agency","sister_agency","category","advertiser","brand","channel"];
  function drill(id,filters,advertiser){
    const button=viewButtons.find(b=>b.dataset.view===id);
    if(button && !button.hidden)selectReportView(button,true,"",{filters,label:titles[view],advertiser});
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
  function readingTable(){
    return cards.querySelector(".named-matrix,.page-matrix .advertiser-results table");
  }
  const reportScrolls=".brief-zone-matrix .brief-table,.advertiser-results .brief-table,.advertiser-counts .brief-table,.impact-scroll,.ym-scroll";
  function savedOrder(selector){
    const th=cards.querySelector(selector+" th[aria-sort]");
    if(th)return {column:th.cellIndex,direction:th.getAttribute("aria-sort")==="ascending"?1:-1};
  }
  window.captureReport=()=>{
    if(reportMode || !performanceViews.has(view) || cards.dataset.page!==view)return;
    const sorted=cards.querySelector(".agency-matrix th[aria-sort]");
    const search=matrixTools.querySelector(".agency-find");
    const selected=cards.querySelector(".advertiser-list")?.dataset;
    const impact=cards.querySelector(".buyer-impact")?.dataset;
    const matrix=readingTable();
    const matrixTop=matrix && matrix.getBoundingClientRect().top-scroller.getBoundingClientRect().top;
    return {page:view,top:scroller.scrollTop,left:scroller.scrollLeft,channel:selected?.channel,group:selected?.group,
      matrixTop:matrixTop<0?matrixTop:null,
      impactChannel:impact?.channel,impactField:impact?.field,impactExpanded:impact?.expanded,
      comparisonChannels:Array.from(cards.querySelectorAll(".comparison-grid .fct-waterfall"),card=>card.dataset.channel),
      countOrder:savedOrder(".advertiser-counts"),buyerOrder:savedOrder(".advertiser-results"),
      buyerSearch:matrixTools.querySelector(".buyer-search")?.value,periodView:cards.querySelector("[data-period-view]")?.dataset.periodView,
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
    const overlap=section==="overview/extra"&&!prior;
    const byStation=overlap||section==="activity"||section==="sales-analysis";
    const rankPeers=!byStation||overlap;
    const buyers=new Map(),byChannel=new Map(),names=new Map();
    function add(channel,id,seconds){
      if(!byChannel.has(channel))byChannel.set(channel,new Map());
      byChannel.get(channel).set(id,seconds);
    }
    if(report.channelFct){
      for(const [id,channel,now,before] of report.channelFct){
        const seconds=prior?before:now;
        if(seconds>0)add(channel,id,seconds);
      }
      return {buyers,byChannel,names};
    }
    for(const {name,by_channel} of report.clients){
      const id=name.trim().toLowerCase();
      if(overlap)names.set(id,name);
      const peers=rankPeers?[]:null;
      for(const [channel,seconds] of Object.entries(by_channel)){
        if(!(seconds>0))continue;
        if(byStation)add(channel,id,seconds);
        if(peers && channel!==focus)peers.push([channel,seconds]);
      }
      if(!peers)continue;
      peers.sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0]));
      buyers.set(id,peers);
    }
    return {buyers,byChannel,names};
  }
  const scrollToggle=el("overviewScroll");
  const scrollKey="adex.free-scroll:"+accountName;
  let freeScroll=preference(scrollKey)!=="0";
  function syncScrollMode(){
    const snap=scroller.classList.contains("overview-pages") && !freeScroll;
    scrollToggle.setAttribute("aria-pressed",String(freeScroll));
    scrollToggle.querySelector("span").textContent=freeScroll?"Free scroll on · Lock to sections":"Scroll lock on · Enable free scroll";
    scroller.classList.toggle("section-scroll",snap);
    wheelUntil=0;
    if(snap)scroller.addEventListener("wheel",pageWheel,{passive:false});
    else scroller.removeEventListener("wheel",pageWheel);
  }
  scrollToggle.addEventListener("click",()=>{
    freeScroll=!freeScroll;
    savePreference(scrollKey,freeScroll?"1":"0");
    syncScrollMode();
  });
  // Small mouse-wheel steps can bounce back to the same mandatory snap point.
  // Keep nested lists, zoom, horizontal gestures and tall sections native.
  let wheelUntil=0;
  function pageWheel(event){
    if(event.defaultPrevented || !event.cancelable || event.ctrlKey || event.shiftKey ||
       el("briefing").hidden || Math.abs(event.deltaX)>=Math.abs(event.deltaY))return;
    const direction=Math.sign(event.deltaY);
    for(let node=event.target;node && node!==scroller;node=node.parentElement){
      if(node.scrollHeight>node.clientHeight+1 && /auto|scroll/.test(getComputedStyle(node).overflowY) &&
         (direction>0 ? node.scrollTop+node.clientHeight<node.scrollHeight-1 : node.scrollTop>1))return;
    }
    const now=performance.now();
    if(now<wheelUntil){event.preventDefault();return;}
    if(!event.deltaMode && Math.abs(event.deltaY)<40)return;
    const start=scroller.getBoundingClientRect().top+8;
    const stops=[];
    for(const section of cards.children){
      const style=getComputedStyle(section);
      if(style.scrollSnapAlign==="none")continue;
      const rect=section.getBoundingClientRect();
      const offset=rect.top-start+scroller.scrollTop;
      stops.push(Math.max(0,offset-parseFloat(style.scrollMarginTop)));
      const end=offset+rect.height-scroller.clientHeight+16;
      if(end>stops.at(-1)+2)stops.push(end);
    }
    if(direction<0)stops.reverse();
    const top=stops.find(pos=>(pos-scroller.scrollTop)*direction>2);
    if(top==null || Math.abs(top-scroller.scrollTop)>scroller.clientHeight+2)return;
    event.preventDefault();
    wheelUntil=now+400;
    scroller.scrollTo({top,behavior:matchMedia("(prefers-reduced-motion: reduce)").matches?"instant":"smooth"});
  }
  // Use the scrollport below the header, including when zoom or the sidebar
  // changes its size. Narrow layouts keep continuous document scrolling.
  function fitReport(){
    const chart=cards.querySelector(".yr-strip + :is(.ym,.year-ranks)");
    const height=scroller.clientHeight;
    const paged=!!chart && cards.dataset.page==="overview" && cards.clientWidth>=1000 && height>=550 &&
      !cards.querySelector(":scope > .fct-waterfall, :scope > .buyer-card") && CSS.supports("grid-template-rows","subgrid");
    if(paged!==scroller.classList.contains("overview-pages")){
      scroller.classList.toggle("overview-pages",paged);
      syncScrollMode();
    }
    if(chart || toolRow)cards.style.setProperty("--page-height",height+"px");
    if(!chart)return;
    // Anchor the heatmap scroll stop at the independent insight above it.
    const heat=cards.querySelector(".monthly-heat");
    const insight=heat?.previousElementSibling;
    if(heat && insight?.dataset.insight==="heatmap"){
      const offset=heat.getBoundingClientRect().top-insight.getBoundingClientRect().top;
      heat.style.setProperty("--heat-start",offset+"px");
    }
    const top=chart.getBoundingClientRect().top-scroller.getBoundingClientRect().top+scroller.scrollTop;
    chart.style.setProperty("--rank-start",Math.max(0,top-8)+"px");
    chart.style.setProperty("--rank-space",Math.max(0,Math.floor(height-top-(paged?8:12)))+"px");
  }
  // Share the last screen's spare pixels among its complete rows. A spacer
  // after the table would pull the sticky total away from the bottom edge.
  const fittedRows=new WeakMap();
  function fitMatrixEnd(table){
    const panel=table.closest(".page-matrix");
    const groups=panel.querySelector(".advertiser-groups");
    const toolbar=groups?.offsetHeight||0;
    if(groups)panel.style.setProperty("--group-height",toolbar+"px");
    // The virtual grid uses fixed heights to map scroll offsets to row indices.
    if(table.classList.contains("wide-buyers"))return;
    const height=scroller.clientHeight;
    const previous=fittedRows.get(table);
    if(previous){
      if(previous.width===table.offsetWidth && previous.height===height &&
         previous.toolbar===toolbar && previous.period===panel.dataset.periodView &&
         previous.last===table.tBodies[0].lastElementChild && previous.total===table.offsetHeight)return;
      for(const row of previous.rows)row.style.height="";
      fittedRows.delete(table);
    }
    if(table.offsetHeight+toolbar<=height)return;
    const bottom=panel.getBoundingClientRect().bottom;
    const padding=parseFloat(getComputedStyle(el("briefing")).paddingBottom);
    // Include the pinned header's inset and the gap before the first data row.
    const headerTop=parseFloat(getComputedStyle(table.tHead).top) || toolbar;
    const rowGap=parseFloat(getComputedStyle(table).borderSpacing.split(" ").pop()) || 0;
    const start=bottom+padding-height+headerTop+table.tHead.getBoundingClientRect().height+rowGap;
    const last=table.tBodies[0].lastElementChild;
    const rows=[],sizes=[];
    let spare=0;
    // Agency and Brand put Total inside tbody. Advertiser uses tfoot.
    for(let row=table.tFoot?last:last?.previousElementSibling;row;row=row.previousElementSibling){
      const rect=row.getBoundingClientRect();
      if(rect.top<start)break;
      spare=rect.top-start;
      rows.push(row);
      sizes.push(rect.height);
    }
    if(!rows.length || spare<0.5)return;
    const extra=spare/rows.length;
    rows.forEach((row,i)=>{row.style.height=(sizes[i]+extra)+"px";});
    fittedRows.set(table,{rows,last,height,toolbar,period:panel.dataset.periodView,
      width:table.offsetWidth,total:table.offsetHeight});
  }
  const reportSize=new ResizeObserver(entries=>{
    for(const {target} of entries){
      if(target.matches(".report-story"))reportInsights.fit(target);
    }
    const table=readingTable();
    if(table){
      scroller.onscroll?.();
      fitMatrixEnd(table);
    }
    fitReport();
  });
  window.adexBriefing=async()=>{
    if(activityPicker.matches(".matrix-menu:popover-open"))activityPicker.hidePopover();
    const previousTop=cards.dataset.page===view?scroller.scrollTop:0;
    filterControls.hidden=true;
    filters.setAttribute("aria-expanded","false");
    const source=view==="testing"?preview.report:view;
    const breakdown=matrixFields.get(source);
    const scopeParams=new URLSearchParams(active);
    const section=reportSection(source);
    scopeParams.set("_section",section);
    const salesForecast=section==="predictions" && window.salesForecast.query(scopeParams,view);
    if(breakdown)scopeParams.set("breakdown",breakdown);
    const params=scopeParams.toString();
    const overview=view==="overview";
    const cached=data && key===params && dateCoverageKey!==undefined && revision===data.revision && availableDateMonths!==undefined?data:null;
    const fourthTab=view==="v4"?v4Tab:null;
    const needsZones=source==="zones"||fourthTab==="zones";
    const needsMonthly=fourthTab==="months";
    const peerPeriods=section==="sales-analysis"||section==="activity"||fourthTab==="movement"?2:
      fourthTab==="shortlist"||view==="opportunities"||view==="overview/extra"?1:0;
    if(cached && (!needsZones||cached.zoneReports||cached.channelFct) && (!needsMonthly||cached.points||cached.v4Months) && (!peerPeriods||cached.peers?.length>=peerPeriods)) {
      paint(previousTop); return;
    }
    const title=tableRoutes.get(tableKey)?.label||titles[view]||"Dashboard";
    const action=cards.dataset.page===view?"Updating":"Loading";
    const reportName=view==="overview"?"overview":title[0].toLowerCase()+title.slice(1);
    const current=beginReport(`${action} ${reportName}…`);
    csv.disabled=true;
    data=null;
    heading.textContent=title;
    scroller.onscroll=null;
    clearMatrixTools();
    scope.replaceChildren();
    cards.replaceChildren();
    if(view==="testing")preview.mount();
    other.replaceChildren();
    try {
      const endpoint=salesForecast?"/api/predictions/sales?":section==="predictions"?"/api/predictions?":"/api/briefing?";
      const response=cached||await get(endpoint+(overview?"impact=1&":"")+params,current.signal);
      if(current!==reportRequest) return;
      if(peerPeriods && response.channels?.length){
        const year=Math.max(...Object.keys(response.periods).map(Number));
        const peers=await Promise.all(Array.from({length:peerPeriods},async(_,i)=>{
          if(response.peers?.[i])return response.peers[i];
          const period=response.periods[year-i];
          if(!period||!period.covered)return null;
          if(response.channelFct)return peerIndex(response,response.focus,section,i===1);
          const query=new URLSearchParams(params);
          if (response.points) query.set("comparison_side",i ? "prior" : "current");
          else {
            query.set("from",period.from);
            query.set("to",period.to);
          }
          const report=await get("/api/channel-clients?"+query,current.signal);
          if(report.revision!==response.revision)throw new Error("Data refreshed. Reload to compare channels.");
          return peerIndex(report,response.focus,section,i===1);
        }));
        if(current!==reportRequest)return;
        response.peers=peers;
        delete response.channelFct;
      }
      if(needsZones && response.channels?.length && !response.zoneReports && !response.channelFct){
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
      if(!current.signal.aborted){
        applyReportDates(null);
        cards.replaceChildren(make("p",err.message));
        if(view==="testing")preview.mount();
      }
    } finally {finishReport(current);}
  };
  const num=x=>x==null?"—":number.format(x);
  const pct=share.format;
  const csvPct=x=>x==null?"—":(100*x).toFixed(2)+"%";
  const ratio=(a,b)=>b>0 && a!=null?a/b:null;
  const zoneUnits=new Map([["Original",1],["L",100000],["M",1000000]]);
  const scaledFct=new Intl.NumberFormat("en-IN",{maximumFractionDigits:2});
  const rankLabels=["1st","2nd","3rd"];
  // Rank the original channel seconds, so ties and display units work the same in every matrix.
  function topFct(values){
    return [...new Set(values.filter(value=>value>0))].sort((a,b)=>b-a).slice(0,3);
  }
  function markFctRank(value,rank){
    if(!rank)return;
    value.dataset.fctRank=rank;
    value.title+=" · "+rankLabels[rank-1]+" highest FCT in row";
  }
  let zoneUnit=preference("adex-zone-unit");
  if(!zoneUnits.has(zoneUnit))zoneUnit="Original";
  function zoneNumber(seconds){
    if(!seconds||zoneUnit==="Original")return displayMetric(seconds);
    const value=seconds/zoneUnits.get(zoneUnit);
    // Keep small nonzero amounts distinct from a zero or missing observation.
    if(Math.abs(value)<0.005)return (value<0?"↓ ":"")+"<0.01"+zoneUnit;
    return scaledFct.format(value)+zoneUnit;
  }
  function zoneValue(period,seconds,tag=period==="Prior"?"small":"b"){
    const value=make(tag,zoneNumber(seconds),period==="Prior"?"fct-before":"fct-now");
    if(seconds)value.dataset.seconds=seconds;
    value.title=seconds==null?period+" FCT unavailable":period+" FCT · "+num(seconds)+" seconds";
    return value;
  }
  // Period visibility belongs to the table. Keep the underlying comparison and export intact.
  function periodControls(panel,current,previous,onChange){
    const group=make("div","","fct-periods");
    group.setAttribute("role","group");
    group.setAttribute("aria-label","Visible FCT values");
    const saved=panel.dataset.periodView??restoring?.periodView;
    if(!previous){
      panel.dataset.periodView="now";
      group.append(periodBadge("span",current,false));
      return group;
    }
    const visible=new Set();
    if(saved!=="before"&&saved!=="change")visible.add("now");
    if(saved!=="now"&&saved!=="change")visible.add("before");
    const key="adex-show-yoy";
    if(preference(key)!=="off"||!visible.size)visible.add("change");
    for(const [id,label,range] of [["now","Current",current],["before","Previous",previous],["change","%"]]){
      const change=id==="change";
      const button=action(label,()=>{
        if(visible.has(id))visible.delete(id);
        else visible.add(id);
        if(change)savePreference(key,visible.has(id)?"on":"off");
        sync();
        // Toggling the badge alone does not change row order or scroll position.
        if(!change)onChange();
      },change?"change-toggle":"");
      button.prepend(outlineIcon("check"));
      if(change)button.append(make("span","Change"));
      button.dataset.period=id;
      button.setAttribute("aria-label",change?"% Change between periods":label+" FCT · "+range);
      group.append(button);
    }
    function sync(){
      panel.dataset.periodView=visible.has("now")?(visible.has("before")?"both":"now"):
        visible.has("before")?"before":"change";
      panel.classList.toggle("hide-yoy",!visible.has("change"));
      for(const button of group.children){
        const active=visible.has(button.dataset.period);
        button.setAttribute("aria-pressed",String(active));
        button.disabled=active&&visible.size===1;
        button.title=button.disabled?"Keep one value visible":(active?"Hide ":"Show ")+button.getAttribute("aria-label");
      }
    }
    sync();
    return group;
  }
  function markChange(cell,value){
    if(value>0||value<0)cell.classList.add(value>0?"increase":"decline");
  }
  function changeBadge(yoy,isNew,comparable){
    const badge=make("span",isNew?"New":signedShare(yoy),"zone-yoy");
    if(badge.textContent.length>5)badge.classList.add("wide-change");
    markChange(badge,yoy);
    badge.title=!comparable?"Incomplete channel coverage for these periods":
      isNew?"Current FCT with no FCT in the prior period":
      yoy==null?"Change requires positive prior FCT":"Change in FCT between periods";
    return badge;
  }
  function fctSortLabel(view){
    return view==="change"?" FCT change (%)":view==="before"?" previous FCT":" current FCT";
  }
  function unitControls(panel){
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
    return group;
  }
  function tableHeading(card){
    const toolbar=make("div","","zone-toolbar");
    toolRow=make("div","","matrix-heading");
    if(card.firstElementChild)toolRow.append(card.firstElementChild);
    toolbar.append(toolRow);
    card.prepend(toolbar);
    toolVisibility.observe(toolRow);
  }
  function tableControls(panel,periods,search){
    const units=unitControls(panel);
    matrixLayout.controls(matrixTools,periods,search,units,view==="testing"?preview:null);
    placeMatrixTools();
  }
  function panel(title, size=12, tone="") {
    const p=make("article","","span"+size+" "+tone);
    cards.append(p);
    if(title==null)return p;
    const heading=make("h2",title);
    const focus=data?.focus;
    if(focus && title.startsWith(focus+" · ")){
      const label=make("span");
      label.append(make("b",focus,"focus-name"),title.slice(focus.length));
      heading.replaceChildren(label);
    }
    p.append(heading);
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
  const collator=new Intl.Collator("en-IN",{numeric:true,sensitivity:"base"});
  function sortableHeader(head,order,refresh,describe=label=>label){
    const next=i=>i===order.column?-order.direction:i===0?1:-1;
    const controls=Array.from(head.cells,(th,i)=>{
      const label=th.textContent;
      th.scope="col";
      const sort=action(label,()=>{
        order.direction=next(i);
        order.column=i;
        refresh();
      },"agency-sort");
      sort.append(sortArrows());
      th.replaceChildren(sort);
      return {th,label,sort};
    });
    return ()=>controls.forEach(({th,label,sort},i)=>{
      if(i===order.column)th.setAttribute("aria-sort",order.direction===1?"ascending":"descending");
      else th.removeAttribute("aria-sort");
      sort.title="Sort "+describe(label,i)+(next(i)===1?" ascending":" descending");
      sort.setAttribute("aria-label",sort.title);
    });
  }
  function sameRows(previous,next){
    return previous?.length===next.length && next.every((row,i)=>row===previous[i]);
  }
  function matrixHeader(head,headers,title,field,rows,panel,comparable,update){
    const dimension=headers[0];
    const plural=dimension==="Brand"?"brands":dimension==="Zone"?"zones":"agencies";
    const prompt="Search "+plural;
    const order={column:restoring?.column??(dimension==="Zone"?1:headers.length-1),direction:restoring?.ascending?1:-1};
    if(order.column>=headers.length)order.column=headers.length-1;
    let query=restoring?.search??"",exact=Boolean(restoring?.exact),lastMatches;
    const count=make("span","","matrix-count");
    count.setAttribute("role","status");
    title.append(count);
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
    for(const label of headers)head.append(make("th",label));
    const markSort=sortableHeader(head,order,()=>refresh(true),(label,i)=>i?label+fctSortLabel(panel.dataset.periodView):label);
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
    function refresh(reorder){
      const {column,direction}=order;
      if(reorder)markSort();
      const view=panel.dataset.periodView;
      const total=column===headers.length-1;
      function value(row){
        const now=total?row.currentTotal:row.cells[column-1][0];
        const before=total?row.priorTotal:row.cells[column-1][1];
        if(view==="change")return comparable(column-1)?ratio(now-before,before):null;
        return view==="before"?before:now;
      }
      if(reorder)rows.sort((a,b)=>{
        if(!column)return direction*collator.compare(a.label,b.label);
        return sortMetric(value(a),value(b),direction)||collator.compare(a.label,b.label);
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
      // Keep the current insight and table when another keystroke matches the same rows.
      // Clearing a search still restores the unfiltered total and insight.
      if(reorder || !filtered || !sameRows(lastMatches,visible))update(visible,filtered,reorder);
      lastMatches=filtered?visible:null;
      return visible;
    }
    refresh(true);
    return ()=>refresh(true);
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
      if(/^(Prior|Previous) /.test(label))th.className="period-prior";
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
      side.append(periodBadge("small",label,!isCurrent),total);
      totals.append(side);
    }
    card.append(totals);
    if(!priorLabel||!(previous||current)){
      card.append(make("p",priorLabel?"No active advertisers in either period.":"Advertiser movement unavailable for this selection."));
      return;
    }
    const plot=make("div","","buyer-flow");
    const svg=document.createElementNS("http://www.w3.org/2000/svg","svg");
    svg.setAttribute("viewBox","0 0 600 146");
    svg.setAttribute("preserveAspectRatio","none");
    svg.setAttribute("aria-hidden","true");
    plot.append(svg);
    const unit=94/Math.max(previous,current);
    function shape(tag,attrs){
      const node=document.createElementNS(svg.namespaceURI,tag);
      for(const [key,value] of Object.entries(attrs))node.setAttribute(key,value);
      svg.append(node);
    }
    function cap(x,y,height,fill){
      if(height)shape("rect",{x,y,width:8,height,rx:2,fill});
    }
    // Each branch has a level section for its label. Leave the flow proportional even for one advertiser.
    const split=retained*unit,loss=unit*lapsed,gain=unit*added;
    // Reserve room inside the chart for labels centred on very thin ribbons.
    if(split<40)plot.style.setProperty("--flow-top","17px");
    if(Math.min(loss,gain)<40)plot.style.setProperty("--flow-bottom","17px");
    function branch(height,fill,mirror){
      if(!height)return;
      const bottom=146-height;
      shape("path",{fill,transform:mirror?"translate(600 0) scale(-1 1)":"translate(0 0)",
        d:`M8 ${split} C64 ${split} 64 ${bottom} 120 ${bottom} H264 V146 H120 C64 146 64 ${split+height} 8 ${split+height} Z`});
    }
    if(split)shape("rect",{x:8,y:0,width:584,height:split,fill:"var(--retained-band)"});
    branch(loss,"var(--lapsed-band)",false);
    branch(gain,"var(--added-band)",true);
    cap(0,0,previous*unit,"#153638");
    cap(592,0,current*unit,"#153638");
    cap(264,146-loss,loss,"#bc5905");
    cap(328,146-gain,gain,"#357a23");
    for(const group of ["Lapsed","Retained","Added"]){
      const n=counts[group];
      const button=action((n?num(n):"-")+" "+group.toLowerCase(),()=>selectGroup(group),group.toLowerCase());
      const center=group==="Retained"?split/2:146-n*unit/2;
      button.style.setProperty("--band-center",center/146);
      button.classList.toggle("empty-band",!n);
      button.disabled=!n||!selectGroup||!canView("activity");
      plot.append(button);
    }
    card.append(plot);
  }
  function monthlyHeatmap(card,source,period){
    const points=source.monthly;
    const priorWindow=source.periods[Math.max(...Object.keys(source.periods).map(Number))-1];
    const paired=["previous","custom"].includes(comparisonMode());
    const pointTitle=m=>paired?[m.priorId,m.id].map(id=>id?monthLabel(id):"—").join(" → "):monthLabel(m.id);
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
    // Keep the table stationary as the hover text changes.
    let longest=peakLabel;
    for(const m of months){
      const difference=!hasPrior?(m.current==null?"No coverage":num(m.current)+" sec"):
        m.prior==null||m.current==null?"No matching period":wholeMetric(m.current-m.prior," sec",true)+" "+comparisonLabel();
      m.description=pointTitle(m)+" · "+difference;
      if(m.description.length>longest.length)longest=m.description;
    }
    reserve.textContent=longest;
    reportInsights.heatmap(card,source.focus,source.grain,months,peak,period.label);
    const firstYear=Number(period.from.slice(0,4)),lastYear=Number(period.to.slice(0,4));
    const singleYear=firstYear===lastYear;
    const calendarMonths=source.grain==="monthly";
    const yearLabel=offset=>paired||source.points&&!calendarMonths?(offset?"Previous":"Current"):singleYear?"Year "+(lastYear-offset):
      "Years "+(firstYear-offset)+"–"+(lastYear-offset);
    const caption=source.focus+" "+(source.grain||"monthly")+" FCT in seconds"+(hasPrior?" and change between periods":"");
    function heatTable(group){
      const t=make("table");
      t.setAttribute("aria-label",caption);
      const head=t.createTHead().insertRow(),body=t.createTBody();
      head.append(make("th","FCT sec"));
      for(const m of group){
        const th=make("th");
        if(paired&&hasPrior){
          for(const id of [m.priorId,m.id])th.append(make("span",id?monthLabel(id):"—","heat-period"));
        }else if(calendarMonths){
          const y=Number(m.id.slice(0,4));
          const month=monthLabel(m.id).split(" ")[0];
          th.textContent=singleYear?month:month+" "+(hasPrior?String(y-1).slice(-2)+" / ":"")+String(y).slice(-2);
        }else th.textContent=monthLabel(m.id);
        th.scope="col";
        th.tabIndex=0;
        th.dataset.period=m.id||"prev-"+m.priorId;
        th.setAttribute("aria-label",m.description);
        head.append(th);
      }
      for(const [field,label] of [["prior",yearLabel(1)],["current",yearLabel(0)],["change",comparisonLabel()]]){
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
              cell.title=wholeMetric(delta," sec",true)+" "+comparisonLabel()+(month.prior===0?" · Prior FCT was 0 sec":"");
            }
          }
          else if(v==null)cell.title=paired&&!(field==="current"?month.id:month.priorId)?"No matching period":"No coverage";
          else if(v>0){
            const level=high===low?0:Math.round((colors.length-1)*(v-low)/(high-low));
            cell.style.setProperty("--heat-fill",colors[level]);
            cell.style.setProperty("--heat-highlight",highlights[level]);
            if(level>=4)cell.style.setProperty("--heat-ink","white");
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
      // Keep the column highlighted across the narrow gutters between cells.
      t.onpointerover=event=>{
        const cell=event.target.closest("th,td");
        if(cell&&event.pointerType!=="touch")highlight(cell);
      };
      t.onpointerleave=()=>highlight(t.contains(document.activeElement)?document.activeElement:null);
      t.addEventListener("focusin",event=>highlight(event.target));
      t.addEventListener("focusout",event=>{
        if(!t.contains(event.relatedTarget))highlight(null);
      });
      t.onclick=event=>{
        const index=event.target.closest("th,td")?.cellIndex;
        if(index)head.cells[index].focus({preventScroll:true});
      };
      return t;
    }
    card.append(wrap);
    // Keep a year in chronological bands. Longer time series retain a single scroll axis.
    if(paired||!singleYear||!calendarMonths||months.length<2){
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
  function renderMatrixRows(body,rows,makeRow,fillRow,footer){
    const count=rows.length;
    // Keep every name in the document for search, focus and stable scroll geometry.
    // Only the FCT cells need to be built as their rows approach the viewport.
    const slots=rows.map(makeRow);
    const buffer=12;
    // Size the initial batch for compact rows, including on tall screens.
    // Use the window height so sorting doesn't force an extra layout read.
    const pinned=Math.min(count,Math.max(20,Math.ceil(innerHeight/30)+4));
    // Small agency lists can keep visited cells for the return trip.
    const retainVisited=count<=150;
    for(let i=0;i<pinned;i++)fillRow(rows[i],slots[i]);
    let first=pinned,end=pinned;
    function fill(start,stop){
      // Retain a bounded strip behind the viewport for quick reversals.
      // Do not discard and rebuild the same cells on each direction change.
      if(start<=end && stop>=first){
        start=Math.max(start-buffer,Math.min(start,first));
        stop=Math.min(stop+buffer,Math.max(stop,end));
      }
      for(let i=start;i<stop;i++){
        if(slots[i].cells.length===1)fillRow(rows[i],slots[i]);
      }
      for(let i=first;i<end && !retainVisited;i++){
        if(i<start||i>=stop){
          const row=slots[i];
          while(row.cells.length>1)row.lastElementChild.remove();
        }
      }
      first=start;
      end=stop;
    }
    function fillViewport(){
      const top=scroller.getBoundingClientRect().top;
      const bottom=top+scroller.clientHeight;
      if((first===pinned||slots[first].getBoundingClientRect().top<top-180) &&
         (end===count||slots[end-1].getBoundingClientRect().bottom>bottom+180))return;
      let low=0,high=count;
      while(low<high){
        const mid=(low+high)>>1;
        if(slots[mid].getBoundingClientRect().bottom<=top)low=mid+1;
        else high=mid;
      }
      let last=low;
      while(last<count && slots[last].getBoundingClientRect().top<bottom)last++;
      // A jump to End can populate taller cells than their reserved rows.
      // Keep the last record visible when that batch changes the scroll range.
      const atEnd=last===count && scroller.scrollHeight-scroller.scrollTop-scroller.clientHeight<=2;
      fill(Math.max(pinned,low-buffer),Math.max(pinned,Math.min(count,last+buffer)));
      if(atEnd){
        fitMatrixEnd(body.closest("table"));
        scroller.scrollTop=scroller.scrollHeight;
      }
    }
    const deferred=count>pinned+2*buffer;
    if(!deferred)fill(pinned,count);
    if(footer)slots.push(footer);
    body.replaceChildren(...slots);
    scroller.onscroll=deferred?fillViewport:null;
    if(deferred)requestAnimationFrame(()=>{
      if(scroller.onscroll===fillViewport)fillViewport();
    });
  }
  // Bound DOM size for broad selections without truncating the list or its CSV.
  function wideAdvertisers(grid,count,render){
    const body=grid.tBodies[0],header=grid.tHead.rows[0];
    const rowHeight=64,channelWidth=148;
    grid.classList.add("wide-buyers");
    grid.style.setProperty("--buyer-height",rowHeight+"px");
    grid.style.setProperty("--buyer-width",channelWidth+"px");
    grid.style.width="calc(var(--buyer-name) + "+(header.cells.length-1)*channelWidth+"px)";
    for(const th of header.cells)th.title=th.textContent;
    function spacer(height){
      const tr=make("tr"),cell=make("td");
      tr.setAttribute("aria-hidden","true");
      cell.colSpan=header.cells.length;
      cell.style.height=height+"px";
      tr.append(cell);
      return tr;
    }
    let last="",rows=[];
    function draw(){
      if(!rows.length)return;
      const viewport=scroller.getBoundingClientRect(),origin=body.getBoundingClientRect();
      const top=Math.max(0,viewport.top-origin.top);
      const first=Math.max(0,Math.floor(top/rowHeight)-6);
      const end=Math.min(rows.length,Math.ceil((top+scroller.clientHeight)/rowHeight)+6);
      const left=Math.max(0,Math.floor(scroller.scrollLeft/channelWidth)-3);
      const right=Math.min(count,Math.ceil((scroller.scrollLeft+scroller.clientWidth)/channelWidth)+3);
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
    scroller.onscroll=draw;
    return next=>{
      rows=next;
      last="";
      grid.setAttribute("aria-rowcount",rows.length+2);
      grid.tFoot.rows[0].setAttribute("aria-rowindex",rows.length+2);
      if(rows.length)draw();
      else tableMessage(body,header.cells.length,"No matching advertisers.");
    };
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
  function advertiserList({clients,focus,names,peers,covered,unreported,priorUnreported,priorLabel,currentLabel}){
    const summaryOnly=view==="activity/summary";
    const card=panel(summaryOnly?"Advertisers by channel":null,12,"advertiser-list");
    const [current,prior]=peers;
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
    const subsets=priorLabel?["Active","Retained","Lapsed","Added"]:[];
    const groups=[...subsets,"All advertisers"];
    const scopes=columns.length>1?[combined,...columns]:columns;
    const selected=columns.find(c=>c.name===focus)||columns[0];
    function counts(c){
      if(!priorLabel)return [c.name,c!==combined&&unreported.has(c.name)?null:c.now.size];
      let retained=0;
      for(const id of c.now.keys())if(c.before.has(id))retained++;
      return [c.name,c!==combined&&unreported.has(c.name)?null:c.now.size,
        c.comparable?retained:null,c.comparable?c.before.size-retained:null,c.comparable?c.now.size-retained:null,
        c.now.size+c.before.size-retained];
    }
    if(summaryOnly){
      function openDetails(channel,group="All advertisers"){
        selectReportView(el("activityTab"),true,"",{
          filters:{},label:"Channel summary",advertiser:{channel:channel.name,group}
        });
      }
      const periodScope=priorLabel?"both periods":"the current period";
      const intro=make("p","Select a channel name to see FCT by advertiser. Totals count each advertiser once across "+
        (columns.length>1?"selected channels and ":"")+periodScope+".");
      if(priorLabel&&!combined.comparable)intro.append(" Movement requires records in both periods.");
      const summary=make("div","","advertiser-counts");
      const countWrap=make("div","","brief-table"),countGrid=make("table");
      countGrid.setAttribute("aria-label","Advertisers by channel");
      const countHead=countGrid.createTHead().insertRow(),countBody=countGrid.createTBody();
      const labels=priorLabel?["Channel",...subsets,"Total advertisers"]:["Channel","Active advertisers"];
      for(const label of labels)countHead.append(make("th",label));
      countWrap.append(countGrid);
      summary.append(countWrap);
      card.append(intro,summary);
      function countRow(section,channel){
        const tr=section.insertRow(),values=counts(channel);
        const button=action(channel.name,()=>openDetails(channel),"report-drill");
        button.title="Show advertiser FCT for "+channel.name;
        tr.insertCell().append(button);
        for(const value of values.slice(1)){
          const cell=tr.insertCell();
          cell.textContent=value?num(value):"-";
          if(!value)cell.title=value==null?"Incomplete coverage":"No advertisers";
        }
        return {values,tr};
      }
      const channelCounts=columns.map(channel=>countRow(countBody,channel));
      const total=columns.length>1?countRow(countGrid.createTFoot(),combined):null;
      const countOrder=restoring?.countOrder??{column:-1,direction:1};
      const markCountOrder=sortableHeader(countHead,countOrder,sortCounts);
      function sortCounts(){
        markCountOrder();
        const {column,direction}=countOrder;
        if(column>=0){
          channelCounts.sort(({values:a},{values:b})=>{
            const byName=collator.compare(a[0],b[0]);
            if(!column)return direction*byName;
            return sortMetric(a[column],b[column],direction)||byName;
          });
          countBody.append(...channelCounts.map(row=>row.tr));
          countWrap.scrollTop=0;
        }
        const csvLabels=[...labels];
        csvLabels[1]+=" · "+currentLabel;
        if(priorLabel)csvLabels[2]+=" · from "+priorLabel;
        exportRows=[csvLabels,...channelCounts.map(row=>row.values)];
        if(total)exportRows.push(total.values);
      }
      sortCounts();
      csv.disabled=false;
      reportInsights.advertisers(card,names,total?.values??channelCounts[0].values,currentLabel,priorLabel,
        unreported.has(focus)?null:selected);
      return group=>openDetails(selected,group);
    }
    card.classList.add("page-matrix");
    const rows=clients.map(([name])=>({name,id:name.trim().toLowerCase()}));
    const shortcuts=new Map(),bar=make("div","","advertiser-groups");
    bar.setAttribute("role","group");
    const channelLabel=make("h3");
    bar.append(channelLabel);
    const title=make("h3"),results=make("div","","advertiser-results");
    title.setAttribute("aria-live","polite");
    tableHeading(card);
    card.append(bar,title,results);
    let chosen;
    for(const group of ["All advertisers",...subsets]){
      const button=action(group,()=>show(chosen,group));
      button.append(make("b"));
      shortcuts.set(group,button);
      bar.append(button);
    }
    const searchBox=make("div","","matrix-filter buyer-filter");
    const search=make("input","","buyer-search");
    search.type="search";
    search.placeholder="Search advertisers";
    search.setAttribute("aria-label",search.placeholder);
    search.value=restoring?.buyerSearch??"";
    const matches=make("span","","matrix-count");
    matches.setAttribute("role","status");
    searchBox.append(outlineIcon("search"),search);
    function show(channel,group){
      if(chosen===channel && card.dataset.group===group)return;
      // Replacing a long list briefly shortens the page. Restore the toolbar
      // at its current position, with the new list starting just below it.
      const groupTop=chosen && scroller.scrollTop+
        results.getBoundingClientRect().top-bar.getBoundingClientRect().bottom;
      if(chosen!==channel){
        chosen=channel;
        if(scopes.length>1){
          const picker=make("button","","peer-picker");
          picker.type="button";
          picker.append(make("span",channel.name));
          picker.setAttribute("aria-label","Advertiser channel: "+channel.name);
          bindSinglePicker(picker,"Advertiser channel",()=>scopes.map(c=>[c.name,c.name]),channel.name,name=>{
            const target=scopes.find(c=>c.name===name);
            show(target,card.dataset.group);
            channelLabel.firstElementChild.focus({preventScroll:true});
          },"Search channels");
          channelLabel.replaceChildren(picker);
        }else channelLabel.textContent=channel.name;
        channelLabel.append(matches);
      }
      const values=counts(channel);
      if(group!=="All advertisers" && !values[groups.indexOf(group)+1])group="All advertisers";
      if(!restoring && history.state?.owner===filterStorageKey){
        history.replaceState({...history.state,advertiser:{channel:channel.name,group}},"");
      }
      bar.setAttribute("aria-label",channel.name+" advertiser groups");
      for(const [name,button] of shortcuts){
        const count=values[groups.indexOf(name)+1];
        button.lastElementChild.textContent=count?num(count):"-";
        button.disabled=!count;
        button.title=count?"":count==null?"Incomplete coverage":"No advertisers";
        button.setAttribute("aria-pressed",String(name===group));
      }
      card.dataset.channel=channel.name;
      card.dataset.group=group;
      const members=rows.filter(({id})=>{
        const active=channel.now.has(id),previous=channel.before.has(id);
        if(group==="Active")return active;
        if(group==="Retained")return active && previous;
        if(group==="Lapsed")return previous && !active;
        if(group==="Added")return active && !previous;
        return active || previous;
      });
      title.textContent=channel.name+" · "+group+" · "+(members.length?num(members.length):"-");
      title.className="sr-only";
      results.replaceChildren();
      const reference=channel===combined?selected:channel;
      const ordered=channel===combined?columns:[channel,...columns.filter(c=>c!==channel)];
      const periods=periodControls(card,currentLabel,priorLabel,sortBuyers);
      tableControls(results,periods,searchBox);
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
      const showTotal=columns.length>1;
      if(showTotal){
        header.append(make("th","Total","buyer-total"));
        headers.push("Total (sec) · "+currentLabel);
        if(priorLabel)headers.push("Total (sec) · "+priorLabel);
      }
      matrixLayout.columns(grid,ordered.map(c=>c.name),focus,rankLabels);
      wrap.append(grid);
      results.append(wrap);
      function amounts(target,now,before,comparable,top){
        const current=zoneValue("Current",now,"strong");
        const usePrior=card.dataset.periodView==="before";
        if(top&&!usePrior)markFctRank(current,top.indexOf(now)+1);
        if(!priorLabel){target.append(current);return;}
        const values=make("div","","zone-comparison");
        const yoy=comparable?ratio((now??0)-before,before):null;
        const prior=zoneValue("Prior",before);
        if(top&&usePrior)markFctRank(prior,top.indexOf(before)+1);
        values.append(current,prior,changeBadge(yoy,comparable&&!before&&now>0,comparable));
        target.append(values);
      }
      function appendTotal(tr,now,before){
        if(!showTotal)return;
        const total=make("td","","buyer-total");
        amounts(total,now,before,combined.comparable);
        tr.append(total);
      }
      let filtered,totals,grand;
      const footer=grid.createTFoot().insertRow();
      function renderBuyerTotals(){
        const index=card.dataset.periodView==="before"?1:0;
        const top=topFct(totals.map(pair=>pair[index]));
        footer.replaceChildren(make("td"));
        totals.forEach(([now,before],i)=>{
          const cell=footer.insertCell();
          if(ordered[i].name===focus)cell.classList.add("preview-focus");
          if(view==="testing" && ordered[i]===reference)cell.classList.add("preview-reference");
          amounts(cell,now,before,ordered[i].comparable,top);
        });
        appendTotal(footer,...grand);
      }
      function filterBuyers(reorder=false){
        const query=search.value.trim().toLowerCase();
        const next=query?members.filter(row=>row.id.includes(query)):members;
        if(!reorder && matches.hidden===!query && sameRows(filtered,next))return;
        filtered=next;
        matches.hidden=!query;
        matches.textContent=query?num(filtered.length)+" of "+num(members.length):"";
        if(!reorder || !totals)sumBuyers();
        renderBuyerTotals();
        footer.hidden=!filtered.length;
        csv.disabled=!filtered.length;
        renderBuyers();
      }
      function sumBuyers(){
        // Sum every search match, including rows that have not been rendered yet.
        const included=new Set(filtered.map(row=>row.id));
        function sum(values){
          let seconds=0;
          for(const [id,value] of values)if(included.has(id))seconds+=value;
          return seconds;
        }
        totals=ordered.map(c=>[unreported.has(c.name)?null:sum(c.now),
          priorLabel&&!priorUnreported.has(c.name)?sum(c.before):null]);
        grand=totals.reduce(([now,before],[a,b])=>[now+(a??0),before+(b??0)],[0,0]);
      }
      const buyerTarget=canView("overview/brand")?"overview/brand":"zones";
      function buyerRow({name}){
        const tr=make("tr");
        const label=make("td");
        label.append(drillName(name,buyerTarget,{advertiser:name}));
        label.title=name;
        tr.append(label);
        return tr;
      }
      function buyerValues({id},tr,left=0,right=ordered.length){
        const field=card.dataset.periodView==="before"?"before":"now";
        const top=topFct(ordered.map(c=>c[field].get(id)));
        if(left)tr.insertCell().colSpan=left;
        for(let i=left;i<right;i++){
          const c=ordered[i];
          const cell=make("td");
          amounts(cell,c.now.get(id),c.before.get(id),c.comparable,top);
          if(c.name===focus)cell.classList.add("preview-focus");
          tr.append(cell);
        }
        if(right<ordered.length)tr.insertCell().colSpan=ordered.length-right;
        appendTotal(tr,combined.now.get(id),combined.before.get(id));
        return tr;
      }
      const renderWide=ordered.length>30?wideAdvertisers(grid,ordered.length,
        (buyer,left,right)=>buyerValues(buyer,buyerRow(buyer),left,right)):null;
      const defaultColumn=channel===combined?header.cells.length-1:1;
      const order=restoring?.buyerOrder??{column:defaultColumn,direction:-1};
      if(order.column>=header.cells.length)order.column=defaultColumn;
      const sortPeriod=()=>card.dataset.periodView==="both"?(group==="Lapsed"?"before":"now"):card.dataset.periodView;
      const markBuyerOrder=sortableHeader(header,order,sortBuyers,(label,i)=>
        i?label+fctSortLabel(sortPeriod()):label);
      function sortBuyers(){
        const {column,direction}=order;
        const period=sortPeriod();
        const changesOnly=period==="change";
        markBuyerOrder();
        const source=ordered[column-1]??combined;
        const seconds=(id,p)=>source[p].get(id)??0;
        function value(id){
          if(!changesOnly)return seconds(id,period);
          const before=seconds(id,"before");
          return source.comparable?ratio(seconds(id,"now")-before,before):null;
        }
        // Search preserves this order, so it never needs to repeat the sort.
        members.sort((a,b)=>{
          if(!column)return direction*collator.compare(a.name,b.name);
          return sortMetric(value(a.id),value(b.id),direction)||collator.compare(a.name,b.name);
        });
        filterBuyers(true);
      }
      function renderBuyers(){
        const changesOnly=sortPeriod()==="change";
        grid.setAttribute("aria-label",changesOnly?"FCT change by advertiser and channel (%)":"FCT seconds by advertiser and channel");
        footer.cells[0].textContent=(matches.hidden?"Total":"Matching")+(changesOnly?" FCT change (%)":" FCT (sec)");
        // A header sort returns to the first result without hiding the controls on a search.
        const offset=results.getBoundingClientRect().top-scroller.getBoundingClientRect().top-bar.offsetHeight;
        if(offset<0)scroller.scrollTop+=offset;
        if(renderWide)renderWide(filtered);
        else if(filtered.length)renderMatrixRows(body,filtered,buyerRow,buyerValues);
        else{
          scroller.onscroll=null;
          tableMessage(body,header.cells.length,"No matching advertisers.");
        }
      }
      search.oninput=()=>filterBuyers();
      sortBuyers();
      if(groupTop!=null)scroller.scrollTop=groupTop;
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
          if(showTotal)csvAmounts(row,combined.now.get(id)||0,combined.before.get(id)||0);
          yield row;
        }
        const totalRow=["Total FCT (sec)"];
        for(const pair of totals)csvAmounts(totalRow,...pair);
        if(showTotal)csvAmounts(totalRow,...grand);
        yield totalRow;
      };
    }
    const initial=groups.includes(list) && (list==="Active"||selected.comparable)?list:"All advertisers";
    const selection=restoring??(history.state?.owner===filterStorageKey?history.state.advertiser:null);
    const saved=selection?.channel==null?scopes[0]:scopes.find(c=>c.name===selection.channel);
    if(saved && groups.includes(selection?.group))show(saved,selection.group);
    else show(initial==="All advertisers"?scopes[0]:selected,initial);
    list="All";
  }
  function paint(previousTop=0){
    if(!data)return;
    generateRows=null;
    exportRows=[];
    const state=history.state;
    restoring=state?.owner===filterStorageKey && state.ui?.page===view && matchesReportFilters(state.active)?state.ui:null;
    reportSize.disconnect();
    renderPage(view);
    const headers=cards.querySelectorAll(".yr-strip,.report-story,.named-matrix,.advertiser-list.page-matrix,.advertiser-groups");
    fitReport();
    if(headers.length){
      for(const part of [scroller,scope,...headers])reportSize.observe(part);
    }
    scroller.scrollLeft=restoring?.left||0;
    if(restoring){
      // Include the final row spacing before the browser clamps the saved offset.
      const matrix=readingTable();
      if(matrix)fitMatrixEnd(matrix);
      cards.querySelectorAll(reportScrolls).forEach((el,i)=>{
        const pos=restoring.scrolls[i];
        if(pos)el.scrollTo({left:pos[0],top:pos[1],behavior:"instant"});
      });
      previousTop=restoring.top;
      // The insight above the table can have a different height with the rail open.
      if(matrix && restoring.matrixTop!=null){
        previousTop=scroller.scrollTop+matrix.getBoundingClientRect().top-
          scroller.getBoundingClientRect().top-restoring.matrixTop;
      }
      restoring=null;
      history.replaceState({...state,ui:null},"");
    }
    scroller.scrollTop=previousTop;
    scroller.onscroll?.();
  }
  function coverageNote(){
    if(!scope.hasAttribute("data-show-gap-note"))return;
    const gaps=Object.entries(data.missingDays||{}).filter(([,counts])=>counts.some(Boolean));
    if(!gaps.length)return;
    const note=make("span","","coverage-note");
    const describe=([name,[now,prior]])=>{
      const days=count=>count+(count===1?" day":" days");
      return name+" has no data for "+[now&&days(now)+" in this period",prior&&days(prior)+" in the comparison period"].filter(Boolean).join(" and ")+".";
    };
    const rule="FCT totals count missing days as zero.";
    note.title=gaps.map(describe).join("\n")+"\n"+rule;
    note.append((gaps.length===1?describe(gaps[0]):gaps.length+" channels have missing days.")+" "+rule);
    scope.append(note);
  }
  function renderPage(page){
    clearMatrixTools();
    heading.textContent=tableRoutes.get(tableKey)?.label||titles[page];
    for(const b of viewButtons)b.setAttribute("aria-pressed",String(b.dataset.view===page));
    cards.replaceChildren();scope.replaceChildren();other.replaceChildren();
    cards.dataset.page=page;
    delete cards.dataset.matrixLayout;
    delete cards.dataset.previewReport;
    cards.classList.toggle("overview-layout",overviewViews.has(page));
    reportContext();
    if(reportSection(page)==="predictions"){
      applyReportDates(null);
      csv.disabled=true;
      window.salesForecast.render(cards,data,page,rows=>{
        exportRows=rows;
        csv.disabled=rows.length<2;
      });
      return;
    }
    if(page==="testing"){
      preview.mount();
      page=preview.report;
    }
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
      applyReportDates({current:periods[year]?.label,prior:periods[year-1]?.label},periods[year-1]?.covered);
      coverageNote();
      panel("No matching activity").append(make("p","Change the selected channels, dates or filters."));return;
    }
    const range=y=>periods[y].label||(data.points&&y!==year?"Comparison unavailable":dateLabel(periods[y].from,periods[y].to));
    const completePeriods=[year,year-1].every(y=>periods[y] && periods[y].expected===periods[y].covered);
    const breakdown=matrixFields.has(page);
    const ok=completePeriods && (breakdown||data.comparable);
    const now=channels.filter(r=>r[1]!=null), prior=channels.filter(r=>r[2]!=null).sort((a,b)=>b[2]-a[2]);
    const ranks=positions(now,1),oldRanks=positions(prior,2);
    const total=now.reduce((s,r)=>s+r[1],0), oldTotal=prior.reduce((s,r)=>s+r[2],0);
    const row=channels.find(r=>r[0]===focus), cur=row?.[1]??(data.currentCovered?0:null), old=ok?(row?.[2]??0):null;
    const delta=ok?cur-old:null, growth=ratio(delta,old), frac=ratio(cur,total), prev=ratio(old,oldTotal);
    applyReportDates({current:range(year),prior:ok?range(year-1):null},ok);
    const comparing=comparisonMode()!=="none";
    if(ok && comparisonMode()!=="yoy" && periods[year].days!==periods[year-1].days){
      const a=periods[year-1].days,b=periods[year].days;
      const duration=n=>n+(n===1?" day":" days");
      const note=make("div","","period-length");
      note.append(make("span","Previous · "+duration(a)+"   vs   Current · "+duration(b)+" · Comparing totals"));
      if(data.comparable && cur!=null && old!=null){
        const daily=make("details");
        daily.append(make("summary",focus+" daily average"),
          make("span","Previous "+num(Math.round(old/a))+" → Current "+num(Math.round(cur/b))+" FCT sec/day"));
        note.append(daily);
      }
      scope.append(note);
    }
    if(comparing&&!ok&&!breakdown){
      const partial=data.points?.some(p=>p.prior!=null);
      const reason=!data.currentCovered?"No current records for "+focus:
        partial?"Prior period incomplete":"Comparison period unavailable";
      scope.append(make("span",reason,"coverage-note"));
    }
    coverageNote();
    if(comparisonMode()==="yoy" && overviewViews.has(page) && ok && data.grain==="daily"){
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
    if(breakdown || (page==="zones" && data.channelFct)){
      const zone=page==="zones";
      if(zone && periods[year].covered!==periods[year].expected){
        panel("Zone comparison unavailable").append(make("p","Choose a period with complete data."));
        return;
      }
      const selected=active.getAll("channel");
      const order=zone?[...now,...(completePeriods?prior:[])]:channels;
      const names=[...new Set([focus,...(selected.length?selected:order.map(r=>r[0]))])];
      const indexes=new Map(names.map((name,i)=>[name,i]));
      const areas=new Map(),totals=names.map(()=>[0,0]);
      for(const [label,station,current,previous] of data.breakdownRows??data.channelFct){
        if(!completePeriods&&current==null)continue;
        if(!areas.has(label))areas.set(label,Array(names.length).fill([0,0]));
        const i=indexes.get(station);
        const pair=[current??0,completePeriods?previous??0:0];
        areas.get(label)[i]=pair;
        totals[i][0]+=pair[0];
        totals[i][1]+=pair[1];
      }
      if(!areas.size){
        panel(zone?"No matching zones":page==="overview/brand"?"No matching brands":"No matching agencies").append(make("p","Change the selected dates or filters."));
        return;
      }
      channelMatrix(zone?"Zone":titles[page],names,areas,totals,completePeriods);
      return;
    }
    const groups=advertiserGroups(clients,ok);
    const wins=groups["Win back"].length, prospects=groups.Prospect.length;
    const leads=page==="sales-growth"?data.impact.shortlistCount:wins+prospects;
    const priorN=groups.Retained.length+groups.Lapsed.length;
    const gap=ok?Math.max(0,-delta):0;
    const selectedZones=active.getAll("zone");
    const need=s=>Math.ceil(gap*target/100/s);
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
      const headers=["Channel","Rank","Δ Rank","Prior FCT","Current FCT",comparisonLabel(),"Δ Sec","Prior share","Current share","Δ Share (pp)"];
      const csvHeaders=[...headers];
      csvHeaders[1]="Rank: prior → current";
      csvHeaders[3]=periods[year-1]?range(year-1)+" FCT sec":"Prior unavailable";
      csvHeaders[4]=range(year)+" FCT sec";
      if(!completePeriods){
        const report=panel("Channel ranking",12,"year-channels year-ranks");
        const columns=[0,1,4,8];
        const labels=["Channel","Rank","FCT seconds","FCT share"];
        const dates=["","","Current",""];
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
        const ranks=sortKeys.get(r);
        const direction=r[2]>0?"up":"down";
        note.append(make("b",r[0],r[0]===focus?"focus-name":"channel-name"),
          ` rank ${direction} to ${ranks[1]} from ${ranks[10]}.`);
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
      const period=previous=>{
        const h=make("div","","ym-side");
        h.append(periodBadge("span",range(previous?year-1:year),previous),make("b","FCT seconds"),make("span","Share"));
        return h;
      };
      row("ym-rank ym-head",[period(true),"Rank",period(false),"FCT change (sec)","Change (pp)"]);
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
      // Narrow displays follow a single channel across periods without panning
      // between two independently sorted lists.
      const compact=make("div","","rank-list");
      const dates=make("div","","rank-dates");
      dates.append(make("b","Channel and rank"),periodBadge("b",range(year-1),true),
        periodBadge("b",range(year),false),make("b","FCT change"));
      compact.append(dates);
      for(const r of right){
        const k=sortKeys.get(r);
        const item=make("div","","rank-item"+(r[0]===focus?" selected":""));
        const heading=make("div","","rank-channel");
        heading.append(drillName(r[0],"activity",{channel:r[0]}),make("b","Rank "+r[1],tone(k[2])));
        item.append(heading);
        for(const [value,share] of [[r[3],k[7]],[r[4],k[8]]]){
          const cell=make("div","","rank-value");
          cell.append(make("b",num(value)+" sec")," · "+pct(share));
          item.append(cell);
        }
        const delta=make("div","","rank-delta");
        const [seconds,points]=changeCells(r);
        seconds.append(" sec");
        delta.append(seconds," · ",points);
        item.append(delta);
        compact.append(item);
      }
      chart.append(compact);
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
    const showOverlapTable=page==="overview/extra"&&Boolean(data.peers?.[0]);
    const canShowPeers=page==="sales-growth"||page==="zones"||showOverlapTable||(reportSection(page)==="activity"&&data.peers?.[0]);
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
      panel("Comparison unavailable").append(
        make("p",comparing?"Choose dates with records for "+focus+" in both periods.":"Turn on a comparison in the date selector to view this report."),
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
      if(description)box.append(make("p",description));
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
        if(page==="sales-growth"&&!comparing){
          tr.cells[2].textContent=pct(r[2]);
        }else if(page==="sales-growth"){
          tr.cells[3].textContent=signedChange(r[3]);
          tr.cells[4].textContent=signedShare(r[4]);
          tr.cells[5].textContent=pct(r[5]);
          for(const index of [3,4])markChange(tr.cells[index],r[index]);
        }else if(page==="sales-analysis"||showOverlapTable){
          tr.cells[6].textContent=pct(r[6]);
        }
        if(decorate)decorate(tr,r);
      });
    }
    const signedChange=n=>n==null?"—":(n>0?"+":"")+num(n);
    if(showOverlapTable||page==="sales-analysis"){
      const current=data.peers[0];
      const base=current.byChannel.get(focus)||new Map();
      const exclusiveToPeer=id=>!base.has(id)&&current.buyers.get(id)?.length===1;
      const stats=channels.map(([name])=>{
        const buyers=current.byChannel.get(name)||new Map();
        const previous=data.peers[1]?.byChannel.get(name)||new Map();
        let shared=0,retained=0,exclusive=0;
        for(const buyer of buyers.keys()){
          if(base.has(buyer))shared++;
          else if(showOverlapTable && exclusiveToPeer(buyer))exclusive++;
          if(previous.has(buyer))retained++;
        }
        if(showOverlapTable){
          if(unreported.has(name)||unreported.has(focus)){
            return [name,unreported.has(name)?null:buyers.size,null,null,null,null,null];
          }
          return [name,buyers.size,shared,buyers.size-shared,base.size-shared,unreported.size?null:exclusive,ratio(shared,buyers.size)];
        }
        if(!covered.has(name))return [name,completePeriods&&!priorUnreported.has(name)?previous.size:null,
          unreported.has(name)?null:buyers.size,null,null,null,null];
        return [name,previous.size,buyers.size,retained,buyers.size-retained,previous.size-retained,ratio(retained,previous.size)];
      });
      if(showOverlapTable){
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
          description,box,overlapLinks);
        const percentHeader=box.querySelector("thead th:last-child");
        if(percentHeader)percentHeader.title=labels.percentHint;
        if(data.currentCovered===false)return;
      }else{
        const headers=["Channel","Previous active","Current active","Retained","Added","Lapsed","Retention"];
        stats.sort((a,b)=>b[2]-a[2]);
        peerChart("Advertiser movement by channel",headers,stats,2);
        exportRows=[["Channel",range(year-1)+" active",range(year)+" active",...headers.slice(3)],
          ...stats.map(r=>[...r.slice(0,6),csvPct(r[6])])];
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
      if(!comparing){
        const rows=stats.map(([name,,current,,,mix])=>[name,current,mix]);
        peerChart("FCT by channel",["Channel","Current (sec)","Current share"],rows,1);
        exportRows=[["Channel",range(year)+" (sec)","Current share"],
          ...rows.map(([name,seconds,mix])=>[name,seconds,csvPct(mix)])];
        csv.disabled=!rows.length;
        return;
      }
      const headers=["Channel",range(year-1)+" (sec)",range(year)+" (sec)","Change (sec)",comparisonLabel()+" %","Current share"];
      const captions=["Channel",periodCaption(range(year-1),true)+" (sec)","Current (sec)",...headers.slice(3)];
      peerChart("FCT growth by channel",captions,stats,2,ok?"":"Recorded FCT only where coverage is incomplete");
      exportRows=[headers,...stats.map(([name,before,after,diff,rate,mix])=>
        [name,before,after,diff,csvPct(rate),csvPct(mix)])];
      csv.disabled=!stats.length;
      if(!stats.length)return;
      const comparisonHeaders=["Channel",range(year)+" FCT sec.",range(year-1)+" FCT sec.","Share",comparisonLabel()];
      const comparisonRows=stats.map(([name,before,after,,rate,mix])=>[name,after,before,csvPct(mix),csvPct(rate)]);
      cards.lastElementChild.append(action("Export FCT comparison",()=>confirmCsvDownload("FCT comparison",
        ()=>downloadCsv("FCT comparison.csv",comparisonHeaders,comparisonRows)),"brief-link"));
      if(!ok)return;
    }
    if(page==="overview")overviewCharts();
    function advertiserGroupTable(movement,breakdown){
      table(movement,["Group","Advertisers","Previous (sec)","Current (sec)","FCT change (sec)"],breakdown,false,
        (tr,r)=>{
          tr.cells[4].textContent=signedChange(r[4]);
          markChange(tr.cells[4],r[4]);
        });
      const rest=delta-breakdown.reduce((sum,r)=>sum+r[4],0);
      if(rest)movement.append(make("small","Other FCT outside these groups · "+signedChange(rest)+" sec"));
    }
    function fctWaterfall(){
      const card=panel(focus+" · FCT change by advertiser group (seconds)",8,"fct-waterfall");
      if(!ok){
        card.append(make("p","Comparison unavailable for this period."));
        return card;
      }
      const rows=groupTotals(groups);
      const {plot,summary}=waterfallChart(old,cur,rows);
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
        const caption=total?periodBadge("span",label,tone==="prior"):make("span",label);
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
        const yoy=make("b",signedShare(growth)+" "+comparisonLabel());
        markChange(yoy,growth);
        summary.append(yoy);
      }
      return {plot,summary};
    }
    function channelOptions(names){
      const selected=new Set(active.getAll("channel"));
      const inReport=name=>!selected.size||selected.has(name);
      const options=names.map(name=>[name,name,inReport(name)?"In channel filter":"Other channels"])
        .sort(([a],[b])=>Number(inReport(b))-Number(inReport(a))||a.localeCompare(b));
      return {options,inReport};
    }
    function chartLoader(text){
      const loader=make("div","","comparison-loader");
      loader.setAttribute("role","status");
      const bars=make("span","","comparison-bars");
      bars.setAttribute("aria-hidden","true");
      for(let i=0;i<5;i++)bars.append(make("i"));
      loader.append(bars,make("span",text));
      return loader;
    }
    function comparisonCards(){
      const source=data;
      const names=[focus,...(source.impact.peerChannels??channels.map(r=>r[0]).filter(name=>name!==focus))];
      const {options,inReport}=channelOptions(names);
      const choices=names.filter(name=>name!==focus);
      const second=choices.includes("Aaj Tak")?"Aaj Tak":choices.find(inReport)??choices[0];
      const defaults=second?[focus,second]:[focus];
      const cache=new Map([[focus,{previous:old,current:cur,rows:groupTotals(groups),
        comparable:ok,active:groups.Active.length}]]);
      // The main response already has grouped counts for selected peers when available.
      if(source.impact.peers){
        const byChannel=new Map();
        for(const [name,...row] of source.impact.peers){
          if(!byChannel.has(name))byChannel.set(name,new Map());
          byChannel.get(name).set(row[0],row);
        }
        for(const [name,current,previous] of channels){
          if(name===focus||unreported.has(name))continue;
          const rows=["Lapsed","Retained","Added"].map(k=>byChannel.get(name)?.get(k)??[k,0,0,0,0]);
          cache.set(name,{current:current??0,previous:previous??0,rows,comparable:completePeriods&&covered.has(name)});
        }
      }
      const comparison=make("section","","comparison-grid");
      const title=make("h2","FCT change by advertiser group (seconds)","comparison-heading");
      title.id="comparisonTitle";
      comparison.setAttribute("aria-labelledby",title.id);
      comparison.append(title);
      cards.append(comparison);
      const pairs=defaults.map((fallback,index)=>{
        const size=second?6:12;
        const waterfall=panel("",size,"fct-waterfall comparison-card");
        const flow=panel("",size,"buyer-card comparison-card");
        const saved=restoring?.comparisonChannels?.[index];
        return {waterfall,flow,initial:names.includes(saved)?saved:fallback};
      });
      // Keep the reading order by metric, including when the columns stack.
      comparison.append(...pairs.map(p=>p.waterfall),...pairs.map(p=>p.flow));
      pairs.forEach(bindColumn);

      function bindColumn({waterfall,flow,initial},index){
        const side=index?"Right":"Left";
        const button=make("button","","peer-picker"),caption=make("span");
        button.type="button";
        button.title="Change channel for this column";
        button.append(caption);
        const note=make("small","Outside filter","peer-note");
        note.title="This channel is outside the dashboard’s channel filter.";
        const channelHeader=make("div","","fct-title wf-channel");
        const channelTitle=waterfall.firstElementChild;
        channelTitle.append(second?button:caption);
        channelHeader.append(channelTitle,note);
        waterfall.append(channelHeader);
        const flowTitle=flow.firstElementChild;
        const header=make("div","","fct-title");
        header.append(flowTitle);
        const movement=action("View movement ↗",()=>drill("sales-analysis",{channel:waterfall.dataset.channel}),"brief-link");
        if(canView("sales-analysis"))header.append(movement);
        flow.append(header);
        const fctBody=make("div","","comparison-body"),buyerBody=make("div","","comparison-body");
        waterfall.append(fctBody);
        flow.append(buyerBody);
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
            for(const child of body.children)child.inert=busy;
            if(busy)body.append(chartLoader("Updating chart…"));
          }
        }
        async function display(name){
          if(request){
            request.abort();
            request=null;
            setLoading(false);
          }
          waterfall.dataset.channel=caption.textContent=name;
          channelHeader.querySelector(".wf-summary")?.remove();
          note.hidden=inReport(name);
          flowTitle.textContent="Advertisers on "+name;
          movement.hidden=true;
          if(second){
            button.setAttribute("aria-label",side+" channel, currently "+name);
            button.title=name+" · Change channel for this column";
            bindSinglePicker(button,side+" channel",()=>options,name,display,"Search channels");
          }
          if(!cache.has(name)){
            const pending=new AbortController();
            request=pending;
            setLoading(true);
            const query=new URLSearchParams(active);
            query.set("_section","overview");
            query.set("channel",name);
            try{
              const report=await get("/api/briefing?"+query,pending.signal);
              if(pending.signal.aborted||source!==data||!waterfall.isConnected)return;
              if(report.revision!==source.revision||report.focus!==name){
                message("The report changed. Refresh to compare channels.");
                return;
              }
              const row=report.channels?.find(r=>r[0]===name);
              cache.set(name,row&&report.currentCovered?{
                previous:row[2]??0,current:row[1]??0,rows:groupTotals(advertiserGroups(report.clients,true)),
                comparable:completePeriods&&report.comparable
              }:null);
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
          const peer=cache.get(name);
          if(!peer){
            message("No current FCT records for "+name+" with these filters.");
            return;
          }
          const {current,previous,rows,comparable}=peer;
          const counts=Object.fromEntries(rows.map(([group,n])=>[group,n]));
          counts.Active=peer.active??counts.Retained+counts.Added;
          if(comparable){
            const {plot,summary}=waterfallChart(previous,current,rows);
            channelHeader.append(summary);
            fctBody.replaceChildren(plot);
          }else fctBody.replaceChildren(make("p","Comparison unavailable for this channel."));
          buyerBody.replaceChildren();
          movement.hidden=false;
          advertiserFlow(buyerBody,counts,comparable?range(year-1):null,range(year),group=>{
            list=group;
            drill("activity",{channel:name});
          });
        }
        display(initial);
      }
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
          grid.append(periodBadge("span",r.date,r!==latest),peer,make("b",num(r.value)),diff);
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
        }else if(comparing)note.append(make("span","Prior comparison unavailable"));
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
        const note=make("div","Previous "+before);
        if(difference!=null){
          const change=make("b",format(difference));
          markChange(change,difference);
          note.append(" ",change);
        }
        item.append(note);
      }
      const rankNow=ranks.get(cur),rankBefore=oldRanks.get(old);
      kpi("screen",focus+" FCT",num(cur)+" sec",num(old),growth,signedShare);
      kpi("share","FCT share",pct(frac),pct(prev),prev!=null&&frac!=null?(frac-prev)*100:null,x=>wholeMetric(x," pts",true));
      strip.lastElementChild.title=ok&&prev!=null&&frac!=null
        ?"Share change uses unrounded values. Previous "+csvPct(prev)+" → Current "+csvPct(frac)
        :"Share of FCT across selected channels";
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
      const selected=active.getAll("channel");
      const compareRival=focus==="India TV"&&!unreported.has("Aaj Tak")&&
        (!selected.length||selected.includes(focus)&&selected.includes("Aaj Tak"));
      cards.prepend(strip);
      reportInsights.overview(strip,{focus,cur,old,frac,prev,active:groups.Active.length,
        priorActive:ok?priorN:null,count:now.length,rankNow,rankBefore:ok?rankBefore:null,
        current:range(year),prior:ok?range(year-1):null,total,
        oldTotal:ok&&now.length===prior.length&&now.every(r=>r[2]!=null&&covered.has(r[0]))?oldTotal:null,
        groups:ok?groupTotals(groups):[],clients,zones,impact:data.impact,
        rival:compareRival?channels.find(r=>r[0]==="Aaj Tak"):null,
        rivalPrior:ok&&covered.has("Aaj Tak")&&!priorUnreported.has("Aaj Tak")});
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
      const grid=make("div","",comparing?"zone-tiles":"zone-tiles current-only");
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
      head.append(make("span","Zone"));
      if(comparing)head.append(periodBadge("span",ok?range(year-1):null,true));
      head.append(order);
      if(comparing)head.append(make("span","Change (sec)"));
      grid.append(head);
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
        tile.append(make("b",name));
        if(comparing)tile.append(make("span",ok?displayMetric(previous):"—"));
        tile.append(make("b",displayMetric(current)));
        if(comparing)tile.append(zoneChange(change,ok?current-previous:null));
        const currentText=hint+name+" · Current "+num(current)+" FCT seconds";
        tile.title=currentText+(ok?" · Change "+signedChange(current-previous)+" sec":"");
        tile.setAttribute("aria-label",currentText+(ok?" · Previous "+num(previous)+" · Change "+signedChange(current-previous)+" sec":""));
        grid.append(tile);
      }
      const footer=make("div","","zone-line zone-total");
      exportRows.push([focus,"Zone total","Total",old,cur,delta]);
      footer.append(make("b","Total"));
      if(comparing)footer.append(make("span",displayMetric(old)));
      footer.append(make("b",displayMetric(cur)));
      if(comparing)footer.append(zoneChange(growth,delta));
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
      const z=panel("FCT seconds by channel",12,"brief-zone-matrix agency-matrix page-matrix");
      const title=z.firstElementChild;
      const search=make("div","","matrix-filter");
      tableHeading(z);
      tableControls(z,periodControls(z,range(year),previous?range(year-1):null,()=>refreshOrder()),search);
      const wrap=make("div","","brief-table"), matrix=make("table");
      matrix.classList.toggle("named-matrix",breakdown);
      matrix.setAttribute("aria-label","FCT seconds by "+dimension.toLowerCase()+" and channel");
      const headers=[dimension,...names,"Total"];
      const totalComparable=previous && names.every(name=>covered.has(name));
      const canCompare=i=>i===names.length?totalComparable:previous&&covered.has(names[i]);
      const head=matrix.createTHead().insertRow();
      const body=matrix.createTBody();
      const csvHeader=[dimension,"Channel",range(year)+" FCT sec."];
      if(previous)csvHeader.push(range(year-1)+" FCT sec.",comparisonLabel()+" %");
      csvHeader.push("Leader");
      const field=matrixFields.get(page)||"zone";
      function matrixRow(area,footer=false){
        const tr=make("tr"),rowLabel=make("th");
        const name=footer?area:drillName(area,"activity",{[field]:area});
        if(breakdown && name.nodeType===Node.TEXT_NODE){
          const label=make("span",name.textContent);
          label.title=name.textContent;
          rowLabel.append(label);
        }else rowLabel.append(name);
        rowLabel.scope="row";
        tr.append(rowLabel);
        return tr;
      }
      function matrixValues(area,cells,tr){
        const exportOnly=!tr,records=[];
        const index=!exportOnly&&z.dataset.periodView==="before"?1:0;
        // Rank unrounded channel seconds. Equal values share a rank.
        const missing=index?priorUnreported:unreported;
        const values=cells.map((c,i)=>missing.has(names[i])?null:c[index]);
        const top=exportOnly?[Math.max(...values.filter(v=>v>0))]:topFct(values);
        // Compute YoY from the combined seconds. Only channels compete for the lead.
        const sum=cells.reduce(([cur,prev],[v,b])=>[cur+v,prev+b],[0,0]);
        [...cells,sum].forEach(([value,base],i)=>{
          const isTotal=i===names.length;
          const comparable=canCompare(i);
          const priorValue=previous && (isTotal||!priorUnreported.has(names[i]))?base:null;
          const currentValue=!isTotal&&unreported.has(names[i])?null:value;
          const yoy=comparable?ratio(currentValue-priorValue,priorValue):null;
          const leadingValue=index?priorValue:currentValue;
          const rank=isTotal?0:top.indexOf(leadingValue)+1;
          const isNew=comparable&&priorValue===0&&currentValue>0;
          if(exportOnly){
            const record=[area,headers[i+1],currentValue];
            if(previous)record.push(priorValue,isNew?"New":csvPct(yoy));
            record.push(rank===1?"Yes":"");
            records.push(record);
            return;
          }
          const cell=make("td");
          const currentFct=zoneValue("Current",currentValue);
          if(names[i]===focus)cell.classList.add("preview-focus");
          const pair=make("div");
          pair.append(currentFct);
          if(previous){
            pair.classList.add("zone-comparison");
            const priorFct=zoneValue("Prior",priorValue);
            pair.append(priorFct,changeBadge(yoy,isNew,comparable));
          }
          markFctRank(pair.children[index],rank);
          cell.append(pair);
          tr.append(cell);
        });
        return records;
      }
      const rows=Array.from(areas,([label,cells])=>({
        label,key:(label||"Unassigned").toLowerCase(),cells,
        currentTotal:cells.reduce((sum,c)=>sum+c[0],0),priorTotal:cells.reduce((sum,c)=>sum+c[1],0)
      }));
      let insightsReady=false,story;
      const refreshOrder=matrixHeader(head,headers,title,search,rows,z,canCompare,(visible,filtered,reorder)=>{
        const changesOnly=z.dataset.periodView==="change";
        title.firstChild.textContent=changesOnly?"FCT change by channel (%)":"FCT seconds by channel";
        matrix.setAttribute("aria-label",(changesOnly?"FCT change (%)":"FCT seconds")+" by "+dimension.toLowerCase()+" and channel");
        // Start a new sort at the first row without scrolling back through the insight.
        if(wrap.isConnected){
          const offset=wrap.getBoundingClientRect().top-scroller.getBoundingClientRect().top;
          if(offset<0)scroller.scrollTop+=offset;
        }
        const sums=filtered?names.map(()=>[0,0]):totals;
        exportRows=[csvHeader];
        const count=visible.length;
        if(filtered)for(const row of visible){
          row.cells.forEach(([value,base],i)=>{
            sums[i][0]+=value;
            sums[i][1]+=base;
          });
        }
        if(view!=="testing" && (!reorder||!insightsReady)){
          if(story)reportSize.unobserve(story);
          story=reportInsights.matrix(z,dimension,names,visible,sums,totalComparable,filtered,
            !unreported.has(focus),previous&&covered.has(focus),previous?range(year-1):null,range(year));
          if(story)reportSize.observe(story);
          else if(insightsReady)fitReport();
          insightsReady=true;
        }
        let footer;
        generateRows=null;
        if(count){
          footer=matrixRow("Total",true);
          matrixValues("Total",sums,footer);
          if(filtered)footer.cells[0].textContent="Total ("+count+")";
          generateRows=function*(){
            for(const row of visible)yield* matrixValues(row.label,row.cells);
            yield* matrixValues("Total",sums);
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
        csv.disabled=!count;
        renderMatrixRows(body,visible,row=>matrixRow(row.label),
          (row,tr)=>matrixValues(row.label,row.cells,tr),footer);
      });
      matrixLayout.columns(matrix,names,focus,rankLabels);
      wrap.append(matrix);
      z.append(wrap);
    }
    if(page==="overview"){
      if(comparing)comparisonCards();
      overviewKpis();
    }
    if(overviewViews.has(page)){
      const currentBreakdown=([channel,group,name,,seconds])=>[channel,group,name,seconds];
      const breakdownHeaders=["Channel","Breakdown","Name",ok?range(year-1)+" (sec)":"Prior unavailable",range(year)+" (sec)","Change (sec)"];
      if(page==="overview/extra"){
        exportRows=[breakdownHeaders];
        zoneSummary();
        leaderGap();
        if(!comparing)exportRows=exportRows.map(currentBreakdown);
      }else{
        const dimensions=[
          ["brand","Brands","Brand","brands"],
          ["advertiser","Advertisers","Advertiser","advertisers"],
          ["category","Category","Category","categories"],
          ["master_agency","Agency","Master agency","agencies"]
        ];
        const source=data;
        const reports=new Map([[focus,source]]);
        const names=[focus,...(source.impact.peerChannels??channels.map(r=>r[0]).filter(name=>name!==focus))];
        const {options,inReport}=channelOptions(names);
        const insights=panel("FCT Consumption",12,"buyer-impact");
        const titleBar=insights.firstElementChild;
        const header=make("div","","fct-title");
        const picker=make("button","","peer-picker"),caption=make("span");
        picker.append(caption);
        picker.title="Change channel for FCT Consumption";
        const tabs=make("div","","impact-tabs");
        tabs.setAttribute("role","group");
        tabs.setAttribute("aria-label","FCT consumption breakdown");
        const grid=make("div","","impact-grid");
        const tools=make("div","","impact-tools");
        const exportImpacts=action("Export all",exportAll,"brief-link");
        exportImpacts.title="Export all four breakdowns for this channel, up to 100 rows per list";
        const openAdvertisers=action("Active advertisers ↗",()=>drill("activity",{},{group:"Active"}),"brief-link");
        openAdvertisers.title="View active advertisers across the selected channels";
        tools.append(openAdvertisers,exportImpacts,names.length>1?picker:make("b",focus,"focus-name"));
        header.append(titleBar,tabs,tools);
        const note=make("small","","impact-status");
        note.setAttribute("role","status");
        insights.append(header,note,grid);
        let saved=restoring;
        let field=dimensions.some(([id])=>id===saved?.impactField)?saved.impactField:"brand";
        let channelName,request;
        const loader=chartLoader("Updating FCT consumption…");
        for(const [id,label] of dimensions){
          const tab=action(label,()=>{
            if(field===id)return;
            field=id;
            saved=null;
            renderImpact();
          });
          tab.dataset.field=id;
          tab.setAttribute("aria-controls","impactGrid");
          tabs.append(tab);
        }
        grid.id="impactGrid";
        async function selectImpact(name){
          request?.abort();
          request=null;
          channelName=insights.dataset.channel=name;
          caption.textContent=name;
          picker.setAttribute("aria-label","FCT consumption channel, currently "+name);
          bindSinglePicker(picker,"FCT consumption channel",()=>options,name,value=>{
            saved=null;
            selectImpact(value);
          },"Search channels");
          if(reports.has(name)){
            renderImpact();
            return;
          }
          const pending=new AbortController();
          request=pending;
          const query=new URLSearchParams(active);
          query.set("_section","overview");
          query.set("impact","1");
          query.set("channel",name);
          renderImpact();
          try{
            const report=await get("/api/briefing?"+query,pending.signal);
            if(request!==pending||source!==data||!insights.isConnected)return;
            if(report.focus!==name||report.revision!==source.revision){
              throw new Error("The data changed. Refresh the dashboard.");
            }
            reports.set(name,report);
          }catch(error){
            if(request!==pending||!insights.isConnected)return;
            request=null;
            loader.remove();
            grid.inert=false;
            grid.setAttribute("aria-busy","false");
            grid.replaceChildren();
            note.replaceChildren("Could not load "+name+". "+error.message+" ",
              action("Retry",()=>selectImpact(name),"brief-link"));
            return;
          }
          request=null;
          renderImpact();
        }
        const batches=[5,15,25,50,100];
        function impactLists(report,[id,,title]){
          const rows=id==="advertiser"?report.clients:report.impact[id];
          const comparable=completePeriods&&report.comparable;
          const leaders=[],gains=[],added=[],losses=[];
          for(const [name,current,prior] of rows){
            if(!current&&!prior)continue;
            const item={name,current:current??0,prior:comparable?(prior??0):null};
            if(item.current>0)leaders.push(item);
            if(!comparable)continue;
            if(item.current>0 && item.prior===0)added.push(item);
            if(item.current>item.prior)gains.push(item);
            if(item.current<item.prior)losses.push(item);
          }
          const lists=[["Current FCT",leaders,"top"]];
          if(comparable)lists.push(["New "+title.toLowerCase()+" gains",added,"new-entry"],
            ["FCT gains",gains,"up"],["FCT declines",losses,"down"]);
          for(const [,items,tone] of lists){
            const amount=tone==="top"?r=>r.current:r=>Math.abs(r.current-r.prior);
            items.sort((a,b)=>amount(b)-amount(a)||a.name.localeCompare(b.name,"en"));
            if(items.length>batches.at(-1))items.length=batches.at(-1);
          }
          return lists;
        }
        function exportAll(){
          const report=reports.get(channelName);
          const label=channelName+" impacts";
          const headers=[...breakdownHeaders];
          headers[3]=completePeriods&&report.comparable?range(year-1)+" (sec)":"Prior unavailable";
          confirmCsvDownload(label,()=>{
            const rows=[];
            for(const dimension of dimensions){
              for(const [group,items] of impactLists(report,dimension)){
                for(const r of items)rows.push([report.focus,dimension[2]+" · "+group,r.name,
                  r.prior,r.current,r.prior===null?null:r.current-r.prior]);
              }
            }
            if(comparing)downloadCsv(label+".csv",headers,rows);
            else downloadCsv(label+".csv",[...headers.slice(0,3),headers[4]],
              rows.map(currentBreakdown));
          });
        }
        function renderImpact(){
          const report=reports.get(channelName);
          insights.dataset.field=field;
          for(const tab of tabs.children)tab.setAttribute("aria-pressed",String(tab.dataset.field===field));
          openAdvertisers.hidden=field!=="advertiser"||!canView("activity")||!report;
          exportImpacts.disabled=!report?.currentCovered;
          grid.setAttribute("aria-busy",String(!!request));
          grid.inert=!!request;
          if(!report&&!request)return;
          note.textContent=inReport(channelName)?"":"Outside the channel filter";
          if(!report){
            grid.append(loader);
            return;
          }
          loader.remove();
          delete insights.dataset.expanded;
          grid.replaceChildren();
          if(!report.currentCovered){
            note.textContent="No current FCT records for "+channelName+" in this period.";
            return;
          }
          const dimension=dimensions.find(([id])=>id===field);
          const [,,title,plural]=dimension;
          const comparable=completePeriods&&report.comparable;
          const lists=impactLists(report,dimension);
          if(comparing&&!comparable)note.textContent+=(note.textContent?" · ":"")+"Previous period unavailable";
          for(const group of lists)impact(...group);
          if(saved){
            const scrolls=Array.from(cards.querySelectorAll(reportScrolls));
            for(const viewport of grid.querySelectorAll(".impact-scroll")){
              const pos=saved.scrolls[scrolls.indexOf(viewport)];
              if(pos)viewport.scrollTop=pos[1];
            }
            scroller.scrollTop=saved.top;
            saved=null;
          }
          function impact(group,items,tone){
            const box=make("div","",tone);
            const name=tone==="new-entry"?"New "+plural:group;
            const heading=make("b",name);
            const bar=make("div","","impact-heading");
            bar.append(heading);
            box.append(bar);
            grid.append(box);
            if(!items.length){
              box.append(make("small","No matching "+plural));
              return;
            }
            const seconds=tone==="top"?r=>r.current:r=>r.current-r.prior;
            const limit=items.length;
            const total=make("strong");
            const count=make("span","","impact-count"),amount=make("span");
            total.append(count,amount);
            const viewport=make("div","","impact-scroll");
            bar.append(total);
            if(tone==="new-entry"){
              heading.append(make("span","No previous FCT","impact-context"));
              heading.title="No FCT on "+channelName+" in the prior period";
            }else if(tone!=="top")box.append(make("small",(comparisonMode()==="yoy"?"YoY change":"Change")+" for listed "+plural));
            box.append(viewport);
            const table=make("table");
            viewport.append(table);
            table.setAttribute("aria-label",title+" consumption: "+group+" in FCT seconds");
            const head=table.createTHead().insertRow();
            for(const label of comparing?[title,"Previous","Current","Change (sec)"]:[title,"Current"]){
              const th=make("th",label);
              th.scope="col";
              head.append(th);
            }
            const body=table.createTBody();
            function impactRow({name,prior,current},index){
              const row=make("tr");
              const label=make("th");
              const ranked=make("div","","impact-name");
              const position=shown+index+1;
              const badge=make("span",String(position),"impact-rank");
              if(position<=3)badge.dataset.fctRank=position;
              // The card's channel ranks the list locally. Keep the report's channel selection.
              ranked.append(badge,drillName(name,field==="advertiser"?"overview/brand":"activity",{[field]:name}));
              label.append(ranked);
              label.scope="row";
              if(!comparing){
                row.append(label,make("td",displayMetric(current)));
                return row;
              }
              const diff=comparable?current-prior:null;
              const isNew=prior===0&&current>0;
              const seconds=diff==null?"—":diff===0?"-":signedChange(diff);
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
              count.textContent="Top "+shown+" total";
              amount.textContent=(tone==="up"||tone==="new-entry"?"+":"")+num(sum)+" sec";
              viewport.classList.toggle("impact-start",shown===batches[0]&&shown<limit);
              if(shown===limit)viewport.removeEventListener("scroll",loadMore);
            }
            function loadMore(){
              if(viewport.scrollTop>0&&viewport.scrollHeight-viewport.scrollTop<=viewport.clientHeight*1.35)appendBatch();
            }
            appendBatch();
            if(lists.length>1){
              const toggle=action("",()=>expandCard(!box.classList.contains("is-expanded")),"impact-toggle");
              bar.append(toggle);
              function expandCard(open,initial=false){
                box.classList.toggle("is-expanded",open);
                if(open)insights.dataset.expanded=tone;
                else if(!initial)delete insights.dataset.expanded;
                toggle.replaceChildren(outlineIcon(open?"collapse":"expand"));
                toggle.setAttribute("aria-expanded",String(open));
                toggle.title=open?"Show all four cards":"Expand "+name;
                toggle.setAttribute("aria-label",toggle.title);
                if(open && shown===batches[0] && shown<limit)appendBatch();
                if(initial)return;
                toggle.focus({preventScroll:true});
                (open?insights:box).scrollIntoView({block:open?"start":"nearest",behavior:"instant"});
              }
              box.onkeydown=event=>{
                if(event.key==="Escape" && box.classList.contains("is-expanded"))expandCard(false);
              };
              expandCard(saved?.impactExpanded===tone,true);
            }
            if(limit<=batches[0])return;
            viewport.tabIndex=0;
            viewport.setAttribute("role","region");
            viewport.setAttribute("aria-label",title+" · "+group+" · Scroll for up to "+limit+" rows");
            if(shown<limit)viewport.addEventListener("scroll",loadMore,{passive:true});
            // Stacked cards size to five natural rows. Desktop uses the available panel height.
            const fifth=body.rows[batches[0]-1];
            const restoreRows=saved?.scrolls[Array.from(cards.querySelectorAll(reportScrolls)).indexOf(viewport)]?.[2]||0;
            while(shown<limit && shown<restoreRows)appendBatch();
            new ResizeObserver(()=>{
              const height=fifth.getBoundingClientRect().bottom-table.getBoundingClientRect().top;
              if(height>0)viewport.style.setProperty("--first-five",Math.ceil(height)+"px");
            }).observe(table);
          }
        }
        selectImpact(names.includes(saved?.impactChannel)?saved.impactChannel:focus);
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
          [...byPeer.values()].sort((a,b)=>b[1]-a[1]),1,group+" · Advertisers can appear on multiple channels.",chart);
        const rows=shortlist.flatMap(k=>groups[k].map(r=>[k,...clientRow(r)])).sort((a,b)=>b[4]-a[4]);
        // Preserve the shortlist viewport when switching to a shorter group.
        if(results.childElementCount)results.style.minHeight="min(60vh, "+results.offsetHeight+"px)";
        results.replaceChildren();
        table(results,["Group",...clientHead],rows);
        csv.disabled=!rows.length;
      }
      showShortlist(list);
      line(p,"Lapsed clients without current peer FCT · excluded",num(groups.Lapsed.length-wins));
    }
    if(reportSection(page)==="activity"){
      const names=[...new Set([focus,...active.getAll("channel"),...channels.map(r=>r[0])])];
      const selectAdvertisers=advertiserList({clients,focus,names,peers:data.peers,covered,unreported,priorUnreported,
        currentLabel:range(year),priorLabel:completePeriods?range(year-1):null});
      if(comparing && page==="activity/summary" && data.currentCovered!==false){
        const buyers=panel("Advertisers on "+focus,12,"buyer-card");
        const header=make("div","","fct-title");
        header.append(buyers.firstElementChild);
        link(header,"View movement","sales-analysis");
        buyers.append(header);
        const counts=Object.fromEntries(Object.entries(groups).map(([name,rows])=>[name,rows.length]));
        advertiserFlow(buyers,counts,ok?range(year-1):null,range(year),selectAdvertisers);
      }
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
