(() => {
  "use strict";
  const dimensions = {advertiser:"Advertisers", brand:"Brands", category:"Categories", master_agency:"Master agency", sister_agency:"Sister agency"};
  const periods = {1:"Next day", 7:"Next 7 days", 30:"Next 30 days"};
  const engine = data => data.model?.method || "Historical";
  const learned = data => engine(data)!=="Historical";
  const state = {dimension:"advertiser", width:"7"};
  const fmt = n => n == null ? "—" : n.toLocaleString("en-IN");
  const pct = n => n == null ? "—" : fmt(n)+"%";
  const signed = n => (n>0?"+":"")+fmt(n);
  const dateISO = (s,days) => {
    const d = new Date(s+"T00:00:00Z");
    d.setUTCDate(d.getUTCDate()+days);
    return d.toISOString().slice(0,10);
  };
  const date = (s,days=0,weekday=false) => {
    const d = new Date(dateISO(s,days));
    return d.toLocaleDateString("en-GB",{timeZone:"UTC",...(weekday?{weekday:"long"}:{day:"numeric",month:"short",year:"numeric"})});
  };
  const span = (s,n) => n===1 ? date(s) : date(s)+" – "+date(s,n-1);
  const esc = s => {
    const p=document.createElement("span");
    p.textContent=s;
    return p.innerHTML;
  };
  function group(field, options) {
    return '<div class="fc-modes">'+Object.entries(options).map(([k,label]) =>
      `<button data-${field}="${k}" aria-pressed="${state[field]===k}">${label}</button>`).join("")+"</div>";
  }
  function render(cards,data,page,exportTable) {
    if(page==="predictions/channel")return window.renderPredictions(cards,data,exportTable);
    const root = document.createElement("div");
    root.className="forecast outlook";
    cards.append(root);
    const leads=page==="predictions/winback";
    const context=leads?"Competitor FCT":"India TV · FCT seconds";
    root.innerHTML=`<div class="fc-top">${leads?"":group("dimension",dimensions)}
      <b>${context}${data.cutoff?" · As of "+date(data.cutoff):""}</b>
      ${group("width",leads?{1:"Latest day",7:"Last 7 days",30:"Last 30 days"}:periods)}</div>`;
    root.addEventListener("click",e=>{
      const b=e.target.closest("button");
      if(!b)return;
      for(const field of Object.keys(state)){
        if(b.dataset[field] && state[field]!==b.dataset[field]){
          state[field]=b.dataset[field];
          window.adexBriefing();
          return;
        }
      }
    });
    if(data.message){
      root.insertAdjacentHTML("beforeend",`<div class="fc-panel">${esc(data.message)}</div>`);
      return;
    }
    if(leads)return winback(root,data,exportTable);
    const years=data.scores.filter(s=>s.period.length===4);
    if(page==="predictions/backtest") history(root,data,years,exportTable);
    else pipeline(root,data,years.at(-1),exportTable);
    root.insertAdjacentHTML("beforeend",`<details class="fc-panel sales-method">
      <summary>How to read these estimates</summary>
      <p>The selected end date sets the cutoff. Earlier India TV data matching your filters supplies the history. These are FCT seconds, not spend or confirmed bookings. Predictions start the next day even when the latest upload is old.</p>
      <p>Only named accounts or groups active in the past 90 days qualify. Unassigned rows and future first-time buyers are excluded. ${data.coverage} of the last 90 days were reported. An absent name on a reported day counts as zero. Gaps in recent comparison periods block the forecast.</p>
      <p>${learned(data)?esc(engine(data))+" estimates probabilities using India TV history, including recency, frequency, daily volumes, weekly patterns and calendar timing.": "Chances are the observed rates for similar cases grouped by recent activity, recency, frequency, direction and consistency."} We require at least 25 comparable cases. Cases can include repeated names. The seconds estimate separately uses the volume method with the lowest past absolute error for that group. Limited evidence appears as a dash.</p>
      <p>Models are trained on the default India TV data with Inhouse #N/A. Filtered histories without an exact match use the historical method. Other channels provide context only when they reported every day in both recent periods.</p>
      <p>Replay starts after 90 days of history in ${data.trainYear}. Each block is predicted before its results update the next forecast. Blocks start each January and never overlap. Incomplete year-end blocks are excluded. ${data.skipped} blocks were skipped for missing reports. Historical results use the current workbook, including any corrections.</p></details>`);
  }
  function winback(root,data,exportTable){
    const {rows,peers,since,cutoff,start,width}=data;
    const groups=[["All leads",rows],["Win back",rows.filter(r=>r.last)],["Prospects",rows.filter(r=>!r.last)]];
    const volume=items=>items.reduce((total,r)=>total+r.volume,0);
    root.insertAdjacentHTML("beforeend",`<section class="sales-banner"><div><small>INDIA TV · ADVERTISER OPPORTUNITIES</small>
      <h2>${fmt(rows.length)} ${rows.length===1?"advertiser":"advertisers"} on multiple competitor channels</h2>
      <div>${span(start,width)} · No matching India TV ads in the last 90 days</div></div>
      <div class="sales-stat"><small>COMPETITOR FCT</small><b>${fmt(volume(rows))} sec</b>Across ${peers.length} reporting channels</div></section>
      <section class="fc-panel lead-panel">
      <div class="fc-head"><div class="fc-modes">${groups.map(([label,items],i)=>`<button data-leads="${i}" aria-pressed="${i===0}">${label} · ${fmt(items.length)}</button>`).join("")}</div>
      <input type="search" placeholder="Search advertisers" aria-label="Search advertisers"></div>
      <p>Win back means earlier India TV ads. Prospects have no India TV match in the available filtered history. Select a name for a channel breakdown.</p>
      <div class="sales-detail"></div>
      <div class="sales-scroll"><table><thead><tr><th>Advertiser</th><th>Opportunity</th><th>Last on India TV</th><th>Leading channel</th><th>Channels</th><th>Peer FCT (sec) ↓</th></tr></thead><tbody></tbody></table></div>
      <p class="lead-summary" aria-live="polite"></p>
      <details class="sales-method"><summary>How leads qualify</summary><p>At least two selected competitors aired the advertiser during ${span(start,width)}. No matching ads ran on India TV from ${date(since)} through ${date(cutoff)}. All dates and names respect your access and filters. Name matching ignores case and surrounding spaces. Confirm aliases before outreach.</p>
      <p>Competitors with full reports · ${esc(peers.join(" · "))}. Their recorded FCT measures campaign activity. It does not predict spend or a future India TV booking.</p></details></section>`);
    const search=root.querySelector("input"), body=root.querySelector("tbody"), detail=root.querySelector(".sales-detail");
    let selected=0, visible=[];
    function redraw(){
      detail.replaceChildren();
      visible=groups[selected][1].filter(r=>r.name.toLowerCase().includes(search.value.trim().toLowerCase()));
      const type=r=>r.last?"Win back":"Prospect";
      const leading=r=>Object.keys(r.channels).reduce((a,b)=>r.channels[a]>=r.channels[b]?a:b);
      body.innerHTML=visible.map((r,i)=>`<tr><td><button data-lead="${i}">${esc(r.name)} ↗</button></td><td><span data-kind="${r.last?"Reconnect":"Grow"}">${type(r)}</span></td><td>${r.last?date(r.last):"No record"}</td><td>${esc(leading(r))}</td><td>${Object.keys(r.channels).length}</td><td><b>${fmt(r.volume)}</b></td></tr>`).join("")||'<tr><td colspan="6">No matching advertisers</td></tr>';
      body.closest(".sales-scroll").scrollTop=0;
      root.querySelector(".lead-summary").textContent=fmt(visible.length)+" shown · "+fmt(volume(visible))+" competitor FCT seconds";
      exportTable([["Advertiser","Opportunity","Last on India TV","Inactive since (window start)","Peer period start","Through","Peer FCT seconds",...peers],
        ...visible.map(r=>[r.name,type(r),r.last||"",since,start,cutoff,r.volume,...peers.map(p=>r.channels[p]||0)])]);
    }
    redraw();
    search.oninput=redraw;
    root.addEventListener("click",e=>{
      const b=e.target.closest("button");
      if(!b)return;
      if(b.dataset.leads!=null){
        selected=Number(b.dataset.leads);
        root.querySelectorAll("[data-leads]").forEach(tab=>tab.setAttribute("aria-pressed",String(tab===b)));
        redraw();
      }else if(b.dataset.lead!=null){
        const r=visible[Number(b.dataset.lead)];
        detail.innerHTML=`<div class="fc-head"><strong>${esc(r.name)}</strong><button>Close ×</button></div>
          <p>${r.last?"Last on India TV on "+date(r.last)+". Check the previous campaign and ask about a restart.":"Check for alternative account names before approaching this advertiser about a first booking."}</p>
          <div class="peer-bars">${Object.entries(r.channels).sort((a,b)=>b[1]-a[1]).map(([name,n])=>`<div>${esc(name)} <b>${fmt(n)} sec</b><progress value="${n}" max="${r.volume}" aria-label="Share of competitor FCT"></progress></div>`).join("")}</div>`;
        detail.querySelector("button").onclick=()=>{detail.replaceChildren();b.focus();};
        detail.querySelector("button").focus({preventScroll:true});
        detail.scrollIntoView({block:"nearest"});
      }
    });
  }
  function history(root,data,years,exportTable){
    if(!years.length){
      root.insertAdjacentHTML("beforeend",'<div class="fc-panel">No complete test periods with enough history after '+data.trainYear+'.</div>');
      return;
    }
    const head=["Period starting in","Windows","Cases","Correct / changed","Direction","FCT error","Repeat error","Activity loss","Repeat loss"];
    const cells=s=>[s.period,s.windows,s.cases,fmt(s.correct)+" / "+fmt(s.changed),pct(s.direction),pct(s.wape),pct(s.naive),s.brier,s.repeat];
    const table=items=>`<div class="sales-scroll"><table><thead><tr>${head.map(x=>"<th>"+x+"</th>").join("")}</tr></thead>
      <tbody>${items.map(s=>"<tr>"+cells(s).map((v,i)=>`<td class="${(i===5&&s.wape!=null&&s.wape<s.naive || i===7&&s.brier<s.repeat)?"positive":""}">${fmt(v)}</td>`).join("")+"</tr>").join("")}</tbody></table></div>`;
    const signals=["Protect","Grow","Reconnect"];
    const record=([hits,n])=>n?fmt(hits)+" / "+fmt(n)+" ("+pct(Math.round(1000*hits/n)/10)+")":"—";
    exportTable([["Breakdown","Days","Probability method",...head,...signals.flatMap(a=>[a+" hits",a+" cases"])],
      ...data.scores.map(s=>[state.dimension,data.width,engine(data),...cells(s),...signals.flatMap(a=>s.signals[a])])]);
    root.insertAdjacentHTML("beforeend",`<section class="fc-panel">
      <h2>How close were the ${data.width}-day forecasts?</h2>
      <p>${data.trainYear} supplied the first examples. Each later test used only earlier observations. Each case is one name in one window.</p>
      ${table(years)}
      ${modelHistory(data)}
      <h3>How often did the sales signals play out?</h3>
      <div class="sales-scroll"><table><thead><tr><th>Year</th><th>Protect · FCT fell</th><th>Grow · FCT rose</th><th>Reconnect · FCT returned</th></tr></thead>
      <tbody>${years.map(s=>`<tr><td>${s.period}</td>${signals.map(a=>"<td>"+record(s.signals[a])+"</td>").join("")}</tr>`).join("")}</tbody></table></div>
      <p>Matches out of all signals, including cases with no change. These rates measure the forecasts, not the outcome of a sales call.</p>
      <div class="sales-guide"><p><b>Direction · higher is better</b>How often the model correctly called growth or decline when FCT actually changed. A prediction of no change counts as a miss here.</p>
      <p><b>FCT error · lower is better</b>Total absolute error divided by actual FCT across eligible cases. Repeat uses the previous window’s seconds.</p>
      <p><b>Activity loss · lower is better</b>Average squared error of the chance of any FCT, from 0 to 1. Repeat assumes the previous active or inactive status continues.</p></div>
      <h3>Monthly results by start date</h3>${table(data.scores.filter(s=>s.period.length>4))}</section>`);
  }
  function modelHistory(data){
    if(!data.model)return "<p>Historical method only for this selection.</p>";
    const t=data.model.tests, actual=data.settled;
    return `<h3>India TV · Probability models</h3>
      <p>${t[0].year} selected the lowest probability error. ${t[3].year} checked the choice independently.
      A challenger needs lower combined error, no worse activity error or direction accuracy, and at least 100 changed cases in both years. The seconds estimate stays separate.</p>
      <div class="sales-scroll"><table><thead><tr><th>Model</th><th>Test year</th><th>Cases</th><th>Direction</th><th>Activity error</th><th>Combined error</th></tr></thead>
      <tbody>${t.map(m=>`<tr><td>${esc(m.method)}${m.method===engine(data)?" · In use":""}</td><td>${m.year}</td><td>${fmt(m.cases)}</td><td>${pct(m.direction)}</td><td>${m.activityLoss.toFixed(4)}</td><td>${m.loss.toFixed(5)}</td></tr>`).join("")}</tbody></table></div>
      <p>Combined error averages squared probability errors for activity, growth and decline. Lower is better. Each ML model learns from completed years before its test year.</p>
      <h3>Saved forecast vs actual</h3>
      <p>${actual?`${date(actual.start)} – ${date(actual.end)} · ${esc(actual.method)} · ${fmt(actual.correct)} of ${fmt(actual.changed)} changes called correctly · FCT error ${pct(actual.wape)}`:"Waiting for a complete reporting window after a saved forecast. Replays above use historical data."}</p>`;
  }
  function classify(r){
    if(r.action==="Limited history") return [0,"Check recent bookings before acting. There are too few similar past cases."];
    if(!r.current && r.previous) return [r.previous*r.active/100,"Check whether the earlier campaign can restart. It had no FCT in the latest window. "+pct(r.active)+" estimated chance of returning."];
    if(r.action==="Protect") return [r.current*r.down/100,"Confirm the next booking and check for a planned campaign end before assuming a lost account."];
    if(r.action==="Grow") return [r.current*r.up/100,"Check available inventory and discuss extra spots while activity is likely to rise."];
    return [0,"Review the recent pattern and upcoming campaign dates before prioritising outreach."];
  }
  function pipeline(root,data,year,exportTable){
    const w=data.width;
    const rows=data.rows.map((r,id)=>{
      const [priority,reason]=classify(r);
      return {...r,id,priority,reason,change:r.current-r.previous};
    });
    const ranked=rows.slice().sort((a,b)=>b.priority-a.priority || b.current-a.current);
    const lists=[
      ["All",ranked,"Select a name to review the forecast, recent activity and suggested follow-up."],
      ["Grow",ranked.filter(r=>r.action==="Grow").slice(0,10),"Up to 10 likely increases. Check inventory and discuss extra spots."],
      ["Protect",ranked.filter(r=>r.action==="Protect").slice(0,10),"Up to 10 likely declines. Confirm campaign end dates and renewal plans."],
      ["Recently quiet",ranked.filter(r=>!r.current && r.previous>0 && r.active!=null),
        "Active in the previous period and absent in the latest. Active % is the estimated chance of returning. Below 20% stays on watch."]
    ];
    const picks=lists.slice(1).map(([,items])=>items[0]).filter(Boolean);
    const latest=date(data.cutoff);
    const heading=span(data.start,w);
    const review=rows.filter(r=>r.context && r.change<0 && r.context[1]>r.context[0]).sort((a,b)=>a.change-b.change);
    root.insertAdjacentHTML("beforeend",`<section class="sales-banner"><div><small>INDIA TV · ${dimensions[state.dimension].toUpperCase()} · ${esc(engine(data).toUpperCase())}</small>
      <h2>${heading}</h2><div>Compared with ${(w===1?latest:date(data.start,-w)+" – "+latest)} · ${fmt(rows.length)} names active in the last 90 days</div></div>
      ${year?`<div class="sales-stat"><small>${year.period} REPLAY · ${fmt(year.changed)} CHANGES</small><b>${pct(year.direction)} direction accuracy</b>FCT error ${pct(year.wape)} · Repeat ${pct(year.naive)}</div>`:""}</section>
      <div class="sales-picks">${picks.map(r=>`<button data-id="${r.id}" data-kind="${r.current?r.action:"Reconnect"}"><strong>${r.current?r.action:"Recently quiet"} ↗</strong><b>${esc(r.name)}</b>
        ${!r.current?pct(r.active)+" chance of returning":r.action==="Grow"?pct(r.up)+" chance of growth":pct(r.down)+" chance of decline"} · ${fmt(r.current||r.previous)} sec ${r.current?"latest":"previous"}</button>`).join("")}</div>
      ${review.length?`<div class="sales-watch"><b>India TV down, peers up · ${review.length}</b>
      ${review.slice(0,3).map(r=>`<button data-id="${r.id}">${esc(r.name)} · ${signed(r.change)} sec ↗</button>`).join("")}</div>`:""}
      <div class="sales-detail"></div>
      <section class="fc-panel"><div class="fc-head"><div class="fc-modes">${lists.map(([label,items],i)=>`<button data-list="${i}" aria-pressed="${i===0}">${label} · ${fmt(items.length)}</button>`).join("")}</div>
      <input type="search" placeholder="Search by name" aria-label="Search by name"></div>
      <p class="sales-explainer" aria-live="polite"></p>
      <p>Previous · ${span(dateISO(data.start,-2*w),w)} &nbsp; / &nbsp; Latest · ${span(dateISO(data.start,-w),w)}. Active means any FCT. Growth and decline compare the forecast with the latest period.</p>
      <div class="sales-scroll"><table><thead><tr></tr></thead><tbody></tbody></table></div>
      <p>Priority ranks recent FCT multiplied by the chance of growth, decline or return. Grow and Protect require at least 50% likelihood. Reconnect requires a 20% return estimate. Use these rankings to plan outreach.</p></section>`);
    const columns={name:dimensions[state.dimension],action:"Action",previous:"Previous sec",current:"Latest sec",change:"Change sec",active:"Active %",up:"Growth %",down:"Decline %"};
    const table=root.querySelector(".sales-scroll table");
    const search=root.querySelector("input");
    let sort="priority",dir=-1,list=0;
    const redraw=()=>{
      const [label,items,description]=lists[list];
      root.querySelector(".sales-explainer").textContent=description;
      const results=items.filter(r=>r.name.toLowerCase().includes(search.value.trim().toLowerCase())).sort((a,b)=>{
        const x=a[sort], y=b[sort];
        return x==null || y==null ? (x==null)-(y==null) : dir*(typeof x==="string"?x.localeCompare(y):x-y);
      });
      const keys=Object.keys(columns);
      exportTable([["India TV breakdown","List","From","Through",...Object.values(columns),"Unchanged %","Estimated sec","Comparable cases","Last active","Probability method","Reporting peers","Peers previous sec","Peers latest sec","Follow-up"],...results.map(r=>[state.dimension,label,data.start,data.end,...keys.map(k=>r[k]??""),r.same??"",r.estimate??"",r.cases,r.last,engine(data),data.peers?.join(", ")||"",...r.context||["",""],r.reason])]);
      table.tHead.rows[0].innerHTML=keys.map(k=>`<th aria-sort="${sort===k?dir===1?"ascending":"descending":"none"}"><button data-sort="${k}">${columns[k]} ${sort===k?dir===1?"↑":"↓":"↕"}</button></th>`).join("");
      table.tBodies[0].innerHTML=results.map(r=>`<tr><td><button data-id="${r.id}">${esc(r.name)}</button></td><td><span data-kind="${r.action}">${r.action}</span></td>
        <td>${fmt(r.previous)}</td><td><b>${fmt(r.current)}</b></td><td class="${r.change>0?"positive":r.change<0?"negative":""}">${signed(r.change)}</td>
        <td>${pct(r.active)}</td><td class="positive">${pct(r.up)}</td><td class="negative">${pct(r.down)}</td></tr>`).join("")||'<tr><td colspan="8">No matching names</td></tr>';
    };
    redraw();
    search.oninput=()=>{redraw();table.parentElement.scrollTop=0;};
    const detail=root.querySelector(".sales-detail");
    root.addEventListener("click",e=>{
      const b=e.target.closest("button");
      if(!b)return;
      if(b.dataset.list!=null){
        list=Number(b.dataset.list);
        sort="priority";
        dir=-1;
        search.value="";
        detail.replaceChildren();
        root.querySelectorAll("[data-list]").forEach(tab=>tab.setAttribute("aria-pressed",String(tab===b)));
        redraw();
        table.parentElement.scrollTop=0;
      }else if(b.dataset.sort){
        dir=sort===b.dataset.sort?-dir:b.dataset.sort==="name"?1:-1;
        sort=b.dataset.sort;
        redraw();
        table.parentElement.scrollTop=0;
        table.querySelector("[data-sort="+sort+"]").focus({preventScroll:true});
      }else if(b.dataset.id!=null){
        detail.innerHTML=evidence(rows[Number(b.dataset.id)],data);
        detail.querySelector("button").onclick=()=>{detail.replaceChildren();b.focus();};
        detail.querySelector("button").focus({preventScroll:true});
        detail.scrollIntoView({block:"nearest"});
      }
    });
  }
  function evidence(r,data){
    const peak=r.daily.indexOf(Math.max(...r.daily));
    const max=Math.max(...r.weekly,1);
    const method=["Repeat the latest period","Last active day × typical days on air","Average active day × typical days on air","Last active day × window length"][r.method];
    const profile=["active status","time since last ad","90-day frequency","recent direction","recent consistency"][r.level];
    return `<section class="fc-panel"><div class="fc-head"><strong>${esc(r.name)} · ${r.action}</strong><button>Close ×</button></div>
      <p>${r.reason}</p>
      ${r.context?`<p><b>India TV</b> ${fmt(r.previous)} → ${fmt(r.current)} sec (${signed(r.change)}) &nbsp; · &nbsp; <b>${data.peers.length} peers combined</b> ${fmt(r.context[0])} → ${fmt(r.context[1])} sec (${signed(r.context[1]-r.context[0])})<br><small>${esc(data.peers.join(" · "))}</small></p>`:""}
      <div class="sales-guide"><div><b>Last 12 weeks · FCT seconds</b>
      <div class="sales-bars">${r.weekly.map((v,i)=>`<i title="${date(data.start,(i-12)*7)} · ${v==null?"Missing report":fmt(v)+" sec"}" style="height:${Math.max(3,100*v/max)}%;opacity:${v==null?0:v?1:0.16}"></i>`).join("")}</div>
      <small>Oldest to latest · Last active ${date(r.last)}</small></div>
      <p><b>Timing</b>Active on ${r.days} of ${data.coverage} recorded days. ${peak>=0 && r.daily[peak]>0?"Highest weekday average over complete weeks was "+date(data.start,peak,true)+" at "+fmt(r.daily[peak])+" sec.":""}
      ${r.prior!=null?"Same weekdays 52 weeks ago recorded "+fmt(r.prior)+" sec.":""}</p>
      <p><b>${r.active==null?"Limited evidence":pct(r.active)+" chance of any FCT"}</b>${r.active==null?"Fewer than 25 comparable cases.":(learned(data)?esc(engine(data))+" trained on "+fmt(data.model.trainingCases)+" past cases. ":fmt(r.cases)+" comparable cases matched through "+profile+". ")+pct(r.same)+" chance of unchanged FCT. Seconds use "+method+"."}</p></div>
      ${r.estimate!=null?`<p><b>Separate volume estimate · ${fmt(r.estimate)} sec.</b> ${r.down>=50 && r.estimate>=r.current || r.up>=50 && r.estimate<=r.current?"Mixed signals. The seconds estimate differs from the most likely direction. Verify bookings before setting a target.":"Check upcoming campaign dates with the sales team."}</p>`:""}
      ${r.tests.length?`<h3>Recent ${data.width}-day tests</h3><div class="sales-scroll"><table><thead><tr><th>Start date</th><th>Active chance</th><th>Forecast sec</th><th>Actual sec</th><th>Actual minus forecast</th></tr></thead><tbody>
      ${r.tests.map(([day,p,f,a])=>`<tr><td>${date(day)}</td><td>${pct(p)}</td><td>${fmt(f)}</td><td>${fmt(a)}</td><td>${signed(a-f)}</td></tr>`).join("")}</tbody></table></div>`:""}</section>`;
  }
  window.salesForecast={
    render,
    query(params,page){
      if(page==="predictions/channel")return false;
      const leads=page==="predictions/winback";
      if(leads)params.set("mode","winback");
      params.set("dimension",leads?"advertiser":state.dimension);
      params.set("horizon",state.width);
      return true;
    }
  };
})();
