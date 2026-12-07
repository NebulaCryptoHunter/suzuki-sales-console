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
 let current=null,dispose=()=>{};
 function init() {
  const root=main.querySelector('[data-vehicle-gallery]');
  if(root===current)return;
  dispose(); current=root;
  if(!root)return;
  const image=root.querySelector('figure img'), caption=root.querySelector('figcaption');
  const controls=root.querySelector('.sales-gallery-controls'), toggle=controls.querySelector('[data-gallery="play"]');
  const status=root.querySelector('.sales-gallery-announcement');
  let index=0, pending=0, timer=0, paused=reduced.matches, hover=false, alive=true;
  const cached=new Map();
  const fetchImage=(n)=>{
   if(!cached.has(n)){
    cached.set(n,new Promise((resolve,reject)=>{
     const img=new Image();
     img.onload=()=>resolve(img);
     img.onerror=()=>{cached.delete(n);reject(new Error('Image unavailable'));};
     img.src=models[n][1];
    }));
   }
   return cached.get(n);
  };
  const mod=n=>(n+models.length)%models.length;
  const schedule=()=>{
   clearTimeout(timer);
   if(alive&&!paused&&!hover&&!document.hidden)timer=setTimeout(()=>advance(1,false),4500);
  };
  const updateButton=()=>{
   toggle.setAttribute('aria-label',paused?'Putar pergantian foto':'Jeda pergantian foto');
   toggle.firstElementChild.textContent=paused?'▷':'Ⅱ';
  };
  const advance=async(step,manual)=>{
   clearTimeout(timer);
   const request=++pending;
   for(let n=1;n<models.length;n++){
    const next=mod(index+step*n);
    try{
     const img=await fetchImage(next);
     if(!alive||request!==pending)return;
     index=next;image.src=models[index][1];image.alt='Suzuki '+models[index][0];
     image.width=img.naturalWidth;image.height=img.naturalHeight;
     caption.textContent=models[index][0];
     if(manual)status.textContent=models[index][0]+', foto '+(index+1)+' dari '+models.length;
     if(!paused)fetchImage(mod(index+1)).catch(()=>{});
     break;
    }catch{
     if(!alive||request!==pending)return;
    }
   }
   schedule();
  };
  const pause=()=>{paused=true;pending++;updateButton();schedule();};
  const visibility=()=>{if(document.hidden)pending++;schedule();};
  const motion=()=>{if(reduced.matches)pause();};
  root.addEventListener('pointerenter',e=>{if(e.pointerType==='mouse'){hover=true;schedule();}});
  root.addEventListener('pointerleave',e=>{if(e.pointerType==='mouse'){hover=false;schedule();}});
  controls.addEventListener('focusin',e=>{if(e.target.matches(':focus-visible')&&e.target!==toggle)pause();});
  controls.addEventListener('click',e=>{
   const key=e.target.closest('[data-gallery]')?.dataset.gallery;
   if(key==='play'){
    paused=!paused;
    if(paused)pending++;
    updateButton();schedule();
   }
   if(key==='previous'||key==='next') {pause();advance(key==='next'?1:-1,true);}
  });
  document.addEventListener('visibilitychange',visibility);reduced.addEventListener('change',motion);
  dispose=()=>{alive=false;pending++;clearTimeout(timer);document.removeEventListener('visibilitychange',visibility);reduced.removeEventListener('change',motion);};
  controls.hidden=false;updateButton();
  if(!paused)fetchImage(1).catch(()=>{});
  schedule();
 }
 new MutationObserver(init).observe(main,{childList:true});
 init();
})();
