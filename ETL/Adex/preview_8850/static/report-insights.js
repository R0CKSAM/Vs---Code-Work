"use strict";

// Each headline uses the same values and coverage checks as the card beneath it.
const reportInsights=(()=>{
  const selections=new Map();
  const n=number.format;
  const channels=names=>names.length===1?names[0]:n(names.length)+" selected channels";

  const span=(style,text="")=>node("span",text,style);
  const sec=x=>n(x)+" sec";
  // A non-zero remainder must not read as a complete loss or full coverage.
  const pct=value=>value>=.995&&value<1?">99%":share.format(value);
  const periods=(prior,current)=>[prior?periodCaption(prior,true):null,periodCaption(current,false)];
  const delta=(a,b)=>a===b?"was unchanged":a===0?"rose from zero":
    (b>a?"rose ":"fell ")+pct(Math.abs(b-a)/a);
  function difference(a,b,unit){
    if(a===b)return "No change from the previous period.";
    const magnitude=Math.abs(b-a);
    const amount=n(magnitude);
    const label=magnitude<1||amount==="1"?unit.replace(/seconds|advertisers/,word=>word.slice(0,-1)):unit;
    if(magnitude<1)return (b>a?"Up":"Down")+" by less than 1 "+label+" from the previous period.";
    return amount+(b>a?" more ":" fewer ")+label+" than in the previous period.";
  }
  const advertiserCount=count=>n(count)+(count===1?" advertiser":" advertisers");
  function pointLabel(point,side=0){
    const id=side?point.priorId:point.id;
    const days=point.expected?.[side];
    const full=id.includes("W")?7:id.length===7?new Date(Date.UTC(+id.slice(0,4),+id.slice(5),0)).getUTCDate():1;
    return monthLabel(id)+(days&&days<full?" ("+days+(days===1?" day)":" days)"):"");
  }
  const tone=(a,b)=>a==null||a===b?"steady":b>a?"gain":"loss";
  const fact=(title,value,detail,chart,scope,direction="steady")=>({title,value,detail,chart,scope,direction});

  // Each chart carries raw values alongside its labels. Never parse rounded display text.
  function compare(labels,a,b,format=sec,kind="bars"){
    const rows=[a,b].flatMap((value,i)=>value==null?[]:[{label:labels[i],value,text:format(value)}]);
    return {kind,rows};
  }
  function portion(label,value,total,format=n,kind="portion"){
    return {kind,rows:[{label,value:value/total,text:format(value)+" of "+format(total)}]};
  }
  // These are parts of one advertiser base, not two periods of growth.
  function advertiserMix(total,retained,otherLabel){
    const row=(label,count)=>({label,value:count/total,text:n(count)});
    return {kind:"portion",rows:[row("Both periods",retained),row(otherLabel,total-retained)]};
  }
  // Two endpoints, on the same zero-based scale as the paired bars.
  function connector(rows,maximum){
    const svg=document.createElementNS("http://www.w3.org/2000/svg","svg");
    svg.setAttribute("viewBox","0 0 100 54");
    svg.setAttribute("aria-hidden","true");
    const [a,b]=rows.map(r=>47-40*r.value/maximum);
    function draw(tag,props){
      const shape=document.createElementNS(svg.namespaceURI,tag);
      for(const [name,value] of Object.entries(props))shape.setAttribute(name,value);
      svg.append(shape);
    }
    draw("path",{d:"M7 "+a+" L93 "+b+" V48 H7 Z",fill:"currentColor",opacity:".09"});
    draw("line",{x1:7,x2:93,y1:a,y2:b,stroke:"currentColor","stroke-width":3});
    draw("circle",{cx:7,cy:a,r:5,fill:"white",stroke:"currentColor","stroke-width":3});
    draw("circle",{cx:93,cy:b,r:6,fill:"currentColor"});
    return svg;
  }
  function chartView({kind,rows,series}){
    const chart=span("story-visual story-"+kind);
    const maximum=Math.max(...rows.map(r=>Math.abs(r.value)),1);
    for(const {label,value,text} of rows){
      const row=span("story-reading");
      const mark=span("story-mark");
      mark.setAttribute("aria-hidden","true");
      const size=["rings","portion","split"].includes(kind)?value:Math.abs(value)/maximum;
      mark.style.setProperty("--amount",Math.min(1,size)*100+"%");
      if(kind==="margin")mark.classList.add(value<0?"behind":"ahead");
      row.append(span("story-date",label),span("story-number",text),mark);
      chart.append(row);
    }
    if(kind==="slope")chart.firstChild.after(connector(rows,maximum));
    if(series){
      const plot=span("story-columns");
      plot.setAttribute("aria-hidden","true");
      const max=series.reduce((m,p)=>Math.max(m,p.current??0),0);
      for(const point of series){
        const bar=span(point.current===max?"is-peak":"");
        bar.style.setProperty("--amount",100*(point.current??0)/max+"%");
        bar.title=pointLabel(point)+" · "+sec(point.current);
        plot.append(bar);
      }
      chart.append(plot);
    }
    return chart;
  }

  const designs=["classic","executive","midnight","editorial","breakdown","compact"];
  // Draw without replacement. Only the two last positions survive a page reload.
  function draw(deck,length,last,avoid){
    if(!deck.length){
      for(let i=0;i<length;i++)deck.push(i);
    }
    let choices=deck.filter(i=>i!==last&&i!==avoid);
    if(!choices.length)choices=deck.filter(i=>i!==last);
    if(!choices.length)choices=deck;
    const index=choices[Math.floor(Math.random()*choices.length)];
    deck.splice(deck.indexOf(index),1);
    return index;
  }

  function selection(key,length,refresh=false){
    const storageKey="adex:story:"+key;
    let state=selections.get(key);
    if(!state){
      let saved=[];
      try{ saved=(sessionStorage.getItem(storageKey)||"").split(",").map(Number); }catch{}
      state={facts:[],styles:[],index:saved.length===2?saved[0]:null,style:saved[1]};
      selections.set(key,state);
    }else if(state.length===length&&!refresh)return state;
    if(state.length!==length){
      state.facts=[];
      state.styles=[];
    }
    state.length=length;
    state.index=draw(state.facts,length,state.index);
    const neighbour=key==="overview"?"heatmap":key==="heatmap"?"overview":null;
    state.style=draw(state.styles,designs.length,state.style,selections.get(neighbour)?.style);
    try{sessionStorage.setItem(storageKey,[state.index,state.style].join(","));}catch{}
    return state;
  }

  function changeBadge({kind,rows}){
    if(rows.length!==2||kind==="margin"||kind==="portion")return null;
    const [a,b]=rows.map(row=>row.value);
    if(kind==="rank"){
      const count=Math.abs(a-b);
      return [(a>b?"↑ ":"↓ ")+count,count===1?"Rank place":"Rank places"];
    }
    if(kind==="rings")return [wholeMetric((b-a)*100," pp",true),"Share change"];
    // Keep the full headline if there is no baseline or the rate needs more space.
    if(!a)return null;
    const rate=pct(Math.abs(b-a)/a);
    if(rate.length>6)return null;
    const sign=b===a?"":/^[<>]/.test(rate)?(b>a?"↑ ":"↓ "):(b>a?"+":"−");
    return [sign+rate,comparisonMode()==="yoy"?"Year over year":"Period change"];
  }

  // Only these static icon paths go into the SVG. Report values stay in text nodes.
  const insightMarks={
    classic:`<path fill="currentColor" d="M13 2Q15 14 26 16Q15 18 13 30Q11 18 1 16Q11 14 13 2Z"/>
      <path fill="var(--highlight-light)" d="M13 2V16H1Q11 14 13 2ZM13 16H26Q15 18 13 30Z"/>
      <path fill="currentColor" d="M25 0Q26 6 31 7Q26 8 25 14Q24 8 19 7Q24 6 25 0ZM24 21Q25 25 29 26Q25 27 24 31Q23 27 19 26Q23 25 24 21Z"/>`,
    executive:`<path stroke="currentColor" stroke-width="3.4" stroke-linecap="round" d="M7 24v-6m8 6V12m8 12V8"/>
      <path fill="#acffdc" d="M7 2Q8 7 13 8Q8 9 7 14Q6 9 1 8Q6 7 7 2Z"/>`,
    midnight:`<ellipse cx="16" cy="16" rx="16" ry="7" transform="rotate(-36 16 16)" stroke="currentColor" stroke-width="1.6" fill="none"/>
      <path fill="currentColor" d="M16 3Q18 14 27 16Q18 18 16 29Q14 18 5 16Q14 14 16 3Z"/>
      <circle cx="26" cy="8" r="2.4" fill="white"/>`,
    editorial:`<path stroke="currentColor" stroke-width="2.4" stroke-linecap="round" d="M16 2v28M2 16h28M6 6l20 20M6 26 26 6M11 5l10 22M5 11l22 10M5 21l22-10M11 27 21 5"/>
      <circle cx="16" cy="16" r="3" fill="#fff6e6"/>`,
    breakdown:`<path fill="currentColor" d="m16 2 15 8-15 8L1 10Z"/>
      <path stroke="currentColor" stroke-linejoin="round" fill="none" stroke-width="3" d="m2 16 14 7 14-7M2 22l14 7 14-7"/>`,
    compact:`<path stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" fill="none" d="M2 16h6l4-11 6 22 5-17 3 6h4"/>`
  };

  function fit(box){
    const body=box.firstElementChild;
    const style=getComputedStyle(box);
    const room=box.clientHeight-parseFloat(style.paddingTop)-parseFloat(style.paddingBottom);
    if(!body||room<=0)return;
    delete box.dataset.fit;
    for(const step of ["snug","dense","scroll"]){
      if(body.getBoundingClientRect().height<=room+0.5)break;
      box.dataset.fit=step;
    }
  }

  function banner(host,key,scope,items){
    const previous=host.previousElementSibling;
    if(previous?.dataset.insight===key)previous.remove();
    if(!items.length)return;
    const box=node("section","","report-story");
    box.dataset.insight=key;
    box.setAttribute("aria-label","AI Insights · "+scope);
    const body=span("story-body");
    body.setAttribute("aria-live","polite");
    body.setAttribute("aria-atomic","true");
    const refresh=node("button","","story-action");
    refresh.type="button";
    refresh.title=items.length>1?"Refresh insight":"Refresh insight design";
    refresh.setAttribute("aria-label",refresh.title+" · "+scope);
    refresh.innerHTML='<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M20 10a8.3 8.3 0 1 0-.9 6M20 4.8V10h-5.2" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><path fill="currentColor" d="M11.6 7.2c.8 3.3 1.4 4 4.7 4.8-3.3.8-3.9 1.5-4.7 4.8C10.8 13.5 10.1 12.8 7 12c3.1-.8 3.8-1.5 4.6-4.8Z"/></svg>';
    box.append(body,refresh);
    function show(shuffle){
      const {index,style}=selection(key,items.length,shuffle);
      const {title,value,detail,scope:subject=scope,chart,direction}=items[index];
      const design=designs[style];
      box.dataset.design=design;
      box.dataset.direction=direction;
      const copy=span("story-copy");
      const topic=span("story-scope");
      const tag=span("story-tag","AI Insights");
      tag.insertAdjacentHTML("afterbegin",`<svg viewBox="0 0 32 32" aria-hidden="true">${insightMarks[design]}</svg>`);
      topic.append(tag,span("story-subject",subject));
      const badge=design==="classic"?null:changeBadge(chart);
      const headline=span("story-title",title);
      if(!badge&&value)headline.append(" ",node("em",value));
      copy.append(topic,headline,span("story-detail",detail));
      const visual=chartView(chart);
      body.replaceChildren(copy,visual);
      if(badge){
        const metric=span("story-metric");
        const amount=span("story-amount",badge[0]);
        if(badge[0].length>5)amount.classList.add("long-value");
        const label=span("story-caption",badge[1]);
        metric.append(amount,label);
        if(design==="midnight")headline.prepend(metric," ");
        else{
          if(design==="breakdown")metric.prepend(span("story-current","Current"),span("story-now",chart.rows[1].text));
          visual.before(metric);
        }
      }
    }
    refresh.onclick=()=>{
      show(true);
      fit(box);
      body.scrollTop=0;
      if(!matchMedia("(prefers-reduced-motion: reduce)").matches){
        refresh.firstChild.animate([{transform:"rotate(0)"},{transform:"rotate(360deg)"}],{duration:480,easing:"ease-out"});
      }
    };
    show(false);
    host.before(box);
    return box;
  }

  // A missing row counts as zero only when the source covers that period.
  function breakdown(rows,comparable,read=row=>row){
    let gain,loss,top;
    for(const row of rows||[]){
      const [name,current,prior]=read(row);
      if(!name)continue;
      const now=current??0,before=prior??0,diff=now-before;
      if(now>(top?.now??0))top={name,now,before};
      else if(now===top?.now)top.tied=true;
      if(!comparable)continue;
      if(diff>(gain?.diff??0))gain={name,now,before,diff};
      else if(diff===gain?.diff)gain.tied=true;
      if(diff<(loss?.diff??0))loss={name,now,before,diff};
      else if(diff===loss?.diff)loss.tied=true;
    }
    return {top,gain,loss};
  }
  function highlights(stats,scope,total,comparable,labels){
    const items=[];
    for(const entry of [stats.gain,stats.loss]){
      if(!entry)continue;
      const {name,now,before,diff}=entry;
      const movement=diff>0?"gain":"drop";
      const short=name.length<=38;
      items.push(fact(short?name+" FCT":"Ad volume",delta(before,now),
        (short?"":name+" · ")+difference(before,now,"seconds"),
        compare(labels,before,now,sec,before&&now?"slope":"bars"),
        scope+(entry.tied?" · Joint largest ":" · Largest ")+movement+" in seconds",tone(before,now)));
    }
    const top=stats.top;
    if(top&&total>0){
      const detail=top.name+(comparable?" · "+sec(top.before)+" previously, "+sec(top.now)+" now.":"");
      items.push(fact(top.tied?"Joint leader":"Top contributor",pct(top.now/total)+" of FCT",detail,
        portion(labels[1],top.now,total,sec),scope));
    }
    return items;
  }

  function activeFact(labels,before,active){
    return fact("Active advertisers",before==null?n(active):delta(before,active),
      before==null?"Distinct advertisers with recorded FCT.":difference(before,active,"active advertisers"),
      compare(labels,before,active,n),undefined,tone(before,active));
  }

  function overview(host,{focus,cur,old,frac,prev,active,priorActive,count,rankNow,rankBefore,
      current,prior,total,oldTotal,groups,clients,zones,impact,rival,rivalPrior}){
    if(cur==null)return banner(host,"overview",focus,[]);
    const items=[];
    const labels=periods(prior,current);
    const combined=count>1&&prior&&oldTotal!=null;
    const context=combined?" Across "+n(count)+" channels, FCT "+delta(oldTotal,total)+".":"";
    items.push(fact(focus+" ad volume",old==null?sec(cur):delta(old,cur),
      old==null?comparisonMode()==="none"?"Current period only.":"No comparable period available.":difference(old,cur,"seconds")+context,
      old==null&&total>0?portion(labels[1],cur,total,sec):compare(labels,old,cur),focus,tone(old,cur)));
    if(combined&&frac!=null&&prev!=null){
      const shift=100*(frac-prev);
      const points=wholeMetric(Math.abs(shift));
      items.push(fact("FCT share",shift===0?"was unchanged":(shift>0?"up ":"down ")+points+" percentage "+(points==="1"?"point":"points"),
        focus+" accounted for "+pct(frac)+" of ad seconds on the "+n(count)+" channels.",
        compare(labels,prev,frac,pct,"rings"),focus,tone(prev,frac)));
    }
    if(rival){
      const gap=cur-(rival[1]??0);
      const before=rivalPrior?old-(rival[2]??0):null;
      const position=x=>x===0?"Tied":sec(Math.abs(x))+(x>0?" ahead":" behind");
      const detail=before==null?sec(cur)+" on "+focus+" vs "+sec(rival[1]??0)+" on "+rival[0]+".":
        before===gap?"The gap was unchanged from the previous period.":
        "The gap shifted by "+sec(Math.abs(gap-before))+" in favour of "+(gap>before?focus:rival[0])+".";
      items.push(fact(focus+" is",position(gap).toLowerCase(),detail,
        compare(labels,before,gap,position,"margin"),focus+" vs "+rival[0],tone(0,gap)));
    }
    if(active||priorActive)items.push(activeFact(labels,priorActive,active));
    if(priorActive&&active){
      const average=(i,count)=>groups.reduce((sum,r)=>sum+r[i],0)/count;
      const a=average(2,priorActive),b=average(3,active);
      items.push(fact("Average FCT per advertiser",delta(a,b),difference(a,b,"seconds per active advertiser"),
        compare(labels,a,b,sec,"slope"),focus,tone(a,b)));
    }
    for(const [label,rows] of [["Category",impact?.category],["Master agency",impact?.master_agency],
        ["Zone",zones],["Advertiser",clients],["Brand",impact?.brand]]){
      const stats=breakdown(rows,prior);
      const facts=highlights(stats,focus+" · "+label,cur,prior,labels);
      if(facts.length)items.push(facts[stats.loss&&stats.gain&&-stats.loss.diff>stats.gain.diff?1:0]);
    }
    if(combined)items.push(fact("Combined FCT",delta(oldTotal,total),difference(oldTotal,total,"FCT seconds"),
      compare(labels,oldTotal,total),"All selected channels",tone(oldTotal,total)));
    if(combined&&rankNow&&rankBefore&&rankNow!==rankBefore){
      const places=Math.abs(rankBefore-rankNow);
      items.push(fact("FCT rank", (rankNow<rankBefore?"up ":"down ")+places+(places===1?" place":" places"),
        focus+" recorded "+sec(cur)+" of FCT and ranked #"+rankNow+" of "+n(count)+".",
        compare(labels,rankBefore,rankNow,x=>"#"+x,"rank"),focus,tone(rankNow,rankBefore)));
    }
    for(const [group,buyers,a,b] of groups){
      if(!buyers)continue;
      const returned=group==="Retained",lost=group==="Lapsed";
      if(returned){
        items.push(fact("Returning advertisers’ FCT",delta(a,b),
          advertiserCount(buyers)+" ran ads in both periods. "+difference(a,b,"seconds"),
          compare(labels,a,b),focus,tone(a,b)));
      }else{
        const base=lost?old:cur;
        if(!base)continue;
        const value=lost?a:b;
        items.push(fact(lost?"Lapsed advertisers accounted for":"Added advertisers accounted for",pct(value/base)+" of FCT",
          advertiserCount(buyers)+(lost?" ran ads in the previous period only.":" ran ads this period but not in the previous period."),
          portion(labels[lost?0:1],value,base,sec,"split"),focus+" · "+(lost?"Share of prior FCT":"Share of current FCT"),tone(a,b)));
      }
    }
    banner(host,"overview",focus,items);
  }

  function heatmap(host,focus,grain,points,peak,range){
    const period={daily:"day",weekly:"week",monthly:"month"}[grain]||"month";
    const windowLabel=range?periodCaption(range,false):points.length?dateLabel(points[0].id,points.at(-1).id):"";
    const items=[];
    let up,down,matched=0,gains=0,losses=0;
    for(const p of points){
      if(!p.priorId||p.prior==null||p.current==null)continue;
      const diff=p.current-p.prior;
      matched++;
      if(diff>0)gains++;
      if(diff<0)losses++;
      if(diff>(up?.diff??0))up={p,diff};
      else if(diff===up?.diff)up.tied=true;
      if(diff<(down?.diff??0))down={p,diff};
      else if(diff===down?.diff)down.tied=true;
    }
    for(const result of [up,down]){
      if(!result)continue;
      const {p,diff}=result;
      const labels=[pointLabel(p,1),pointLabel(p)];
      items.push(fact(labels[1]+" FCT",delta(p.prior,p.current),difference(p.prior,p.current,"seconds")+
        (matched>1?(result.tied?" Joint largest ":" Largest ")+(grain||"monthly")+" "+(diff>0?"gain":"drop")+" in seconds.":""),compare(labels,p.prior,p.current),focus,tone(p.prior,p.current)));
    }
    if(matched>1){
      items.push(fact("FCT rose in",pct(gains/matched)+" of "+period+"s",
        n(gains)+" higher, "+n(losses)+" lower and "+n(matched-gains-losses)+" unchanged across matched "+period+"s.",
        portion(windowLabel,gains,matched,n,"split")));
    }
    if(peak?.current>0){
      const label=pointLabel(peak);
      const tied=points.some(p=>p.id!==peak.id&&p.current===peak.current);
      const prior=peak.priorId&&peak.prior!=null?peak.prior:null;
      const detail=prior==null?"Highest FCT in the selected period.":
        "FCT "+delta(prior,peak.current)+" vs "+pointLabel(peak,1)+" ("+sec(prior)+").";
      const chart=compare([null,label],null,peak.current);
      if(points.length>1&&points.length<=60&&points.every(point=>point.current!=null)){
        chart.kind="trend";
        chart.series=points;
        chart.rows[0].label=windowLabel;
        chart.rows[0].text="Peak "+sec(peak.current);
      }
      items.push(fact((tied?"Joint peak ":"Peak ")+period,label,detail,chart));
    }
    banner(host,"heatmap",focus+" · "+(grain||"monthly")+" FCT",items);
  }

  function matrix(host,dimension,names,rows,sums,comparable,filtered,focusCovered,focusComparable,prior,current){
    const labels=periods(prior,current);
    const scope=dimension+(filtered?" · Search results":"");
    const items=[];
    if(rows.length===1){
      // Within one result, a "top contributor" would always have 100% share.
      const row=rows[0],name=row.label||"Unassigned";
      function volume(subject,now,before,matched){
        if(!now&&!(matched&&before))return;
        const base=matched?before:null;
        items.push(fact("FCT",matched?delta(base,now):sec(now),
          name+" · "+(matched?difference(base,now,"seconds"):"Prior period unavailable."),
          compare(labels,base,now),dimension+" · "+subject,tone(base,now)));
      }
      if(focusCovered)volume(names[0],...row.cells[0],focusComparable);
      if(names.length>1){
        volume(channels(names),row.currentTotal,row.cells.reduce((sum,c)=>sum+c[1],0),comparable);
        if(focusCovered&&row.currentTotal>0){
          const value=row.cells[0][0];
          items.push(fact(names[0]+" share",pct(value/row.currentTotal)+" of FCT",
            name+" · Across "+channels(names)+".",portion(labels[1],value,row.currentTotal,sec),dimension));
        }
      }
      return banner(host,dimension,scope,items);
    }
    // Scan all matches, including rows outside the rendered page.
    if(focusCovered){
      const stats=breakdown(rows,focusComparable,r=>[r.label||"Unassigned",...r.cells[0]]);
      items.push(...highlights(stats,scope+" · "+names[0],sums[0][0],focusComparable,labels));
    }
    if(names.length>1){
      const stats=breakdown(rows,comparable,r=>[r.label||"Unassigned",r.currentTotal,comparable?r.cells.reduce((s,c)=>s+c[1],0):null]);
      items.push(...highlights(stats,scope+" · "+channels(names),sums.reduce((s,c)=>s+c[0],0),comparable,labels));
    }
    return banner(host,dimension,scope,items);
  }

  function advertisers(host,names,[,active,retained,lapsed,added],current,prior,focusChannel){
    if(active==null)return banner(host,"advertisers","",[]);
    const labels=periods(prior,current);
    const before=retained!=null&&prior?retained+lapsed:null;
    const items=[activeFact(labels,before,active)];
    const onChannels=names.length===1?"on "+names[0]:"on any of the "+n(names.length)+" selected channels";
    if(before)items.push(fact(n(retained)+" of "+advertiserCount(before),"returned",
      pct(retained/before)+" of advertisers from the previous period ran ads again this period.",
      advertiserMix(before,retained,"Previous only")));
    if(before!=null&&active)items.push(fact("This period,",advertiserCount(active)+" ran ads",
      added===0?"All of them also advertised in the previous period.":
        n(added)+" ("+pct(added/active)+") ran no ads "+onChannels+" in the previous period.",
      advertiserMix(active,retained,"This period only")));
    if(focusChannel){
      const {now,before,comparable,name}=focusChannel;
      const ids=new Set([...now.keys(),...before.keys()]);
      const stats=breakdown(ids,comparable,id=>[id.toUpperCase(),now.get(id),before.get(id)]);
      items.push(...highlights(stats,name+" · Advertiser",Array.from(now.values()).reduce((s,v)=>s+v,0),comparable,labels));
    }
    banner(host,"advertisers","Advertisers · "+channels(names),items);
  }
  return {overview,heatmap,matrix,advertisers,fit};
})();
