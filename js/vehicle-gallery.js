'use strict';
(() => {
 const models=[
  ['Fronx SGX','/icons/fronx-sgx-snow-white.png'],
  ['XL7 Hybrid','/icons/gallery/xl7.webp'],
  ['New Carry','/icons/gallery/carry.webp'],
  ['Ertiga Hybrid','/icons/gallery/ertiga.webp'],
  ['Grand Vitara','/icons/gallery/vitara.webp'],
  ['S-Presso','/icons/gallery/s-presso.webp'],
  ['Jimny 3 Pintu','/icons/gallery/jimny3.webp'],
  ['Jimny 5 Pintu','/icons/gallery/jimny5.webp'],
  ['APV Arena','/icons/gallery/apv.webp'],
  ['e Vitara','/icons/gallery/e-vitara.webp']
 ];
 const reduced=window.matchMedia('(prefers-reduced-motion: reduce)');
 const main=document.getElementById('main-container');
 if(!main)return;
 let current=null, timer=0, generation=0;
 function resetTimer() {
  clearTimeout(timer);
  return ++generation;
 }
 function refresh() {
  const root=main.querySelector('[data-vehicle-gallery]');
  if(root===current)return;
  resetTimer();
  current=root;
  if(!root)return;
  index=0;
  prepareNext();
  schedule();
 }
 let index=0;
 const stored=new Map();
 const nextIndex=(from)=> (from+1)%models.length;
 function getImage(n) {
  if(!stored.has(n)) {
   stored.set(n,new Promise((resolve,reject)=>{
    const image=new Image();
    image.onload=()=>resolve(image);
    image.onerror=()=>reject(new Error('Image unavailable'));
    image.src=models[n][1];
   }).catch(err=>{stored.delete(n);throw err;}));
  }
  return stored.get(n);
 }
 const canRotate=()=>!!current&&!document.hidden&&!reduced.matches;
 function prepareNext(){if(canRotate())getImage(nextIndex(index)).catch(()=>{});}
 function schedule(){
  const ticket=resetTimer();
  if(!canRotate())return;
  timer=setTimeout(async()=>{
   const root=current;
   for(let attempt=1;attempt<models.length;attempt++){
    const n=(index+attempt)%models.length;
    try{
     await getImage(n);
     if(ticket!==generation||root!==current||!canRotate())return;
     const [name,src]=models[n], img=root.querySelector('img');
     img.src=src; img.alt='Suzuki '+name;
     root.querySelector('figcaption').textContent=name;
     index=n;
     prepareNext();break;
    }catch{
     if(ticket!==generation||root!==current||!canRotate())return;
    }
   }
   schedule();
  },4500);
 }
 const resume=()=>{prepareNext();schedule();};
 document.addEventListener('visibilitychange',resume);
 reduced.addEventListener('change',resume);
 new MutationObserver(refresh).observe(main,{childList:true});
 refresh();
})();
