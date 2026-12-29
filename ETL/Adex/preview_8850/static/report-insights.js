"use strict";

// Each headline uses the same values and coverage checks as the card beneath it.
const reportInsights=(()=>{
  const selections=new Map();
  const n=number.format;
  const channels=names=>names.length===1?names[0]:n(names.length)+" selected channels";
  const seconds=value=>value===0?"No FCT":n(value)+" sec";
  const move=(label,value)=>label+(value>0?" rose":" fell");
  const signed=value=>wholeMetric(value," sec",true);
  const next=(index,length)=>length<2?0:(index+1+Math.floor(Math.random()*(length-1)))%length;

  function banner(host,key,scope,items){
    host.querySelector(":scope > .report-story")?.remove();
    host.classList.toggle("has-story",items.length>0);
    if(!items.length)return;
    const shuffle=items.length>1;
    const box=node(shuffle?"button":"section","","report-story");
    const copy=node("span","","story-copy");
    const title=node("span","","story-title");
    const detail=node("span","","story-detail");
    copy.append(title,detail);
    copy.setAttribute("aria-live","polite");
    copy.setAttribute("aria-atomic","true");
    box.append(node("span",scope,"story-scope"),copy);
    const storageKey="adex:story:"+key;
    let index=selections.get(key);
    if(index==null){
      // Store only the position. Reload can offer a different fact without saving report data.
      let last=null;
      try{ last=sessionStorage.getItem(storageKey); }catch{}
      index=last==null?(key==="overview"?0:Math.floor(Math.random()*items.length)):next(Number(last)||0,items.length);
    }
    function show(i){
      index=i>=0&&i<items.length&&Number.isInteger(i)?i:0;
      const [text,value,description]=items[index];
      title.replaceChildren(text,value?" ":"",node("em",value));
      detail.textContent=description;
      selections.set(key,index);
      if(shuffle)try{ sessionStorage.setItem(storageKey,String(index)); }catch{}
    }
    if(shuffle){
      box.type="button";
      box.title="Show another insight";
      box.append(node("span",box.title,"story-action"));
      box.onclick=()=>show(next(index,items.length));
    }
    show(index);
    host.prepend(box);
  }

  function overview(host,{focus,cur,old,frac,prev,active,priorActive,count,rankNow,rankBefore,current,prior,gaps}){
    if(cur==null)return;
    const now=compactPeriod(current),then=prior&&compactPeriod(prior);
    const scope=focus+" · "+n(count)+(count===1?" reporting channel":" reporting channels")+(gaps?" · Recorded days only":"");
    const compare=(a,b)=>a+" in "+now+(b==null?"":" vs "+b+" in "+then)+".";
    const items=[];
    if(old>0&&cur!==old){
      items.push([move("FCT",cur-old),share.format(Math.abs(cur-old)/old),compare(seconds(cur),seconds(old))]);
    }else{
      items.push(["Total FCT",seconds(cur),then?compare(seconds(cur),seconds(old)):focus+" · "+now+"."]);
    }
    if(frac!=null){
      const change=prev!=null&&frac!==prev;
      items.push([change?move("FCT share",frac-prev):"Share of selected FCT",
        change?wholeMetric(Math.abs(frac-prev)*100," pp"):share.format(frac),
        compare(share.format(frac),prev==null?null:share.format(prev))]);
    }
    if(active||priorActive){
      const diff=active-priorActive;
      items.push(["Active advertisers",priorActive!=null&&diff?n(Math.abs(diff))+(diff>0?" more":" fewer"):n(active),
        compare(n(active),priorActive==null?null:n(priorActive))]);
    }
    if(rankNow&&rankBefore&&rankNow!==rankBefore){
      items.push(["FCT rank moved to","#"+rankNow,"Previously #"+rankBefore+" in "+then+". "+seconds(cur)+" in "+now+"."]);
    }
    banner(host,"overview",scope,items);
  }

  function heatmap(host,focus,grain,points,peak){
    const period={daily:"day",weekly:"week",monthly:"month"}[grain]||"month";
    const items=[];
    let up,down,matched=0,gains=0;
    for(const p of points){
      if(p.partial||!p.priorId||p.prior==null||p.current==null)continue;
      const diff=p.current-p.prior;
      matched++;
      if(diff>0)gains++;
      if(diff>(up?.diff??0))up={p,diff};
      if(diff<(down?.diff??0))down={p,diff};
    }
    const comparison=p=>seconds(p.current)+" in "+monthLabel(p.id)+" vs "+seconds(p.prior)+" in "+monthLabel(p.priorId)+".";
    for(const result of [up,down]){
      if(!result)continue;
      const {p,diff}=result;
      items.push([monthLabel(p.id)+(diff>0?" gained":" lost"),seconds(Math.abs(diff)),comparison(p)]);
    }
    if(matched>1&&gains){
      items.push(["FCT rose in",n(gains)+" of "+n(matched)+" "+period+"s","Compared with the same "+period+"s last year, using complete periods only."]);
    }
    if(peak){
      const label=monthLabel(peak.id);
      const detail=peak.priorId&&peak.prior!=null&&!peak.partial?comparison(peak):
        seconds(peak.current)+" recorded in "+label+(peak.partial?" (partial coverage).":".");
      items.push(["Highest FCT",label,detail]);
    }
    banner(host,"heatmap",focus+" · "+(grain||"monthly")+" FCT",items);
  }

  function matrix(host,dimension,names,rows,sums,comparable,filtered){
    const total=sums.reduce((sum,pair)=>sum+pair[0],0);
    let top,gain,loss;
    // Scan all matching rows, including rows that have not scrolled into view yet.
    for(const row of rows){
      const current=row.currentTotal;
      const prior=comparable?row.cells.reduce((sum,c)=>sum+c[1],0):null;
      const diff=comparable?current-prior:0;
      if(current>(top?.current??0))top={row,current,prior};
      if(diff>(gain?.diff??0))gain={row,current,prior,diff};
      if(diff<(loss?.diff??0))loss={row,current,prior,diff};
    }
    const items=[];
    const name=row=>row.label||"Unassigned";
    const detail=({row,current,prior})=>name(row)+" · "+seconds(current)+" this period"+
      (prior==null?"":" vs "+seconds(prior)+" last year")+".";
    if(top){
      if(rows.length>1)items.push(["Largest share of FCT",share.format(top.current/total),detail(top)]);
      if(names.length>1){
        const largest=Math.max(...top.row.cells.map(c=>c[0]));
        const i=top.row.cells.findIndex(c=>c[0]===largest);
        const previous=top.row.cells[i][1];
        items.push(["Top channel share",share.format(largest/top.current),
          name(top.row)+" · "+names[i]+" led with "+seconds(largest)+
          (comparable?" vs "+seconds(previous)+" last year":" of "+seconds(top.current))+"."]);
      }
      if(!items.length)items.push(["Current FCT",seconds(top.current),detail(top)]);
    }
    for(const result of [gain,loss]){
      if(result)items.push([rows.length>1?(result.diff>0?"Largest FCT gain":"Largest FCT drop"):"FCT change",
        signed(result.diff),detail(result)]);
    }
    banner(host,dimension,dimension+" · "+channels(names)+(filtered?" · Search results":""),items);
  }

  function advertisers(host,names,[,active,retained,lapsed,added],current,prior){
    if(active==null)return;
    const items=[];
    if(retained!=null&&prior){
      const before=retained+lapsed;
      const change=active-before;
      items.push(["Active advertisers",change?n(Math.abs(change))+(change>0?" more":" fewer"):"unchanged",
        n(active)+" in "+compactPeriod(current)+" vs "+n(before)+" in "+compactPeriod(prior)+"."]);
      if(before)items.push(["Advertiser retention",share.format(retained/before),
        n(retained)+" of "+n(before)+" advertisers returned. "+n(lapsed)+" did not return."]);
      if(active)items.push(["New to this period",share.format(added/active),
        n(added)+" of "+n(active)+" active advertisers had no FCT in "+compactPeriod(prior)+"."]);
    }else if(active){
      items.push(["Active advertisers",n(active),"Distinct advertisers in "+compactPeriod(current)+" across the selection."]);
    }
    banner(host,"advertisers","Advertisers · "+channels(names),items);
  }
  return {overview,heatmap,matrix,advertisers};
})();
