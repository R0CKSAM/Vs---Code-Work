"use strict";

// Each headline uses the same values and coverage checks as the card beneath it.
const reportInsights=(()=>{
  const selections=new Map();
  const n=number.format;
  const channels=names=>names.length===1?names[0]:n(names.length)+" selected channels";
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
    const topic=node("span","","story-scope");
    const counter=node("span","","story-position");
    box.append(topic,copy);
    box.title="Calculated from filtered dashboard data.";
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
      const [text,value,description,subject=scope]=items[index];
      topic.textContent="AI Insights · "+subject;
      counter.textContent=(index+1)+" / "+items.length;
      title.replaceChildren(text,value?" ":"",node("em",value));
      detail.textContent=description;
      selections.set(key,index);
      if(shuffle)try{ sessionStorage.setItem(storageKey,String(index)); }catch{}
    }
    if(shuffle){
      box.type="button";
      box.title="Show next insight · "+box.title;
      box.append(counter,node("span","Show next insight","story-action"));
      box.onclick=()=>show((index+1)%items.length);
    }
    show(index);
    host.prepend(box);
  }

  const seconds=value=>n(value)+(value===1?" second":" seconds");
  const change=diff=>n(Math.abs(diff))+(diff>0?" more":" fewer")+" ad "+(Math.abs(diff)===1?"second":"seconds");
  const percent=(a,b)=>a>0&&a!==b?" ("+share.format(Math.abs(b-a)/a)+(b>a?" more":" less")+")":"";
  const periodPair=(a,b,prior,current)=>compactPeriod(prior)+" · "+a+"  →  "+compactPeriod(current)+" · "+b;
  const pair=(a,b)=>seconds(a)+" last year, "+seconds(b)+" this period"+percent(a,b)+".";
  const countChange=d=>d===0?"unchanged":n(Math.abs(d))+(d>0?" more":" fewer");

  // A missing row counts as zero only when the source covers that period.
  function breakdown(rows,comparable,read=row=>row){
    let gain,loss,top;
    for(const row of rows||[]){
      const [name,current,prior]=read(row);
      if(!name)continue;
      const now=current??0,before=prior??0,diff=now-before;
      if(now>(top?.now??0))top={name,now,before};
      if(!comparable)continue;
      if(diff>(gain?.diff??0))gain={name,now,before,diff};
      if(diff<(loss?.diff??0))loss={name,now,before,diff};
    }
    return {top,gain,loss};
  }
  function highlights(stats,scope,total,comparable){
    const items=[];
    for(const entry of [stats.gain,stats.loss]){
      if(!entry)continue;
      const {name,now,before,diff}=entry;
      items.push([diff>0?"Largest FCT increase":"Largest FCT drop",seconds(Math.abs(diff)),
        name+" · "+pair(before,now),scope]);
    }
    const top=stats.top;
    if(top&&total>0){
      items.push(["Largest share of FCT",share.format(top.now/total),top.name+" · "+
        (comparable?pair(top.before,top.now):seconds(top.now)+" of "+seconds(total)+" this period."),scope]);
    }
    return items;
  }

  function overview(host,{focus,cur,old,frac,prev,active,priorActive,count,rankNow,rankBefore,
      current,prior,total,oldTotal,groups,clients,zones,impact,rival,rivalPrior}){
    if(cur==null)return;
    const items=[];
    const compare=(a,b)=>periodPair(a,b,prior,current);
    if(old!=null){
      items.push([focus+(cur===old?" FCT was":" aired"),cur===old?"unchanged":change(cur-old),
        compare(seconds(old),seconds(cur))+percent(old,cur)]);
    }else{
      items.push([focus+" FCT",seconds(cur),compactPeriod(current)+" · No comparable period last year."]);
    }
    if(frac!=null&&prev!=null&&count>1){
      const a=share.format(prev),b=share.format(frac);
      const per100=x=>x>0&&x<.005?"less than 1":n(x*100);
      items.push([focus+"’s share "+(a===b?"stayed near":frac>prev?"rose from":"fell from"),a===b?b:a+" to "+b,
        "Out of every 100 seconds of ads on the selected channels, "+focus+" accounted for about "+
        per100(prev)+" last year and "+per100(frac)+" this period."]);
    }
    if(rival){
      const gap=cur-(rival[1]??0);
      const position=x=>x===0?"tied":seconds(Math.abs(x))+(x>0?" ahead":" behind");
      const before=rivalPrior?old-(rival[2]??0):null;
      items.push([focus+" is",position(gap),rivalPrior?
        "Last year "+focus+" was "+position(before)+". The gap "+(gap===before?"stayed the same.":
          "shifted by "+seconds(Math.abs(gap-before))+" in favour of "+(gap>before?focus:rival[0])+"."):
        compactPeriod(current)+" · "+focus+" recorded "+seconds(cur)+" and "+rival[0]+" recorded "+seconds(rival[1]??0)+".",
        focus+" vs "+rival[0]]);
    }
    if(active||priorActive){
      items.push(["Active advertisers",prior?countChange(active-priorActive):n(active),
        prior?compare(n(priorActive),n(active)):compactPeriod(current)+" · Advertisers with FCT on "+focus+"."]);
    }
    if(priorActive&&active){
      const average=(i,count)=>Math.round(groups.reduce((sum,r)=>sum+r[i],0)/count);
      const a=average(2,priorActive),b=average(3,active);
      items.push(["Average FCT per advertiser",a===b?"unchanged":n(Math.abs(b-a))+(b>a?" seconds higher":" seconds lower"),compare(seconds(a),seconds(b))+percent(a,b)]);
    }
    for(const [label,rows] of [["Category",impact?.category],["Master agency",impact?.master_agency],
        ["Zone",zones],["Advertiser",clients],["Brand",impact?.brand]]){
      const stats=breakdown(rows,prior);
      const facts=highlights(stats,focus+" · "+label,cur,prior);
      if(facts.length)items.push(facts[stats.loss&&stats.gain&&-stats.loss.diff>stats.gain.diff?1:0]);
    }
    if(count>1&&prior&&oldTotal!=null){
      items.push(["Combined FCT",total===oldTotal?"unchanged":change(total-oldTotal),
        compare(seconds(oldTotal),seconds(total))+percent(oldTotal,total),"All selected channels"]);
    }
    if(rankNow&&rankBefore&&rankNow!==rankBefore){
      items.push(["FCT rank moved from #"+rankBefore,"to #"+rankNow,compare(seconds(old),seconds(cur))]);
    }
    for(const [group,buyers,a,b] of groups){
      if(!buyers)continue;
      const verb={Added:"ran ads only this period",Lapsed:"ran ads only last year",Retained:"ran ads in both periods"};
      items.push([n(buyers)+(buyers===1?" advertiser":" advertisers"),verb[group],compare(seconds(a),seconds(b))]);
    }
    banner(host,"overview",focus,items);
  }

  function heatmap(host,focus,grain,points,peak){
    const period={daily:"day",weekly:"week",monthly:"month"}[grain]||"month";
    const items=[];
    let up,down,matched=0,gains=0;
    for(const p of points){
      if(!p.priorId||p.prior==null||p.current==null)continue;
      const diff=p.current-p.prior;
      matched++;
      if(diff>0)gains++;
      if(diff>(up?.diff??0))up={p,diff};
      if(diff<(down?.diff??0))down={p,diff};
    }
    const comparison=p=>periodPair(seconds(p.prior),seconds(p.current),monthLabel(p.priorId),monthLabel(p.id))+
      percent(p.prior,p.current)+(p.partial?" · Missing days count as zero.":"");
    for(const result of [up,down]){
      if(!result)continue;
      const {p,diff}=result;
      items.push([monthLabel(p.id)+" had",change(diff),comparison(p)]);
    }
    if(matched>1&&gains){
      items.push(["FCT rose in",n(gains)+" of "+n(matched)+" "+period+"s",
        "Each "+period+" is compared with the same "+period+" last year."]);
    }
    if(peak){
      const detail=peak.priorId&&peak.prior!=null?comparison(peak):
        seconds(peak.current)+" in this "+period+(peak.partial?" (partial coverage).":".");
      items.push(["Highest FCT",monthLabel(peak.id),detail]);
    }
    banner(host,"heatmap",focus+" · "+(grain||"monthly")+" FCT",items);
  }

  function matrix(host,dimension,names,rows,sums,comparable,filtered,focusCovered,focusComparable){
    const scope=dimension+(filtered?" · Search results":"");
    const items=[];
    // Scan all matches, including rows outside the rendered page.
    if(focusCovered){
      const stats=breakdown(rows,focusComparable,r=>[r.label||"Unassigned",...r.cells[0]]);
      items.push(...highlights(stats,scope+" · "+names[0],sums[0][0],focusComparable));
    }
    if(names.length>1){
      const stats=breakdown(rows,comparable,r=>[r.label||"Unassigned",r.currentTotal,comparable?r.cells.reduce((s,c)=>s+c[1],0):null]);
      items.push(...highlights(stats,scope+" · "+channels(names),sums.reduce((s,c)=>s+c[0],0),comparable));
    }
    banner(host,dimension,scope,items);
  }

  function advertisers(host,names,[,active,retained,lapsed,added],current,prior,focusChannel){
    if(active==null)return;
    const items=[];
    if(retained!=null&&prior){
      const before=retained+lapsed;
      items.push(["Active advertisers",countChange(active-before),periodPair(n(before),n(active),prior,current)]);
      if(before)items.push(["Advertisers who returned",share.format(retained/before),
        n(retained)+" of "+n(before)+" advertisers from last year returned. "+n(lapsed)+" did not return."]);
      if(active)items.push(["New to this period",share.format(added/active),
        n(added)+" of "+n(active)+" active advertisers had no FCT in "+compactPeriod(prior)+"."]);
    }else if(active){
      items.push(["Active advertisers",n(active),"Distinct advertisers in "+compactPeriod(current)+" across the selection."]);
    }
    if(focusChannel){
      const {now,before,comparable,name}=focusChannel;
      const ids=new Set([...now.keys(),...before.keys()]);
      const stats=breakdown(ids,comparable,id=>[id.toUpperCase(),now.get(id),before.get(id)]);
      items.push(...highlights(stats,name+" · Advertiser",Array.from(now.values()).reduce((s,v)=>s+v,0),comparable));
    }
    banner(host,"advertisers","Advertisers · "+channels(names),items);
  }
  return {overview,heatmap,matrix,advertisers};
})();
