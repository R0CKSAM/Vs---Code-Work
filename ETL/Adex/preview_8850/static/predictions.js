// Only numeric values and ISO calendar dates from the predictions endpoint are rendered.
(() => {
  const labels = {daily:"Daily", weekly:"Weekly", monthly:"Monthly", yearly:"Yearly"};
  const spans = {daily:"Next 7 days", weekly:"Next 4 full weeks", monthly:"Next 6 full months", yearly:"Next calendar year"};
  const format = new Intl.NumberFormat("en-IN").format;
  const date = (iso, opts={day:"numeric",month:"short",year:"numeric"}) =>
    new Date(iso+"T00:00:00Z").toLocaleDateString("en-GB",{...opts,timeZone:"UTC"});
  function range(start,end){
    if(start===end)return date(start);
    const year=start.slice(0,4)===end.slice(0,4);
    const month=start.slice(0,7)===end.slice(0,7);
    return date(start,{day:"numeric",month:month?undefined:"short",year:year?undefined:"numeric"})+" – "+date(end);
  }
  function period(row,mode,short=false,prior=false){
    const start=prior?row.priorStart:row.start;
    if(mode==="daily" && !short)return date(start,{weekday:"short",day:"numeric",month:"short"});
    if(mode==="weekly" && !short)return range(start,prior?row.priorEnd:row.end);
    return date(start,mode==="daily"||mode==="weekly"?{day:"numeric",month:"short"}:
      {month:"short",year:short?undefined:"numeric"});
  }
  const sum=(rows,field)=>rows.reduce((total,r)=>total+r[field],0);
  const signed=value=>value>0?"+"+format(value):format(value);
  function change(now,was){
    if(was==null)return "—";
    if(was===0)return now?"From zero":"0%";
    const diff=100*(now-was)/was;
    return diff && Math.abs(diff)<1?(diff>0?"↑":"↓")+" <1%":signed(Math.round(diff))+"%";
  }

  function chart(rows,mode){
    // A shared zero baseline keeps both series comparable, including the peak.
    const peak=Math.max(...rows.map(r=>Math.max(r.estimate,r.actual||0)),1);
    const tick=10**Math.floor(Math.log10(peak));
    const scale=Math.ceil(peak/tick*2)*tick/2;
    const height=value=>160*value/scale;
    return rows.map(r=>{
      const caption=period(r,mode,true);
      const actual=r.actual==null?"No complete comparison":format(r.actual)+" sec last year";
      const bar=(n,x,cls)=>n==null?"":`<rect class="${cls}" x="${x}" y="${166-height(n)}" width="29" height="${height(n)}" rx="4"/>`;
      return `<button type="button" class="fc-group" aria-pressed="false" aria-label="${period(r,mode)}, projected ${format(r.estimate)} seconds. ${actual}" title="${period(r,mode)} · ${format(r.estimate)} sec projected · ${actual}">
        <b>${format(r.estimate)}</b>
        <svg viewBox="0 0 100 170" preserveAspectRatio="none" aria-hidden="true">
          ${bar(r.actual,19,"fc-base")}${bar(r.estimate,52,"fc-projected")}
        </svg><span>${caption}</span></button>`;
    }).join("");
  }

  let mode="daily";
  window.renderPredictions=(cards,data,exportTable)=>{
    const root=document.createElement("div");
    root.className="forecast";
    cards.append(root);
    if(data.message){
      const message=document.createElement("p");
      message.className="fc-panel";
      message.textContent=data.message;
      root.append(message);
      return;
    }
    root.innerHTML=`<div class="fc-top">
      <div><strong>India TV · FCT forecast</strong>
      <div>${data.replay?"Historical replay":"Data"} through <b>${date(data.cutoff)}</b>${data.lag?" · "+data.lag+" unreported days before today":""} · Choose an earlier end date to replay.</div></div>
      <div role="group" aria-label="Forecast period" class="fc-modes">
        ${Object.entries(labels).map(([id,title])=>`<button type="button" data-horizon="${id}">${title}</button>`).join("")}
      </div></div><div class="fc-output"></div>`;
    const buttons=root.querySelectorAll("[data-horizon]");
    const output=root.querySelector(".fc-output");
    function render(){
      buttons.forEach(b=>b.setAttribute("aria-pressed",String(b.dataset.horizon===mode)));
      const {rows,samples,error}=data.views[mode];
      const start=rows[0].start,end=rows.at(-1).end;
      const total=sum(rows,"estimate"),matched=rows.filter(r=>r.actual!=null);
      const base=sum(matched,"actual"),now=sum(matched,"estimate"),delta=now-base;
      const complete=matched.length===rows.length;
      const peak=rows.reduce((a,b)=>b.estimate>a.estimate?b:a);
      const bottom=rows.reduce((a,b)=>b.estimate<a.estimate?b:a);
      const calendar=mode==="monthly"||mode==="yearly";
      const comparison=calendar?"Same months last year":"Same weekdays 52 weeks earlier";
      const outlook=delta===0?"Level with last year":`${format(Math.abs(delta))} sec ${delta>0?"above":"below"} last year`;
      const detail=complete?`${outlook} · ${change(now,base)}`:
        matched.length?`${change(now,base)} vs last year · ${matched.length} of ${rows.length} ${calendar?"months":"periods"} matched`:
        "No complete periods to compare with last year";
      const result=error==null?"Limited history":format(error)+"%";
      const assessment=error==null?"Insufficient historical data to measure error reliably.":
        `Across ${samples} past forecasts of this length. Lower is better.`;
      const top=period(peak,mode);
      output.innerHTML=`<div class="fc-hero">
        <div><div class="fc-eyebrow"><span aria-hidden="true">✦</span> AI Insights · ${spans[mode]}</div>
          <div class="fc-amount">${format(total)} <small>sec projected</small></div>
          <div>${range(start,end)}</div><div class="fc-diff">${detail}</div>
        </div>
        <div><div class="fc-eyebrow">${peak.estimate===bottom.estimate?"Steady outlook":"Highest projection"}</div>
          <strong>${peak.estimate===bottom.estimate?"All periods equal":top}</strong>
          <div>${format(peak.estimate)} sec${peak.estimate!==bottom.estimate?` · ${format(peak.estimate-bottom.estimate)} more than ${period(bottom,mode)}`:" each"}</div>
        </div>
        <div><div class="fc-eyebrow">Historical forecast error</div>
          <strong>${result}</strong><div>${assessment}</div>
        </div>
      </div>
      <div class="fc-panel fc-visual">
        <div class="fc-head"><strong>Projected FCT by ${mode==="weekly"?"week":calendar?"month":"day"}</strong>
          <div class="fc-key"><span>${comparison}</span><span>Forecast</span></div>
        </div>
        <div class="fc-scroll"><div class="fc-chart ${mode}">${chart(rows,mode)}</div></div>
        <div class="fc-reading" aria-live="polite"></div>
      </div>
      <div class="fc-panel fc-breakdown">
        <div class="fc-head"><strong>Forecast breakdown</strong><span>FCT in seconds</span></div>
        <div class="fc-scroll"><table><thead><tr><th>Forecast period</th><th>Last year</th><th>Projected</th><th>Change (sec)</th><th>Change (%)</th></tr></thead>
        <tbody>${rows.map(r=>`<tr><th scope="row">${period(r,mode)}</th><td>${r.actual==null?"—":format(r.actual)}</td>
          <td>${format(r.estimate)}</td><td>${r.actual==null?"—":signed(r.estimate-r.actual)}</td>
          <td><b class="${r.actual==null||r.estimate===r.actual?"":r.estimate>r.actual?"fc-up":"fc-down"}">${change(r.estimate,r.actual)}</b></td></tr>`).join("")}</tbody>
        <tfoot><tr><th>Total</th><td>${complete?format(base):"—"}</td><td>${format(total)}</td><td>${complete?signed(delta):"—"}</td><td>${complete?change(now,base):"—"}</td></tr></tfoot></table></div>
      </div>
      <details class="fc-panel fc-about"><summary>How the forecast works · ${data.averages[2].days} days of training data</summary>
      <p>The selected end date sets the history cutoff. With the latest data, projections start on the first full period from today in India or after that cutoff, whichever is later. Choosing an earlier end date replays the forecast from that point.</p>
      <p>For each future Monday we blend the previous 2, 4 and 16 weeks of Mondays, and repeat for the other weekdays. Recent shifts matter most at first. Longer projections move toward the 16-week weekday average. When either recent reading is missing, we use the four-week average for that weekday.</p>
      <p>${data.recent} of the last 56 days were recorded. A reported day without matching FCT counts as zero. Missing days are excluded from averages and prevent a full prior comparison. Weeks begin Monday. The comparison uses ${comparison.toLowerCase()}, independent of the dashboard’s previous range.</p>
      <p>We replay up to eight earlier forecasts using only data available at each cutoff. Error is the sum of absolute errors in period totals divided by total actual FCT. We require at least three complete tests and positive actual volume. Campaigns and exceptional events can change future demand.</p></details>`;
      const trend=document.createElement("div");
      trend.className="fc-trend";
      trend.innerHTML="<b>Recent FCT per recorded day</b>"+data.averages.map(a=>
        `<span title="${a.days} recorded days">Last ${a.weeks} weeks <b>${format(a.average)} sec</b></span>`).join("");
      output.querySelector(".fc-hero").append(trend);
      const groups=output.querySelectorAll(".fc-group");
      function inspect(i){
        const r=rows[i];
        groups.forEach((g,j)=>g.setAttribute("aria-pressed",String(i===j)));
        output.querySelector(".fc-reading").innerHTML=`<strong>${range(r.start,r.end)} · ${format(r.estimate)} sec projected</strong>
          <span>${range(r.priorStart,r.priorEnd)} · ${r.actual==null?"Incomplete history":format(r.actual)+" sec recorded"}</span>
          <b>${change(r.estimate,r.actual)}</b>`;
      }
      groups.forEach((b,i)=>{
        b.onclick=b.onfocus=b.onmouseenter=()=>inspect(i);
      });
      inspect(rows.indexOf(peak));
      exportTable([["Channel","Forecast as of","View","Start","End","Projected FCT (sec)","Prior start","Prior end","Prior FCT (sec)","Change (sec)","Change (%)"],
        ...rows.map(r=>["India TV",data.cutoff,labels[mode],r.start,r.end,r.estimate,r.priorStart,r.priorEnd,r.actual,r.actual==null?null:r.estimate-r.actual,
        r.actual?Number((100*(r.estimate/r.actual-1)).toFixed(2)):null])]);
    }
    buttons.forEach(b=>b.onclick=()=>{mode=b.dataset.horizon;render();});
    render();
  };
})();
