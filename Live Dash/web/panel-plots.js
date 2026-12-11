'use strict';
(()=>{
 const ns='http://www.w3.org/2000/svg',format=(n,d=0)=>new Intl.NumberFormat('en-IN',{maximumFractionDigits:d}).format(n);
 const node=(tag,attrs={},text)=>{const e=document.createElementNS(ns,tag);for(const[k,v]of Object.entries(attrs))e.setAttribute(k,String(v));if(text!==undefined)e.textContent=text;return e;};
 // Grafana Classic palette, resolved for the dashboard's dark theme.
 // https://github.com/grafana/grafana/blob/main/packages/grafana-data/src/themes/createVisualizationColors.ts
 const classic=['#73BF69','#F2CC0C','#5794F2','#FF9830','#F2495C','#B877D9','#37872D','#E0B400','#1F60C4','#FA6400','#C4162A','#8F3BB8','#C8F2C2','#FFF899','#C0D8FF','#FFCB7D','#FFA6B0','#DEB6F2','#447EBC','#C15C17','#890F02','#0A437C','#6D1F62','#584477','#B7DBAB','#F4D598','#70DBED','#F9BA8F','#F29191','#82B5D8','#E5A8E2','#AEA2E0'];
 const categoryColors=new Map();
 function color(name,scope='default'){
  if(/^Remaining(?: |$)/.test(name))return '#8e8e8e';
  if(!categoryColors.has(scope))categoryColors.set(scope,new Map());
  const colors=categoryColors.get(scope);
  if(!colors.has(name))colors.set(name,classic[colors.size%classic.length]);
  return colors.get(name);
 }
 function donut(id,values,{label='Unique IPs',total=null,limit=20,decimals=0}={}){
  const svg=document.getElementById(id+'-chart'),body=document.getElementById(id+'-legend'),panel=document.getElementById(id+'-panel');
  const tip=panel.querySelector('.geo-card-tooltip');ChartHover.hide(tip);svg.replaceChildren();body.replaceChildren();svg.setAttribute('viewBox','0 0 250 250');
  const all=values.filter(r=>r.value>0).sort((a,b)=>b.value-a.value||a.name.localeCompare(b.name)),sum=all.reduce((s,r)=>s+r.value,0);
  const shown=all.slice(0,limit);if(all.length>limit)shown.push({name:'Remaining ('+(all.length-limit)+')',value:all.slice(limit).reduce((s,r)=>s+r.value,0)});
  svg.append(node('title',{},label+' by category'),node('circle',{cx:125,cy:125,r:84,fill:'none',stroke:'#30343b','stroke-width':30}));
  let offset=0;const circumference=2*Math.PI*84;
  for(const item of shown){
   const share=item.value/sum,stroke=color(item.name,id.startsWith('geo-')?'geo':id.split('-')[0]),circle=node('circle',{cx:125,cy:125,r:84,fill:'none',stroke,'stroke-width':30,'stroke-dasharray':`${share*circumference} ${circumference}`,'stroke-dashoffset':-offset*circumference,transform:'rotate(-90 125 125)',tabindex:0,'data-slice':'',role:'img','aria-label':item.name+': '+format(item.value,decimals)});svg.append(circle);offset+=share;
   const tr=document.createElement('tr');tr.tabIndex=0;
   [item.name,format(item.value,decimals),format(share*100,1)+'%'].forEach((v,i)=>{const td=document.createElement('td');if(i===0){const swatch=document.createElement('span');swatch.className='geo-swatch';swatch.style.backgroundColor=stroke;td.append(swatch);}td.append(document.createTextNode(v));tr.append(td);});body.append(tr);
   const details={title:item.name,value:format(item.value,decimals),label,rows:[{label:'Share of grouped counts',value:format(share*100,1)+'%'}]};
   ChartHover.bind(circle,tip,details,active=>tr.classList.toggle('is-highlighted',active));ChartHover.bind(tr,tip,details,active=>circle.classList.toggle('is-highlighted',active));
  }
  svg.append(node('text',{x:125,y:124,'text-anchor':'middle',class:'geo-donut-value'},format(total??sum,decimals)),node('text',{x:125,y:146,'text-anchor':'middle',class:'geo-donut-unit'},label));
  document.getElementById(id+'-empty').hidden=!!sum;panel.dataset.groups=String(all.length);
  const totalNode=document.getElementById(id+'-total');if(totalNode)totalNode.textContent=format(total??sum,decimals)+' '+label;
  const note=document.getElementById(id+'-note');if(note)note.textContent=all.length+' groups. A user can occur in several groups; shares use grouped counts. The centre total is deduplicated separately.';
 }
 window.PanelPlots={node,donut,color,format};
})();
