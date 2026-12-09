'use strict';
(()=>{
 const ns='http://www.w3.org/2000/svg',format=(n,d=0)=>new Intl.NumberFormat('en-IN',{maximumFractionDigits:d}).format(n);
 const node=(tag,attrs={},text)=>{const e=document.createElementNS(ns,tag);for(const[k,v]of Object.entries(attrs))e.setAttribute(k,String(v));if(text!==undefined)e.textContent=text;return e;};
 function color(name){let h=0;for(const c of name)h=(h*31+c.codePointAt(0))>>>0;return `hsl(${h%360} 65% 63%)`;}
 function donut(id,values,{label='Unique IPs',total=null,limit=20,decimals=0}={}){
  const svg=document.getElementById(id+'-chart'),body=document.getElementById(id+'-legend'),panel=document.getElementById(id+'-panel');
  const tip=panel.querySelector('.geo-card-tooltip');ChartHover.hide(tip);svg.replaceChildren();body.replaceChildren();svg.setAttribute('viewBox','0 0 250 250');
  const all=values.filter(r=>r.value>0).sort((a,b)=>b.value-a.value||a.name.localeCompare(b.name)),sum=all.reduce((s,r)=>s+r.value,0);
  const shown=all.slice(0,limit);if(all.length>limit)shown.push({name:'Remaining ('+(all.length-limit)+')',value:all.slice(limit).reduce((s,r)=>s+r.value,0)});
  svg.append(node('title',{},label+' by category'),node('circle',{cx:125,cy:125,r:84,fill:'none',stroke:'#30343b','stroke-width':30}));
  let offset=0;const circumference=2*Math.PI*84;
  for(const item of shown){
   const share=item.value/sum,stroke=color(item.name),circle=node('circle',{cx:125,cy:125,r:84,fill:'none',stroke,'stroke-width':30,'stroke-dasharray':`${share*circumference} ${circumference}`,'stroke-dashoffset':-offset*circumference,transform:'rotate(-90 125 125)',tabindex:0,'data-slice':'',role:'img','aria-label':item.name+': '+format(item.value,decimals)});svg.append(circle);offset+=share;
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
