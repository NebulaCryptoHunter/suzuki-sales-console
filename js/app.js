/* ============================================================
   Suzuki Sales Console v2.5 — Internal Dealer Application
   Engineered by Heru Prasetyo, SIT Semarang
   (Final: all fixes, BRI integrated, stock matching, tenor handling)
   ============================================================ */

// ========== CONFIG ==========
const DATA_BASE = 'data/';
const VERSION = '20261211-load-retry';
const PERIOD = '5–31 Desember 2026';
const ALL_LEASINGS = ['ADIRA','MUF','SUFI','BRI','BCA','BNI','MANDIRI'];
const CATEGORIES_MAP = {
  Commercial: ['New Carry PU', 'APV'],
  Passenger: ['Fronx','Fronx Hybrid','XL-7','XL-7 Hybrid','All New Ertiga','All New Ertiga Hybrid','S-Presso','Jimny 3 Door','Jimny 5 Door','Grand Vitara MC','e Vitara'],
  'LTD / Karoseri': ['New Carry PU LTD','All New Ertiga LTD','XL-7 MC LTD','S-Presso Luxury','New Carry Karoseri (DSP)','New Carry Karoseri (Antika Raya)']
};
// Program-specific payment schedules. An ambiguous table count is never assumed to be outside TDP.
function creditPaymentSchedule(p) {
  if (!Number.isSafeInteger(p?.tenor) || !Number.isSafeInteger(p?.jumlahAngsuran)) return null;
  const n=p.jumlahAngsuran;
  if (p.skema==='ADDB' && n>0 && n===p.tenor && !p.angsuranAkhir) return {regular:n,final:0};
  if (p.skema==='FIFTY' && p.leasing==='ADIRA' && n===12 && p.tenor===12
      && Number.isSafeInteger(p.angsuranAkhir) && p.angsuranAkhir>0) return {regular:11,final:p.angsuranAkhir};
  return null;
}
function calcCredit(p, promo, subsidy) {
  if (!p || ![p.tdp,p.angsuran,promo,subsidy].every(Number.isSafeInteger)
      || p.tdp<=0 || p.angsuran<=0 || promo<0 || subsidy<0) return null;
  const dp=p.tdp-promo-subsidy;
  if (!Number.isSafeInteger(dp)||dp<0) return null;
  const sch=creditPaymentSchedule(p);
  const total=sch ? dp+sch.regular*p.angsuran+sch.final : null;
  return {dp,total:Number.isSafeInteger(total)?total:null};
}
// Explicit opt-in for legacy simulations; no default formula for another lender/program.
const MANUAL_ESTIMATORS=Object.freeze({
  'SUFI|DP Ringan 15%': Object.freeze({name:'Faktor tabel SUFI',compute:(remaining,base,monthly)=>remaining*(monthly/base)}),
  'BRI|Reguler': Object.freeze({name:'Rasio proporsional tabel BRI',compute:(remaining,base,monthly)=>monthly*(remaining/base)}),
  'ADIRA|Low DP': Object.freeze({name:'Faktor tabel Adira Low DP',compute:(remaining,base,monthly)=>remaining*(monthly/base)}),
  'BCA|Bunga Murah': Object.freeze({name:'Rasio proporsional tabel BCA',compute:(remaining,base,monthly)=>monthly*(remaining/base), printedCountOnly:true})
});
// Exact packages keep their table values; a custom DP can use a clearly labeled estimate.
function manualCreditPlan(cards, dp, otr) {
  const usable=cards.filter(x=>x.c && Number.isSafeInteger(x.c.dp) && x.c.dp>=0 && x.c.dp<otr)
    .sort((a,b)=>a.c.dp-b.c.dp || a.p.angsuran-b.p.angsuran);
  if(!usable.length) return {state:'no-data',min:null};
  const min=usable[0].c.dp;
  if(dp==null) return {state:'empty',min};
  if(!Number.isSafeInteger(dp)||dp<0||dp>=otr) return {state:'invalid',min};
  if(dp<min) return {state:'low',min};
  const same=usable.filter(x=>x.c.dp===dp);
  if(same.length) return {state:'exact',min,cards:same};
  const lower=usable.filter(x=>x.c.dp<dp);
  const estimateBasis=lower.filter(x=>!x.p.exactOnly);
  const ref=(estimateBasis.length?estimateBasis:lower).reduce((best,x)=>!best||x.c.dp>best.c.dp?x:best,null);
  const p=ref.p;
  const schedule=creditPaymentSchedule(p);
  const canUseMonthly=!!schedule&&!schedule.final;
  const method=MANUAL_ESTIMATORS[p.leasing+'|'+p.program];
  const tdp=manualLeaseTdp(dp,ref.deductions);
  const base=otr-p.tdp, balance=tdp==null ? 0 : otr-tdp;
  const sameBasis=p.otr===otr&&base>0&&balance>0&&balance<base;
  // Fifty Deal's table shows 0% and 11 fixed payments. Model extra TDP reducing its last payment
  // rupiah-for-rupiah, only under the stated assumption that charges stay unchanged.
  if (sameBasis && p.leasing==='ADIRA' && p.program==='Fifty Deal' && schedule?.final && p.angsuran===50000) {
    const final=schedule.final-(tdp-p.tdp), amount=dp+schedule.regular*p.angsuran+final;
    if(Number.isSafeInteger(final)&&final>0&&Number.isSafeInteger(amount)) {
      return {state:'custom',min,ref,canUseMonthly:false,kind:'balloon',monthly:p.angsuran,regularCount:schedule.regular,final,total:amount};
    }
  }
  // Old calculator's proportional method. OTR minus TDP is a modeling proxy, not verified financed principal.
  const printedCount=method?.printedCountOnly&&p.skema==='BELUM DIKONFIRMASI'
    && Number.isInteger(p.jumlahAngsuran)&&p.jumlahAngsuran>0&&p.jumlahAngsuran===p.tenor-1 ? p.jumlahAngsuran : null;
  const estimate=method&&(canUseMonthly||printedCount)&&sameBasis
    ? Math.round(method.compute(balance,base,p.angsuran)) : null;
  const used=Number.isSafeInteger(estimate)&&estimate>0?estimate:null;
  const amount=used!=null&&canUseMonthly ? dp+used*schedule.regular : null;
  return {state:'custom',min,ref,canUseMonthly,method:method?.name,printedCount,monthly:used,total:Number.isSafeInteger(amount)?amount:null};
}
// Reconstruct lender TDP from the customer's actual initial payment.
function manualLeaseTdp(dp, deductions) {
  const dealer=deductions?.dealer??0, sufi=deductions?.sufi??0;
  if (![dp,dealer,sufi].every(v=>Number.isSafeInteger(v)&&v>=0)) return null;
  const tdp=dp+dealer+sufi;
  return Number.isSafeInteger(tdp)?tdp:null;
}
const PAGE_HEADERS = {
  dashboard: { icon:'🏠', title:'Suzuki Sales Console', subtitle:'Internal Dealer Application - SIT Semarang' },
  pricelist: { icon:'📋', title:'Daftar Harga', subtitle:'OTR dan promo Desember 2026' },
  kredit:   { icon:'💳', title:'Simulasi Kredit', subtitle:'Perbandingan & Kalkulator' },
  stock:    { icon:'📦', title:'Stok Unit', subtitle:'Periksa daftar stok' },
  setting:  { icon:'⚙️', title:'Pengaturan', subtitle:'Informasi aplikasi' }
};

// ========== UTILITY ==========
const $ = id => document.getElementById(id);

async function loadJSON(filename, validate=()=>true) {
  const url = new URL(DATA_BASE + filename, location.origin + '/');
  url.searchParams.set('v', VERSION);
  for (let attempt=0; attempt<2; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 7000);
    try {
      if (attempt) url.searchParams.set('retry', Date.now().toString(36));
      const res = await fetch(url.href, {
        cache: attempt ? 'no-store' : 'no-cache',
        signal: controller.signal
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      if (!validate(data)) throw new Error('Format data tidak cocok');
      return data;
    } catch (error) {
      if (attempt) throw new Error(`Gagal memuat ${filename}`, {cause:error});
    } finally {
      clearTimeout(timer);
    }
  }
}

// ========== APP ==========
const APP = {
  state: {
    page: 'dashboard',
    history: [],
    selectedPrice: null,
    selectedNIK: 'nik26',
    kreditSortMode: 'investasi',
    stockUnits: [],
    stockDate: null,
    activeFileName: '',
    recentViews: [],
    favorites: [],
    kreditHistory: [],
    last: {
      category: '', model: '', type: '', leasing: '', tenor: '',
      nik: 'nik26', filterModel: '', filterType: '', filterNik: '', filterColor: '', search: ''
    },
    stockIndex: null,
    importTime: 0,
    kreditTab: 'manual'
  },
  data: {
    pricelist: { regular: [], ltd: [] },
    leasingConfig: {},
    leasing: {},
    sufiSubsidi: {}
  },
  db: {
    priceIndex: {},
    leasingIndex: {},
    modelPatterns: []
  },
  dom: {},

  async init() {
    try {
      await this.loadAllData();
      this.buildModelPatterns();
      this.buildPriceIndex();
      this.buildLeasingIndex();
      this.cacheDOM();
      this.loadState();
      this.state.page = 'dashboard';
      this.state.history = [];
      this.setupNavigationHistory();
      this.renderPage('dashboard');
      this.updateFooter();
    } catch (err) {
      console.warn('Sales Console belum siap.', err);
      document.body.innerHTML = `<main role="alert" style="max-width:28rem;margin:6rem auto;padding:1.5rem;text-align:center;color:#102744;">
        <h1 style="font-size:1.4rem;">Data belum berhasil dimuat</h1>
        <p>Periksa koneksi, lalu coba lagi. Harga dan simulasi ditahan agar angkanya tidak keliru.</p>
        <button id="retryBoot" type="button" style="min-height:44px;padding:.65rem 1.1rem;border:0;border-radius:.6rem;background:#07539a;color:white;font:inherit;font-weight:700;">Muat ulang</button>
      </main>`;
      $('retryBoot').addEventListener('click', () => location.reload());
    }
  },

  async loadAllData() {
    const [pricelist, packages, sufiSubsidi, leasingReferences] = await Promise.all([
      loadJSON('pricelist.json', d=>d?.period===PERIOD && Array.isArray(d.regular) && Array.isArray(d.ltd)),
      loadJSON('leasing-desember-2026.json', Array.isArray),
      loadJSON('sufi-potongan-dp.json', d=>d && typeof d==='object' && !Array.isArray(d)
        && Object.keys(d).length>0 && Object.values(d).every(v=>Number.isSafeInteger(v)&&v>=0)),
      loadJSON('referensi-leasing-2026-12.json', Array.isArray).catch(()=>[])
    ]);
    this.data = { pricelist, packages, sufiSubsidi, leasingReferences: Array.isArray(leasingReferences)?leasingReferences:[] };
  },

  // ---------- BUILD INDEXES ----------
  buildModelPatterns() {
    this.db.modelPatterns = [
      { regex: /CARRY.*LTD/i, model: 'New Carry PU LTD', extract: s => s.replace(/.*CARRY.*LTD\s*/i, '').trim() },
      { regex: /CARRY.*KAROSERI.*DSP/i, model: 'New Carry Karoseri (DSP)', extract: s => s.replace(/.*CARRY.*KAROSERI.*DSP\s*/i, '').trim() },
      { regex: /CARRY.*KAROSERI.*ANTIKA/i, model: 'New Carry Karoseri (Antika Raya)', extract: s => s.replace(/.*CARRY.*KAROSERI.*ANTIKA\s*/i, '').trim() },
      { regex: /CARRY\s*(PU|PICK\s*UP|FD|WD)/i, model: 'New Carry PU', extract: s => {
          let t = s.replace(/.*CARRY\s*/i, '').trim();
          t = t.replace(/\bPICK\s*UP\b/i, 'PU').replace(/\bFD\s*AC\s*PS\b/i, 'FD AC PS').replace(/\bWD\s*AC\s*PS\b/i, 'WD AC PS');
          return t || 'PU';
        }
      },
      { regex: /CARRY/i, model: 'New Carry PU', extract: s => s.replace(/.*CARRY\s*/i, '').replace(/PUFD/,'FD').replace(/PUWD/,'WD').trim() || 'PU' },
      { regex: /ALL NEW ERTIGA.*LTD/i, model: 'All New Ertiga LTD', extract: s => s.replace(/.*ALL NEW ERTIGA.*LTD\s*/i, '').trim() },
      { regex: /ALL NEW ERTIGA HYBRID/i, model: 'All New Ertiga Hybrid', extract: s => s.replace(/.*ALL NEW ERTIGA HYBRID\s*/i, '').trim() },
      { regex: /ALL NEW ERTIGA/i, model: 'All New Ertiga', extract: s => { let t = s.replace(/.*ALL NEW ERTIGA\s*/i, '').trim(); return t === 'GA MT' ? 'GA PW' : t; } },
      { regex: /ERTIGA.*LTD/i, model: 'All New Ertiga LTD', extract: s => s.replace(/.*ERTIGA.*LTD\s*/i, '').trim() },
      { regex: /ERTIGA\s*HYBRID/i, model: 'All New Ertiga Hybrid', extract: s => s.replace(/.*ERTIGA\s*HYBRID\s*/i, '').trim() },
      { regex: /ERTIGA/i, model: 'All New Ertiga', extract: s => { let t = s.replace(/.*ERTIGA\s*/i, '').trim(); return t === 'GA MT' ? 'GA PW' : t; } },
      { regex: /XL-?7.*MC.*LTD/i, model: 'XL-7 MC LTD', extract: s => s.replace(/.*XL-?7\s*MC.*LTD\s*/i, '').trim() },
      { regex: /XL-?7.*KURO/i, model: 'XL-7 MC Hybrid Kuro', extract: s => s.replace(/.*XL-?7\s*(MC\s*)?(HYBRID\s*)?(KURO\s*)?(EDITION\s*)?/i, '').trim() },
      { regex: /(NEW\s*)?XL-?7.*HYBRID/i, model: 'XL-7 MC Hybrid', extract: s => s.replace(/.*(NEW\s*)?XL-?7\s*(MC\s*)?(HYBRID\s*)?/i, '').trim() },
      { regex: /(NEW\s*)?XL-?7\s*(MC|ZETA|BETA|ALPHA)/i, model: 'XL-7 MC', extract: s => s.replace(/.*(NEW\s*)?XL-?7\s*(MC\s*)?/i, '').trim() },
      { regex: /XL-?7\s*NEW\s*(BETA|ALPHA).*HYBRID/i, model: 'XL-7 Hybrid', extract: s => s.replace(/.*XL-?7\s*(HYBRID\s*)?/i, '').trim() },
      { regex: /XL-?7\s*NEW/i, model: 'XL-7', extract: s => s.replace(/.*XL-?7\s*/i, '').trim() },
      { regex: /XL-?7/i, model: 'XL-7', extract: s => s.replace(/.*XL-?7\s*/i, '').trim() },
      { regex: /FRONX\s*HYBRID/i, model: 'Fronx Hybrid', extract: s => s.replace(/.*FRONX\s*HYBRID\s*/i, '').trim() },
      { regex: /FRONX/i, model: 'Fronx', extract: s => s.replace(/.*FRONX\s*/i, '').trim() },
      { regex: /GRAND\s*VITARA/i, model: 'Grand Vitara MC', extract: s => s.replace(/.*GRAND\s*VITARA\s*(MC\s*)?/i, '').replace(/\bGX\b/gi, 'GLX').trim() },
      { regex: /JIMNY\s*5\s*DOOR/i, model: 'Jimny 5 Door', extract: s => s.replace(/.*JIMNY\s*5\s*DOOR\s*/i, '').trim() },
      { regex: /JIMNY/i, model: 'Jimny 3 Door', extract: s => s.replace(/.*JIMNY(\s*3\s*DOOR)?\s*/i, '').trim() },
      { regex: /S[-\s]?PRESSO.*LUXURY/i, model: 'S-Presso Luxury', extract: s => s.replace(/.*S-?\s*PRESSO.*LUXURY\s*/i, '').trim() },
      { regex: /S[-\s]?PRESSO/i, model: 'S-Presso', extract: s => s.replace(/.*S-?\s*PRESSO\s*/i, '').trim() },
      { regex: /APV/i, model: 'APV', extract: s => s.replace(/.*APV\s*/i, '').trim() },
      { regex: /E\s*VITARA/i, model: 'e Vitara', extract: s => s.replace(/.*E\s*VITARA\s*/i, '').trim() },
    ];
  },

  buildPriceIndex() {
    const all = [...this.data.pricelist.regular, ...this.data.pricelist.ltd];
    all.forEach(m => m.type.forEach(t => {
      this.db.priceIndex[m.model + '|' + t.name] = {
        model: m.model, type: t.name, otr: t.otr, nik25: t.nik25, nik26: t.nik26
      };
    }));
  },

  buildLeasingIndex() {
    this.db.leasingIndex = {};
    this.db.referenceIndex = {};
    for (const r of this.data.leasingReferences) {
      const unit=this.db.priceIndex[r.model+'|'+r.type];
      if(!unit||unit.otr!==r.otr||!['MUF','SUFI','ADIRA'].includes(r.leasing)||!Number.isSafeInteger(r.tdp)||r.tdp<=0)continue;
      if(r.leasing==='SUFI'){
        if(r.tenor!==12||!Array.isArray(r.payments)||r.payments.length!==4||r.payments.some((p,i)=>p?.month!==[3,6,9,12][i]||!Number.isSafeInteger(p.amount)||p.amount<=0))continue;
      }else if(!(r.leasing==='MUF'?[36,48,60]:[12,24,36,48,60]).includes(r.tenor)||!Number.isSafeInteger(r.angsuran)||r.angsuran<=0)continue;
      (this.db.referenceIndex[[r.model,r.type,r.tenor].join('|')]??=[]).push(r);
    }
    for (const p of this.data.packages) {
      const unit = this.db.priceIndex[p.model + '|' + p.type];
      if (!unit || unit.otr !== p.otr || !ALL_LEASINGS.includes(p.leasing)) continue;
      const key = [p.leasing, p.model, p.type, p.tenor].join('|');
      (this.db.leasingIndex[key] ??= []).push(p);
    }
  },

  loadState() {
    try {
      const saved=JSON.parse(localStorage.getItem('suzuki_hub_state_dec2026'));
      if(!saved||typeof saved!=='object')return;
      const last=saved.last||{};
      for(const key of ['category','model','type']) if(typeof last[key]==='string') this.state.last[key]=last[key];
      if(['nik25','nik26'].includes(saved.selectedNIK))this.state.selectedNIK=saved.selectedNIK;
      // Rewrite the old cache with a narrow allowlist; no full stock records, recent units, names or VIN.
      this.saveState();
    } catch {}
  },
  saveState() {
    const {category,model,type}=this.state.last;
    const safe={last:{category,model,type},selectedNIK:this.state.selectedNIK};
    try {localStorage.setItem('suzuki_hub_state_dec2026',JSON.stringify(safe));} catch {}
  },

  cacheDOM() {
    this.dom = {
      headerIcon: $('header-icon'), headerTitle: $('header-title'), headerSubtitle: $('header-subtitle'),
      headerBack: $('header-back'), container: $('main-container'),
      footerInfo: $('footer-info'), footerStock: $('footer-stock-info'),
      toastContainer: $('toast-container'), modalBackdrop: $('modal-backdrop'), modalBody: $('modal-body')
    };
  },

  setupNavigationHistory() {
    this.browserNav = false;
    try {
      window.history.replaceState({ sscPage: 'dashboard', sscDepth: 0 }, '');
      this.browserNav = true;
      window.addEventListener('popstate', event => {
        const route = event.state;
        const page = route && Object.hasOwn(PAGE_HEADERS, route.sscPage) ? route.sscPage : 'dashboard';
        this.state.page = page;
        if (page === 'kredit') this.state.kreditTab = route?.sscTab === 'paket' ? 'paket' : 'manual';
        this.renderPage(page);
        this.saveState();
      });
    } catch {}
  },

  navigateTo(page, opts = {}) {
    if (!Object.hasOwn(PAGE_HEADERS, page) || page === this.state.page) return;
    if (page === 'kredit') this.state.kreditTab = opts.tab === 'paket' ? 'paket' : 'manual';
    if (this.browserNav) {
      try {
        const before = Number(window.history.state?.sscDepth) || 0;
        window.history.pushState({ sscPage: page, sscDepth: before + 1, sscTab: this.state.kreditTab }, '');
      } catch { this.browserNav = false; }
    }
    if (!this.browserNav) this.state.history.push(this.state.page);
    this.state.page = page;
    this.renderPage(page);
    this.saveState();
  },

  goBack() {
    if (this.browserNav && Number(window.history.state?.sscDepth) > 0) {
      window.history.back();
      return;
    }
    this.state.page = this.state.history.length ? this.state.history.pop() : 'dashboard';
    this.renderPage(this.state.page);
    this.saveState();
  },

  goHome() { this.navigateTo('dashboard'); },

  renderPage(page) {
    if(this.dom.modalBackdrop?.classList.contains('active'))this.closeModal();
    const tpl = document.getElementById(`tpl-${page}`);
    if (!tpl) return;
    this.dom.container.innerHTML = '';
    this.dom.container.dataset.page = page;
    window.scrollTo(0, 0);
    const clone = tpl.content.cloneNode(true);
    this.dom.container.appendChild(clone);
    const hd = PAGE_HEADERS[page];
    this.dom.headerIcon.textContent = hd.icon;
    this.dom.headerTitle.textContent = hd.title;
    this.dom.headerSubtitle.textContent = hd.subtitle;
    this.dom.headerBack.style.display = page !== 'dashboard' ? 'inline-flex' : 'none';
    const home = $('header-home'); if (home) home.hidden = page === 'dashboard';
    if (page === 'pricelist') this.initPricelist();
    if (page === 'kredit') this.initKredit();
    if (page === 'stock') this.initStockPage();
    if (page === 'setting') this.initSetting();
    if (page === 'dashboard') this.initDashboard();
  },

  // ---------- HELPERS ----------
  escapeStockText(s) {
    return String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
  },
  fRupiah(n) { return n == null || isNaN(n) ? 'Belum tersedia' : 'Rp' + Math.round(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.'); },
  parseRupiahInput(s) { return parseInt(String(s||'').replace(/\D/g,'')) || 0; },
  formatRupiahInput(s) { return this.parseRupiahInput(s).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.'); },
  toast(msg, err) {
    const c = this.dom.toastContainer; if (c.children.length >= 3) c.removeChild(c.firstChild);
    const t = document.createElement('div'); t.className = 'toast';
    t.style.borderLeftColor = err ? '#DC2626' : '#16A34A'; t.textContent = msg;
    c.appendChild(t);
    setTimeout(() => { t.style.opacity = '0'; setTimeout(() => t.remove(), 300); }, 3000);
  },
  async copyText(t) {
    try{await navigator.clipboard.writeText(String(t));this.toast('Disalin!');}
    catch{this.toast('Tidak bisa menyalin di browser ini.',true);}
  },
  showModal(h) {
    if(!this.dom.modalBackdrop.classList.contains('active'))this.modalFocus=document.activeElement;
    this.dom.modalBody.innerHTML=h;
    this.dom.modalBackdrop.classList.add('active');
    $('stock-modal-close')?.focus();
    if(!this.modalKeys){
      this.modalKeys=(e)=>{
        if(e.key==='Escape'){e.preventDefault();this.closeModal();return;}
        if(e.key!=='Tab')return;
        const items=[...this.dom.modalBackdrop.querySelectorAll('button:not([disabled]),input:not([disabled]),a[href]')];
        if(!items.length)return;
        if(e.shiftKey&&document.activeElement===items[0]){e.preventDefault();items.at(-1).focus();}
        else if(!e.shiftKey&&document.activeElement===items.at(-1)){e.preventDefault();items[0].focus();}
      };
      document.addEventListener('keydown',this.modalKeys);
    }
  },
  closeModal() {
    this.dom.modalBackdrop.classList.remove('active');
    if(this.modalKeys){document.removeEventListener('keydown',this.modalKeys);this.modalKeys=null;}
    if(this.modalFocus?.isConnected)this.modalFocus.focus();
    this.modalFocus=null;
  },

  normalizeType(t) {
    if (!t) return '';
    return t.toUpperCase().trim()
      .replace(/\b20\d{2}\b/g, '')
      .replace(/[()\[\]{}]/g, ' ')          // hilangkan tanda kurung
      .replace(/\b2\s*TONE\b/gi, 'TWO TONE')
      .replace(/\bTT\b/gi, 'TWO TONE')
      .replace(/\bDOORS\b/gi, 'DOOR')
      .replace(/\bGX\b/gi, 'GLX')
      .replace(/\bLTD\b/gi, 'LTD')
      .replace(/\bLUXURY\b/gi, 'LUXURY')
      .replace(/\bMT\b/gi, 'MT')
      .replace(/\bAT\b/gi, 'AT')
      .replace(/\bAGS\b/gi, 'AGS')
      .replace(/\bFD\b/gi, 'FD')
      .replace(/\bWD\b/gi, 'WD')
      .replace(/\bAC\s*PS\b/gi, 'AC PS')
      .replace(/\bPU\b/gi, 'PU')
      .replace(/\bPICK\s*UP\b/gi, 'PICK UP')
      .replace(/\s+/g, ' ')
      .trim();
  },

  normalizeTypeAggressive(t) {
    if (!t) return '';
    return this.normalizeType(t).replace(/\s+/g, '');
  },

  normalizeModel(m) {
    if (!m) return '';
    let norm = m.toUpperCase().replace(/\s+/g, ' ').trim();
    norm = norm.replace(/\bNEW\b/gi, '').replace(/\bMC\b/gi, '').replace(/\bHYBRID\b/gi, '')
          .replace(/\bKURO\b/gi, '').replace(/\bLTD\b/gi, '').replace(/\bALL\b/gi, '')
          .replace(/\bAN\b/gi, '').replace(/\bGRAND\b/gi, '').replace(/\bVITARA\b/gi, 'VITARA')
          .replace(/\bERTIGA\b/gi, 'ERTIGA').replace(/\bXL-?7\b/gi, 'XL7')
          .replace(/\bFRONX\b/gi, 'FRONX').replace(/\bJIMNY\b/gi, 'JIMNY')
          .replace(/\bS-?PRESSO\b/gi, 'SPRESSO').replace(/\bCARRY\b/gi, 'CARRY')
          .replace(/\s+/g, ' ').trim();
    norm = norm.replace(/\bPU\b/gi, '').replace(/\bPICK\s*UP\b/gi, '').replace(/\bFD\b/gi, '')
          .replace(/\bWD\b/gi, '').replace(/\bAC\s*PS\b/gi, '').replace(/\s+/g, ' ').trim();
    return norm;
  },
  getColorName(r) {
    const u = String(r||'').toUpperCase().replace(/^(PRL\.?|PEARL|MET\.?|M\.?)\s*/i,'').replace(/^[A-Z0-9]+\s*-\s*/,'').trim();
    const map = { ZAM:'Midnight Black', ZJ3:'Blueish Black Pearl', ZQD:'Cave Black', C9J:'Arctic White', '26U':'White', WBY:'Savanna Ivory', EYP:'Savanna Ivory', DG5:'Kinetic Yellow', Z2S:'Silky Silver', D17:'Bold Red', D20:'Orange Metallic', Z6Z:'Forest Green', Z7X:'Metallic Silver', D06:'Black', D04:'Silver', '1G3':'Ash Gray', Z5F:'Mustard Yellow', D09:'Bronze', D11:'Deep Blue', Z8U:'Ocean Blue', D15:'Sapphire Blue', D14:'Olive Green', Z9Z:'Dark Brown', Z7T:'Cool White', Z9W:'Super White', Z8X:'Black Mica', D19:'Maroon', '3S7':'Red Pearl' };
    for (const [k,v] of Object.entries(map)) if (u.includes(k)) return v;
    const kw = { HITAM:'Black', BLACK:'Black', PUTIH:'White', WHITE:'White', SILVER:'Silver', ABU:'Gray', GRAY:'Gray', GREY:'Gray', MERAH:'Red', RED:'Red', BIRU:'Blue', BLUE:'Blue', KUNING:'Yellow', YELLOW:'Yellow', HIJAU:'Green', GREEN:'Green', ORANGE:'Orange', JINGGA:'Orange', COKLAT:'Brown', BROWN:'Brown', IVORY:'Ivory', CREAM:'Cream', EMAS:'Gold', GOLD:'Gold' };
    for (const [k,v] of Object.entries(kw)) if (u.includes(k)) return v;
    return u || 'Lainnya';
  },
  getColorClass(r) {
    const u = String(r||'').toLowerCase();
    if (u.includes('hitam')||u.includes('black')) return 'black';
    if (u.includes('putih')||u.includes('white')||u.includes('ivory')) return 'ivory';
    if (u.includes('silver')||u.includes('abu')||u.includes('gray')) return 'silver';
    if (u.includes('merah')||u.includes('red')) return 'red';
    if (u.includes('biru')||u.includes('blue')) return 'blue';
    return 'silver';
  },
  parseModelType(raw,typeHint='') {
    const modelKey=x=>String(x||'').toUpperCase().replace(/[\s-]+/g,'');
    const rules=Object.values(this.db.priceIndex);
    const wantedModel=modelKey(raw),wantedType=this.normalizeType(typeHint);
    const explicit=typeHint?rules.filter(x=>modelKey(x.model)===wantedModel&&this.normalizeType(x.type)===wantedType):[];
    if(explicit.length===1)return {model:explicit[0].model,type:explicit[0].type};
    const mapModel={'XL-7 MC Hybrid':'XL-7 Hybrid','XL-7 MC':'XL-7'};
    const align=(m,t)=>{
      const nm=mapModel[m]||m, nt=this.normalizeType(t);
      const hits=rules.filter(x=>x.model===nm&&this.normalizeType(x.type)===nt);
      if(hits.length===1)return {model:hits[0].model,type:hits[0].type};
      return {model:m,type:t||''};
    };
    let s = (raw + ' ' + typeHint).toUpperCase().replace(/[.,\/\\_\-()\[\]{}]/g,' ').replace(/\s+/g,' ').trim();
    s = s.replace(/\b20(2[3-9]|3[0-9])\b/g,'').replace(/\bNIK\s*2[56]\b/gi,'').replace(/\bMY\s*2[56]\b/gi,'');
    s = s.replace(/\bXL\s*7\b/g,'XL7').replace(/\s+/g,' ').replace(/\b2TONE\b/g,'TWO TONE').replace(/\b2 TONE\b/g,'TWO TONE').replace(/\b5 DOORS\b/g,'5 DOOR').replace(/\b3 DOORS\b/g,'3 DOOR');
    // Dealer export alias: "NEW BETA AT MC 04" is XL7 Hybrid, even without the model name.
    // Match only the confirmed code and keep legacy XL7/Zeta and other models separate.
    if (/^(?:(?:NEW\s+)?XL7\s+(?:MC\s+)?(?:HYBRID\s+)?)?NEW\s+BETA\s+AT\s+MC\s*04(?:\s+HYBRID)?$/i.test(s.trim())) {
      return align('XL-7 Hybrid', 'New Beta AT');
    }
    // The December dealer workbook puts the 04 code before the XL7 grade.
    const xl7Dealer = s.trim().match(/^XL7\s+04\s+NEW\s+(ZETA|BETA|ALPHA)\s+(MT|AT)(\s+HYBRID)?(\s+TWO TONE)?$/);
    if (xl7Dealer) {
      const [, grade, transmission, hybrid, twoTone] = xl7Dealer;
      const group = hybrid ? 'XL-7 Hybrid' : 'XL-7';
      const type = 'New ' + grade[0] + grade.slice(1).toLowerCase() + ' ' + transmission + (twoTone ? ' (2 Tone)' : '');
      if (rules.filter(x=>x.model===group&&this.normalizeType(x.type)===this.normalizeType(type)).length===1) return align(group,type);
    }
    for (const p of this.db.modelPatterns) {
      if (p.regex.test(s)) {
        let type = p.extract(s).replace(/\s+/g,' ').trim();
        const tu = type.toUpperCase();
        if (tu === 'GA MT' && p.model === 'All New Ertiga') type = 'GA PW';
        else if (tu.includes('GLX AT TWO TONE WHITE')) type = 'GLX AT (Two Tone White & Black)';
        else if (tu.includes('GLX AT TWO TONE')) type = 'GLX AT (Two Tone)';
        else if (tu.includes('GLX AT')) type = 'GLX AT';
        return align(p.model,type);
      }
    }
    // Fallback: cari model di priceIndex
    const normModel = this.normalizeModel(s);
    const candidates = Object.values(this.db.priceIndex).filter(p => this.normalizeModel(p.model) === normModel);
    if (candidates.length > 0) {
      return { model: candidates[0].model, type: candidates[0].type };
    }
    // Fallback: cari berdasarkan kata yang dikenal di daftar model
    const knownModels = [...new Set(Object.values(this.db.priceIndex).map(p => p.model))];
    for (const known of knownModels) {
      if (s.includes(known.toUpperCase().replace(/\s+/g, ' '))) {
        return { model: known, type: '' };
      }
    }
    return null;
  },
  updateFooter() {
    this.dom.footerInfo.textContent = `OTR: ${PERIOD}`;
    this.dom.footerStock.textContent = `Stok: ${this.state.stockDate?'dimuat '+this.state.stockDate:'belum diunggah'} | ${this.state.stockUnits.length||0} unit`;
  },
  stockKey(u) { return String(u?.noRangka||'').trim().toUpperCase(); },
  recentUnit(u) { return {key:this.stockKey(u),model:u.model,type:u.type}; },
  addRecentView(u) {
    const unit=this.recentUnit(u); if(!unit.key)return;
    this.state.recentViews=[unit,...this.state.recentViews.filter(x=>x.key!==unit.key)].slice(0,10);
  },
  toggleFavorite(u) {
    const unit=this.recentUnit(u); if(!unit.key)return;
    const f=this.state.favorites,i=f.findIndex(x=>x.key===unit.key);
    if(i>=0)f.splice(i,1);else f.push(unit);
  },
  isFavorite(idx) {
    const key=this.stockKey(this.state.stockUnits[idx]);
    return !!key&&this.state.favorites.some(x=>x.key===key);
  },
  classifyStock(customer, notes, hasCustomerColumn) {
    const clean = v => String(v ?? '').trim().toUpperCase().replace(/\s+/g,' ');
    const name = clean(customer), note = clean(notes);
    const present = v => v !== '' && !/^(?:[-–—]+|0+|N\/?A|NONE|BELUM|NULL)$/.test(v);
    const display = v => !/\b(?:NON|BUKAN|TIDAK)\s*[- ]?\s*DISPLAY\b/.test(v)
      && /\b(?:DISPLAY|SHOWROOM|TEST[\s-]+DRIVE)\b/.test(v);
    const stock = /^(?:STOK|STOCK|READY)(?: UNIT)?$/;
    const customerNamed = present(name) && !display(name) && !stock.test(name);
    const held = /^(?:HOLD|PENDING|BOOKING|BOOKED|RESERVED|SOLD|TERJUAL|SUDAH TERJUAL|SUDAH TERJUAL KE|SUDAH DIALOKASIKAN)(?:\b|$)/;
    // A real allocation or an explicit hold overrides the display designation.
    if (customerNamed || held.test(note)) return 'allocated';
    if (display(name) || display(note)) return 'display';
    return hasCustomerColumn ? 'ready' : 'unknown';
  },
  stockDisplayLocation(customer, notes) {
    const list = {SALATIGA:'Salatiga',PEMUDA:'Pemuda',PURWODADI:'Purwodadi',BLORA:'Blora',DEMAK:'Demak',JEPARA:'Jepara',BSB:'BSB',KUDUS:'Kudus',PENGGARON:'Penggaron',UNGARAN:'Ungaran',PATI:'Pati',REMBANG:'Rembang',KENDAL:'Kendal',MAJAPAHIT:'Majapahit',SEMARANG:'Semarang'};
    const where = /\b(?:DISPLAY|SHOWROOM|TEST[\s-]+DRIVE)[\s:–-]+(?:(?:DI|DEALER|CABANG|SIT|SUZUKI)\s+)*(SALATIGA|PEMUDA|PURWODADI|BLORA|DEMAK|JEPARA|BSB|KUDUS|PENGGARON|UNGARAN|PATI|REMBANG|KENDAL|MAJAPAHIT|SEMARANG)\b/i;
    for(const source of [customer,notes]){
      const match=String(source??'').match(where);
      if(match)return list[match[1].toUpperCase()];
    }
    return '';
  },
  stockAvailability(u) {
    switch (u?.stockState) {
      case 'ready': return {key:'ready',ready:true,label:'Ready',className:'badge-ready'};
      case 'display': return {key:'display',ready:true,label:u.displayLocation?'Display '+u.displayLocation:'Display · lokasi belum tercatat',className:'badge-stock-display'};
      case 'allocated': return {key:'allocated',ready:false,label:'Terpesan / ditahan',className:'badge-stock-allocated'};
      default: return {key:'unknown',ready:false,label:'Status belum diketahui',className:'badge-stock-listed'};
    }
  },
  addKreditHistory(s) {
    this.state.kreditHistory=[s,...this.state.kreditHistory.filter(x=>
      !(x.leasing===s.leasing&&x.model===s.model&&x.type===s.type&&x.tenor===s.tenor&&x.dpBayar===s.dpBayar&&x.angsuran===s.angsuran))
    ].slice(0,20);
  },

  // ---------- DASHBOARD ----------
  initDashboard() {
    const all = this.state.stockUnits;
    const el = $('dashboard-stock-sub');
    if(el)el.textContent=all.length?`${all.filter(u=>this.stockAvailability(u).ready).length} Ready · ${all.length} tercatat`:'Unggah Excel · cek unit';
    this.renderDashboardStockChart(all);
    if (this.state.kreditHistory.length) {
      const h = this.state.kreditHistory[0];
      const sim = $('dashboard-sim-terakhir');
      if (sim) sim.innerHTML = `<div class="card"><strong>🧮 Simulasi Terakhir</strong><br>${h.model} ${h.type} | ${h.leasing} | ${h.tenor} Bulan<br>DP: ${this.fRupiah(h.dpBayar)} | Angsuran: ${this.fRupiah(h.angsuran)}</div>`;
    }
    if (this.state.favorites.length) {
      const fav = $('dashboard-fav');
      if (fav) fav.innerHTML = '<div class="card"><strong>⭐ Unit Favorit</strong><br>' + this.state.favorites.slice(0,3).map(u=>`${u.model} ${u.type}`).join('<br>') + '</div>';
    }
  },

  chooseDashboardStock() {
    this.navigateTo('stock');
    $('stock-file')?.click();
  },

  renderDashboardStockChart(units) {
    const dest=$('stock-chart-body'), source=$('stock-chart-source');
    if(!dest||!source)return;
    const total=units.length, fmt=n=>n.toLocaleString('id-ID');
    const element=(tag,cls,text)=>{
      const el=document.createElement(tag); if(cls)el.className=cls;
      if(text!=null)el.textContent=text;
      return el;
    };
    const ring=element('div','stock-ring'+(!total?' stock-ring-empty':''));
    if(total){ring.setAttribute('role','img');ring.setAttribute('aria-label',`${fmt(total)} unit tercatat`);}
    else ring.setAttribute('aria-hidden','true');
    ring.append(element('span',null,total?fmt(total):'—'));
    dest.replaceChildren(ring);
    source.textContent='';
    if(!total) {
      const info=element('div','stock-chart-empty');
      info.append(element('strong',null,this.state.stockDate?'Tidak ada unit yang terbaca':'Stok belum dimuat'),
        element('p',null,this.state.stockDate?'Periksa isi atau pilih file Excel lain.':'Muat file Excel untuk melihat jumlah per tipe.'));
      const load=element('button',null,'Muat Excel');load.type='button';
      load.addEventListener('click',()=>this.chooseDashboardStock());
      info.append(load);dest.append(info);return;
    }
    const groups=new Map(); let nik25=0,nik26=0;
    for(const unit of units) {
      const model=String(unit.model||'').trim(),type=String(unit.type||'').trim();
      const key=JSON.stringify([model,unit.normalizedType||this.normalizeType(type)]);
      if(!groups.has(key))groups.set(key,{label:[model,type].filter(Boolean).join(' ')||'Tipe tidak dikenal',n:0});
      groups.get(key).n++;
      if(unit.nikGroup==='25')nik25++;
      if(unit.nikGroup==='26')nik26++;
    }
    const rows=[...groups.values()].sort((a,b)=>b.n-a.n||a.label.localeCompare(b.label,'id'));
    const segments=rows.length>4?[...rows.slice(0,3),{label:`${rows.length-3} tipe lainnya`,n:rows.slice(3).reduce((s,r)=>s+r.n,0)}]:rows;
    const colors=['#49a9ff','#42dfb1','#ffbb73','#a894f7'];
    let cum=0;
    const stops=segments.map((seg,k)=>{
      const start=cum/total;cum+=seg.n;
      return `${colors[k]} ${start}turn ${cum/total}turn`;
    });
    ring.style.backgroundImage=`conic-gradient(${stops.join(',')})`;
    const info=element('div','stock-chart-info');
    const list=element('ul','stock-chart-legend');
    segments.forEach((seg,k)=>{
      const li=element('li'), dot=element('i'), label=element('span',null,seg.label);
      label.title=seg.label;dot.style.backgroundColor=colors[k];dot.setAttribute('aria-hidden','true');
      li.style.setProperty('--stock-hue',colors[k]);
      li.style.setProperty('--stock-share',`${100*seg.n/total}%`);
      li.append(dot,label,element('strong',null,fmt(seg.n)));list.append(li);
    });
    info.append(list);dest.append(info);
    source.textContent=`NIK 25: ${fmt(nik25)} · NIK 26: ${fmt(nik26)}`;
    if(rows.length>4){
      const details=element('details','stock-chart-details');
      details.append(element('summary',null,`Lihat semua ${fmt(rows.length)} tipe`));
      const counts=element('dl','stock-chart-counts');
      rows.forEach(row=>{
        const pair=element('div');pair.append(element('dt',null,row.label),element('dd',null,fmt(row.n)));counts.append(pair);
      });
      details.append(counts);info.append(details);
    }
  },

  // ---------- PRICELIST ----------
  openModelPrice(model) {
    const cat = Object.keys(CATEGORIES_MAP).find(key => CATEGORIES_MAP[key].includes(model));
    if (!cat) return;
    this.state.last = { ...this.state.last, category: cat, model, type: '' };
    this.navigateTo('pricelist');
  },

  updateNIKDropdown(cid, model, type, preferred = null) {
    const dd = document.getElementById(cid);
    if (!dd) return;
    dd.innerHTML = '<option value="">-- Pilih NIK --</option>';
    dd.disabled = true;
    if (!model || !type) return;
    const pd = this.db.priceIndex[model + '|' + type];
    if (!pd) return;
    dd.innerHTML = '<option value="nik26">NIK 26</option><option value="nik25">NIK 25</option>';
    dd.disabled = false;
    dd.value = ['nik25','nik26'].includes(preferred) ? preferred : pd.nik25 && !pd.nik26 ? 'nik25' : 'nik26';
  },
  initPricelist() {
    const c = $('cat-select'); if (!c) return;
    c.innerHTML = '<option value="">-- Pilih Kategori --</option>';
    for (const k in CATEGORIES_MAP) c.innerHTML += `<option value="${k}">${k}</option>`;
    if (this.state.last.category) c.value = this.state.last.category;
    const m = $('model-select'); if (m) { m.innerHTML = '<option value="">-- Pilih Model --</option>'; m.disabled = true; }
    const t = $('type-select'); if (t) { t.innerHTML = '<option value="">-- Pilih Type --</option>'; t.disabled = true; }
    const ns = $('nik-selector'); if (ns) ns.classList.add('hidden');
    const nd = $('nik-dropdown'); if (nd) { nd.innerHTML = ''; nd.disabled = true; }
    const pd = $('price-display'); if (pd) pd.classList.add('hidden');
    if (this.state.last.category) this.loadModels();
  },
  loadModels() {
    const pd = $('price-display'); if (pd) pd.classList.add('hidden');
    this.state.selectedPrice = null;
    const cat = $('cat-select')?.value;
    const s = $('model-select'); if (!s) return;
    s.innerHTML = '<option value="">-- Pilih Model --</option>';
    this.state.last.category = cat;
    if (!cat) { s.disabled = true; this.saveState(); return; }
    s.disabled = false;
    (CATEGORIES_MAP[cat] || []).forEach(m => s.innerHTML += `<option value="${m}">${m}</option>`);
    const t = $('type-select'); if (t) { t.disabled = true; t.innerHTML = '<option value="">-- Pilih Type --</option>'; }
    const ns = $('nik-selector'); if (ns) ns.classList.add('hidden');
    if (this.state.last.model && CATEGORIES_MAP[cat]?.includes(this.state.last.model)) {
      s.value = this.state.last.model;
      this.loadTypes();
    }
    this.saveState();
  },
  loadTypes() {
    const pd = $('price-display'); if (pd) pd.classList.add('hidden');
    this.state.selectedPrice = null;
    const model = $('model-select')?.value;
    const s = $('type-select'); if (!s) return;
    s.innerHTML = '<option value="">-- Pilih Type --</option>';
    this.state.last.model = model;
    if (!model) { s.disabled = true; this.saveState(); return; }
    s.disabled = false;
    const types = Object.keys(this.db.priceIndex).filter(k => k.startsWith(model + '|')).map(k => k.split('|')[1]);
    types.forEach(t => s.innerHTML += `<option value="${t}">${t}</option>`);
    if (this.state.last.type && types.includes(this.state.last.type)) {
      s.value = this.state.last.type;
      this.showPriceAndStock(true);
    }
    this.saveState();
  },
  showPriceAndStock(restoreNIK = false) {
    const model = $('model-select')?.value, type = $('type-select')?.value;
    if (!model || !type) { $('price-display')?.classList.add('hidden'); this.state.selectedPrice=null; return; }
    this.state.last.type = type;
    this.updateNIKDropdown('nik-dropdown', model, type, restoreNIK ? this.state.selectedNIK : null);
    const ns = $('nik-selector'), nd = $('nik-dropdown');
    if (ns && nd) ns.classList.toggle('hidden', nd.disabled);
    if (nd && !nd.disabled) this.state.selectedNIK = nd.value;
    this.updatePriceDisplay();
    this.showStockSummary();
    this.saveState();
  },
  updatePriceDisplay() {
    const model = $('model-select')?.value, type = $('type-select')?.value;
    const nd = $('nik-dropdown');
    if (nd && !nd.disabled) this.state.selectedNIK = nd.value;
    const key = model + '|' + type, pd = this.db.priceIndex[key];
    if (!pd) return;
    const current = this.promoActive();
    const d = current ? pd[this.state.selectedNIK] : null;
    this.saveState();
    const disp = $('price-display'); if (disp) disp.classList.remove('hidden');
    this.state.selectedPrice = { model, type, otr: pd.otr, nett: d?.nett ?? null };
    const c = $('price-content');
    if (!c) return;
    const promo = d ? this.fRupiah(d.total_discount) : 'Belum tersedia';
    const nik = this.state.selectedNIK === 'nik25' ? 'NIK 25' : 'NIK 26';
    c.innerHTML = `<div class="quote-intro"><span class="quote-kicker">PLAT H &amp; K</span><span class="quote-chip">${nik}</span></div>
      <h2 class="quote-title">${model} ${type}</h2>
      ${current?'':'<p class="data-note">Masa pricelist berakhir. OTR hanya referensi; harga nett menunggu data baru.</p>'}
      <dl class="ssc-quote-totals">
        <div><dt>OTR</dt><dd>${this.fRupiah(pd.otr)}</dd></div>
        <div><dt>Total Diskon</dt><dd>${promo}</dd></div>
        <div class="ssc-quote-nett"><dt>Harga Nett</dt><dd>${this.fRupiah(d?.nett)}</dd></div>
      </dl>
      <div class="price-breakdown" style="margin-top:.48rem;padding-top:.27rem;border-top:1px solid #dce5ef" role="group" aria-label="Rincian diskon">
        ${this.creditLine('Diskon', this.fRupiah(d?.discount))}
        ${this.creditLine('Cashback wilayah', this.fRupiah(d?.cashback))}
      </div>`;
  },
  findStockUnits(model, type) {
    if(!model||!type)return [];
    const canonical=s=>String(s||'').trim().toUpperCase().replace(/\s+/g,' ');
    return this.state.stockUnits.filter(u=>canonical(u.model)===canonical(model)&&u.normalizedType===this.normalizeType(type));
  },
  showStockSummary() {
    const model = $('model-select')?.value, type = $('type-select')?.value;
    if (!model || !type) return;
    const selectedYear = this.state.selectedNIK === 'nik25' ? '25' : '26';
    const units = this.findStockUnits(model, type).filter(u => u.nikGroup === selectedYear);
    const c = $('stock-summary-pricelist'); if (!c) return;
    if (!this.state.stockDate) { c.innerHTML = '<p class="data-note">Stok belum tersedia. Unggah daftar stok untuk mengecek.</p>'; return; }
    if (!units.length) {
      c.innerHTML = '<p class="data-note">Tipe dan NIK ini tidak tercatat di file stok.</p>';
      return;
    }
    const colors = new Map();
    let ready = 0;
    units.forEach(u => {
      const color = this.getColorName(u.warna) || u.warna || 'Lainnya';
      if (!colors.has(color)) colors.set(color, {ready:0, display:new Map(), allocated:0, unknown:0});
      const row = colors.get(color), status = this.stockAvailability(u);
      if (status.ready) { row.ready++; ready++; }
      if (status.key === 'display') {
        const location = u.displayLocation || 'Lokasi belum tercatat';
        row.display.set(location, (row.display.get(location) || 0) + 1);
      } else if (!status.ready) row[status.key]++;
    });
    const esc = value => this.escapeStockText(value);
    const badge = (kind, label) => `<span class="ssc-stock-pill ssc-stock-${kind}">${esc(label)}</span>`;
    const rows = [...colors].map(([color, row]) => {
      const places = [...row.display].sort(([a],[b]) => a.localeCompare(b, 'id'));
      const display = places.map(([place, count]) => badge('display', `${count} Display${place === 'Lokasi belum tercatat' ? ' · lokasi belum tercatat' : ' '+place}`)).join('');
      return `<li class="ssc-stock-row"><span class="ssc-stock-color"><i class="color-dot ${this.getColorClass(color)}" aria-hidden="true"></i>${esc(color)}</span>
        <span class="ssc-stock-tags">${row.ready ? badge('ready', `${row.ready} Ready`) : ''}${display}${row.allocated ? badge('held', `${row.allocated} Terpesan / ditahan`) : ''}${row.unknown ? badge('held', `${row.unknown} Belum diketahui`) : ''}</span></li>`;
    }).join('');
    c.innerHTML = `<section class="ssc-price-stock" aria-label="Stok per warna">
      <div class="ssc-stock-heading"><h3>Stok per Warna</h3>${badge('ready', `${ready} Ready`)}</div>
      <ul class="ssc-stock-rows">${rows}</ul></section>`;
  },
  goToKreditFromPricelist() {
    if (!this.state.selectedPrice) return;
    this.navigateTo('kredit', { tab: 'paket' });
    const { model, type } = this.state.selectedPrice;
    let cat = '';
    for (const k in CATEGORIES_MAP) if (CATEGORIES_MAP[k].includes(model)) { cat = k; break; }
    const ce = $('kredit-cat-paket'); if (ce) ce.value = cat;
    this.loadKreditModelsPaket();
    const me = $('kredit-model-paket'); if (me) me.value = model;
    this.loadKreditTypesPaket();
    const te = $('kredit-type-paket'); if (te) te.value = type;
    this.onKreditTypeChangePaket();
    const ne = $('kredit-nik-dropdown-paket'); if (ne && !ne.disabled) ne.value = this.state.selectedNIK;
    const tre = $('kredit-tenor-paket'); if (tre) tre.value = '60';
    this.showAllLeasingResult();
  },

  // ---------- KREDIT ----------
  initKredit() {
    const tab = this.state.kreditTab || 'manual';
    document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
    document.querySelectorAll('.tab-panel').forEach(p => p.classList.add('hidden'));
    if (tab === 'manual') {
      const b = $('tab-btn-manual'); if (b) b.classList.add('active');
      $('panel-manual')?.classList.remove('hidden');
      this.initManualTab();
    } else {
      const b = $('tab-btn-paket'); if (b) b.classList.add('active');
      $('panel-paket')?.classList.remove('hidden');
      this.initPaketTab();
    }
  },
  switchKreditTab(tab) {
    this.state.kreditTab = tab;
    if (this.browserNav && window.history.state?.sscPage === 'kredit') {
      try { window.history.replaceState({ ...window.history.state, sscTab: tab }, ''); } catch {}
    }
    this.initKredit();
  },
  initPaketTab() {
    const c = $('kredit-cat-paket'); if (c) { c.innerHTML = '<option value="">-- Pilih Kategori --</option>'; for (const k in CATEGORIES_MAP) c.innerHTML += `<option value="${k}">${k}</option>`; }
    const m = $('kredit-model-paket'); if (m) { m.innerHTML = '<option value="">-- Pilih Model --</option>'; m.disabled = true; }
    const t = $('kredit-type-paket'); if (t) { t.innerHTML = '<option value="">-- Pilih Type --</option>'; t.disabled = true; }
    const ns = $('kredit-nik-selector-paket'); if (ns) ns.classList.add('hidden');
    const tn = $('kredit-tenor-paket'); if (tn) { tn.disabled = true; tn.value = '60'; }
    const r = $('kredit-result'); if (r) { r.innerHTML = ''; r.classList.add('hidden'); }
    const s = $('kredit-sort-options'); if (s) s.classList.add('hidden');
  },
  loadKreditModelsPaket() {
    $('kredit-result')?.classList.add('hidden'); $('kredit-tenor-paket').disabled=true; $('kredit-nik-selector-paket')?.classList.add('hidden'); $('kredit-sort-options')?.classList.add('hidden');
    const cat = $('kredit-cat-paket')?.value;
    const s = $('kredit-model-paket'); if (!s) return;
    s.innerHTML = '<option value="">-- Pilih Model --</option>';
    if (!cat) { s.disabled = true; return; }
    s.disabled = false;
    (CATEGORIES_MAP[cat] || []).forEach(m => s.innerHTML += `<option value="${m}">${m}</option>`);
    const t = $('kredit-type-paket'); if (t) { t.disabled = true; t.innerHTML = '<option value="">-- Pilih Type --</option>'; }
  },
  loadKreditTypesPaket() {
    $('kredit-result')?.classList.add('hidden'); $('kredit-tenor-paket').disabled=true; $('kredit-nik-selector-paket')?.classList.add('hidden'); $('kredit-sort-options')?.classList.add('hidden');
    const model = $('kredit-model-paket')?.value;
    const s = $('kredit-type-paket'); if (!s) return;
    s.innerHTML = '<option value="">-- Pilih Type --</option>';
    if (!model) { s.disabled = true; return; }
    s.disabled = false;
    const types = Object.keys(this.db.priceIndex).filter(k => k.startsWith(model + '|')).map(k => k.split('|')[1]);
    types.forEach(t => s.innerHTML += `<option value="${t}">${t}</option>`);
  },
  onKreditTypeChangePaket() {
    const model = $('kredit-model-paket')?.value, type = $('kredit-type-paket')?.value;
    if (!model || !type) { $('kredit-result')?.classList.add('hidden'); return; }
    this.updateNIKDropdown('kredit-nik-dropdown-paket', model, type);
    const ns = $('kredit-nik-selector-paket'), nd = $('kredit-nik-dropdown-paket');
    if (ns && nd) ns.classList.toggle('hidden', nd.disabled);
    const tn = $('kredit-tenor-paket'); if (tn) { tn.disabled = false; tn.value = '60'; }
    const r = $('kredit-result'); if (r) { r.classList.add('hidden'); }
    const s = $('kredit-sort-options'); if (s) s.classList.add('hidden');
    this.showAllLeasingResult(); // ✅ perbaikan poin 1
  },
  setSortMode(mode) { this.state.kreditSortMode = mode; this.showAllLeasingResult(); },
  creditLine(label, val, tone = "") {
    return `<div class="detail-row"${tone ? ` data-tone="${tone}"` : ""}><span>${label}</span><strong>${val}</strong></div>`;
  },
  promoActive() {
    const date = new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Jakarta',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
    return date >= '2026-12-05' && date <= '2026-12-31';
  },
  sufiAmount(p) {
    return p?.leasing === 'SUFI' && this.promoActive()
      ? this.data.sufiSubsidi[p.model + '|' + p.type] || 0 : 0;
  },
  creditMoneyLines(pd,nik,deductions,tdp) {
    const active=this.promoActive(),promo=active?pd[nik]:null;
    const disc=promo?.discount??(active&&!pd[nik]?null:0);
    const cash=promo?.cashback??(active&&!pd[nik]?null:0);
    const {dealer,sufi}=deductions;
    return this.creditLine('OTR',this.fRupiah(pd.otr))
      +this.creditLine('Diskon',this.fRupiah(disc))
      +this.creditLine('Cashback wilayah',this.fRupiah(cash))
      +(sufi?this.creditLine('Potongan DP SUFI',this.fRupiah(sufi)):'')
      +this.creditLine('Total diskon',this.fRupiah(disc==null||cash==null?null:dealer+sufi))
      +this.creditLine('TDP leasing',this.fRupiah(tdp));
  },
  creditCard(p, pd, nik) {
    const conditions = this.promoActive();
    const source = p.periode === 'Brosur tanpa tanggal' ? 'Referensi brosur SUFI' : 'Referensi ' + p.periode;
    const d = conditions ? pd[nik]?.total_discount : 0;
    const sub = this.sufiAmount(p);
    const deductions={dealer:d||0,sufi:sub};
    const c = calcCredit(p,deductions.dealer,deductions.sufi);
    const scheme = p.skema === 'FIFTY' ? 'ADDB' : p.skema === 'BELUM DIKONFIRMASI' ? 'Skema belum dikonfirmasi' : p.skema;
    const first = p.skema === 'ADDM' ? 'Angsuran pertama sudah termasuk dalam TDP.'
      : (p.skema === 'ADDB' || p.skema === 'FIFTY') ? 'Angsuran pertama dibayar terpisah dari TDP.'
      : 'Tabel tidak menjelaskan apakah angsuran pertama termasuk TDP.';

    return {
      c, deductions, html: `<section class="leasing-card quote-card" data-lender="${p.leasing}">
      <div class="credit-card-banner">
        <div class="quote-intro"><span class="quote-kicker">${p.leasing}</span><span class="quote-chip">${p.tenor} bulan</span></div>
        <h3 class="quote-title">${p.program}</h3>
        <p class="quote-source">${source} <span aria-hidden="true">·</span> ${scheme}</p>
      </div>
      <div class="credit-metrics">
        <div class="credit-metric credit-metric--dp"><span>DP Bayar${d || sub ? ' (estimasi)' : ''}</span><strong>${this.fRupiah(c?.dp)}</strong></div>
        <div class="credit-metric credit-metric--installment"><span>${p.angsuranAkhir ? 'Angsuran 1–11' : 'Cicilan / bulan'}</span><strong>${this.fRupiah(p.angsuran)}</strong></div>
      </div>`
      + (p.angsuranAkhir ? this.creditLine('Angsuran terakhir (ke-12)',this.fRupiah(p.angsuranAkhir)) : '')
      + `<div class="credit-card-money-lines">${this.creditMoneyLines(pd,nik,deductions,p.tdp)}</div><div class="payment-total">${this.creditLine('Total investasi',this.fRupiah(c?.total))}</div>
      <details class="payment-details"><summary>Rincian perhitungan</summary>`
      + '<p class="data-note">' + first + '</p>'
      + (sub ? '<p class="data-note">Potongan DP SUFI otomatis sesuai syarat SKPK dan faktur Desember 2026.</p>' : '')
      + (conditions && d == null ? '<p class="data-note">Diskon untuk NIK ini belum tersedia.</p>' : '')
      + (p.skema==='FIFTY' ? this.creditLine('Jadwal di luar TDP','11 cicilan reguler + 1 cicilan terakhir')
        : creditPaymentSchedule(p) ? this.creditLine('Jumlah angsuran di luar TDP',String(p.jumlahAngsuran))
        : this.creditLine('Jumlah tercantum di tabel',`× ${p.jumlahAngsuran} (belum dikonfirmasi)`))
      + '</details>'
      + (!c ? '<p class="data-note">Potongan melebihi bayar pertama. Minta hitungan baru dari leasing.</p>' : '')
      + '</section>'
    };
  },
  creditReferencePanel(model,type,tenor,onlyLeasing='',nik) {
    const entries=(this.db.referenceIndex?.[[model,type,tenor].join('|')]||[]).filter(r=>!onlyLeasing||r.leasing===onlyLeasing);
    if(!entries.length)return '';
    const pd=this.db.priceIndex?.[model+'|'+type];
    const dealerDiscount=this.promoActive()&&/^nik(?:25|26)$/.test(nik||'')?pd?.[nik]?.total_discount:null;
    const cards=entries.map(r=>{
      const canEstimate=pd?.otr===r.otr&&Number.isSafeInteger(r.tdp)&&Number.isSafeInteger(dealerDiscount)&&dealerDiscount>=0&&dealerDiscount<r.tdp;
      const dpBayar=canEstimate?r.tdp-dealerDiscount:null;
      const step=r.leasing==='SUFI', title=step?'SUFI Eazy Flexi · November 2026':r.leasing==='MUF'?'MUF · September 2026':'Adira Nasabah Baru · September 2026';
      const schedule=step?r.payments.map(p=>this.creditLine('Angsuran bulan ke-'+p.month,this.fRupiah(p.amount))).join('')
        :this.creditLine('Angsuran per bulan',this.fRupiah(r.angsuran))+this.creditLine('Skema',r.leasing==='MUF'?'ADDB · angsuran pertama terpisah dari TDP':'Tidak dicantumkan dalam tabel');
      const terms=step?'Empat pembayaran terjadwal, bukan cicilan bulanan. Cek ketersediaan dan syarat promo ke SUFI.'
        :r.leasing==='MUF'?'Paket lama dengan syarat profil pemohon, masa kerja/usaha, dan kepemilikan rumah. Konfirmasi ketersediaan dan syarat terbaru ke MUF.':'Referensi paket nasabah baru. Konfirmasi status dan skema angsuran ke Adira.';
      return '<div class="card"><h3>'+title+'</h3>'+this.creditLine('OTR',this.fRupiah(r.otr))+this.creditLine('TDP di tabel',this.fRupiah(r.tdp))+(canEstimate?this.creditLine('Total diskon dealer',this.fRupiah(dealerDiscount)):'')+this.creditLine('DP Bayar',canEstimate?this.fRupiah(dpBayar)+' (estimasi)':'Belum tersedia','dp')+schedule+'<p class="data-note">'+terms+'</p></div>';
    }).join('');
    return '<section class="card availability-panel"><h3>Referensi paket leasing</h3><p class="data-note">TDP dan angsuran dari brosur. Jika OTR cocok, estimasi DP Bayar = TDP dikurangi total diskon dealer untuk NIK yang dipilih. Paket ini belum dikonfirmasi untuk periode sekarang dan tidak dipakai di kalkulator DP manual.</p>'+cards+'</section>';
  },
  showAllLeasingResult() {
    const c = $('kredit-result'); if (!c) return;
    const model = $('kredit-model-paket')?.value, type = $('kredit-type-paket')?.value;
    const tenor = Number($('kredit-tenor-paket')?.value), nik = $('kredit-nik-dropdown-paket')?.value;
    const pd = this.db.priceIndex[model + '|' + type];
    c.classList.toggle('hidden',!pd || !tenor);if (!pd || !tenor) { c.innerHTML=''; return; }

    const cards=[], empty=[];
    for (const l of ALL_LEASINGS) {
      const pk = this.db.leasingIndex[[l,model,type,tenor].join('|')] || [];
      if (!pk.length) empty.push(`<div class="availability"><strong>${l}</strong><span>Belum tersedia</span></div>`);
      for (const p of pk) cards.push(this.creditCard(p,pd,nik));
    }
    const metric=this.state.kreditSortMode==='dp' ? 'dp' : 'total';
    cards.sort((a,b)=>(a.c?.[metric] ?? Infinity) - (b.c?.[metric] ?? Infinity));
    $('kredit-sort-options')?.classList.toggle('hidden',cards.length < 2);
    c.innerHTML = `<div class="comparison-heading"><div><span class="quote-kicker">HASIL PERBANDINGAN</span><h2>${model} ${type}</h2></div><span class="quote-chip">${nik==='nik25'?'NIK 25':'NIK 26'}</span></div>`
      + `<div class="quote-grid">${cards.map(x=>x.html).join('')}</div>`
      + this.creditReferencePanel(model,type,tenor,'',nik)
      + (empty.length ? `<section class="card availability-panel"><h3>Paket reguler belum tersedia</h3>${empty.join('')}</section>` : '');
  },
  initManualTab() {
    const sel=$('manual-leasing-select'), model=$('manual-model'),type=$('manual-type');
    if(sel) sel.innerHTML='<option value="">Pilih leasing</option>'+ALL_LEASINGS.map(x=>'<option value="'+x+'">'+x+'</option>').join('');
    if(model) model.innerHTML='<option value="">Pilih model</option>'+Object.entries(CATEGORIES_MAP).map(([name,items])=>
      '<optgroup label="'+name+'">'+items.map(x=>'<option value="'+x+'">'+x+'</option>').join('')+'</optgroup>').join('');
    if(type) {type.innerHTML='<option value="">Pilih tipe</option>';type.disabled=true;}
    $('manual-nik-selector')?.classList.add('hidden');
    $('manual-unit-section')?.classList.add('hidden');
    $('manual-dp-box')?.classList.add('hidden');
  },
  onManualLeasingChange() {
    const l=$('manual-leasing-select')?.value, ok=this.data.packages.some(p=>p.leasing===l);
    $('manual-unit-section')?.classList.toggle('hidden',!ok);
    $('manual-no-data').textContent=l&&!ok?'Tabel '+l+' belum tersedia.':'';
    this.hitungManualPerLeasing();
  },
  loadManualTypes() {
    const m=$('manual-model')?.value,s=$('manual-type');if(!s)return;
    s.innerHTML='<option value="">Pilih tipe</option>';
    s.disabled=!m;
    if(m)Object.keys(this.db.priceIndex).filter(k=>k.startsWith(m+'|')).map(k=>k.split('|')[1])
      .forEach(x=>s.innerHTML+='<option value="'+x+'">'+x+'</option>');
    $('manual-nik-selector')?.classList.add('hidden');
    this.hitungManualPerLeasing();
  },
  onManualTypeChange() {
    const model=$('manual-model')?.value,type=$('manual-type')?.value;
    this.updateNIKDropdown('manual-nik-dropdown',model,type);
    $('manual-nik-selector')?.classList.toggle('hidden',!model||!type||$('manual-nik-dropdown')?.disabled);
    this.hitungManualPerLeasing();
  },
  onManualAmount(input) {
    const clean=input.value.replace(/\D/g,'');
    input.value=clean?this.formatRupiahInput(clean):'';
    this.hitungManualPerLeasing();
  },
  hitungManualPerLeasing() {
    const leasing=$('manual-leasing-select')?.value,model=$('manual-model')?.value,type=$('manual-type')?.value;
    const r=$('manual-result'),box=$('manual-dp-box'),hint=$('manual-dp-min');
    this.lastManualSummary=null;
    if(!r||!box||!hint)return;
    const t=Number($('manual-tenor')?.value),nik=$('manual-nik-dropdown')?.value,pd=this.db.priceIndex[model+'|'+type];
    if(!leasing||!pd||!t){r.innerHTML='';box.classList.add('hidden');return;}
    const pk=this.db.leasingIndex[[leasing,model,type,t].join('|')]||[];
    const cards=pk.map(p=>({...this.creditCard(p,pd,nik),p}));
    const raw=$('manual-dp')?.value,dp=raw?this.parseRupiahInput(raw):null;
    const plan=manualCreditPlan(cards,dp,pd.otr);
    box.classList.toggle('hidden',plan.min==null);
    hint.textContent=plan.min==null?'':'Minimum '+this.fRupiah(plan.min)+' dari tabel leasing.';
    const alert=(msg)=>'<p class="manual-dp-summary manual-dp-warning" role="status">'+msg+'</p>';
    if(!pk.length||plan.state==='no-data'){const refs=this.creditReferencePanel(model,type,t,leasing,nik);r.innerHTML=refs||alert('Paket tipe dan tenor ini belum tersedia.');return;}
    if(plan.state==='empty'){r.innerHTML='';return;}
    if(plan.state==='invalid'){r.innerHTML=alert('DP Bayar harus di bawah harga OTR.');return;}
    if(plan.state==='low'){r.innerHTML=alert('DP Bayar kurang '+this.fRupiah(plan.min-dp)+' dari minimum.');return;}
    const render=(card,exact)=>{
      const p=card.p,{dealer,sufi}=card.deductions,tdp=manualLeaseTdp(dp,card.deductions);
      const sch=creditPaymentSchedule(p);
      const last=exact?sch?.final||null:plan.final||null;
      const monthly=exact?p.angsuran:plan.monthly;
      const total=exact?card.c.total:plan.total;
      const count=exact?(sch?.regular??p.jumlahAngsuran):(plan.regularCount??plan.printedCount??p.jumlahAngsuran);
      const noKnownSchedule=p.leasing==='BCA'&&!sch;
      const safeEstimate=exact?'Sesuai tabel':'Estimasi';
      let display='<div class="manual-sheet-head"><div><span>Tipe</span><h3>'+p.model+' '+p.type+'</h3></div>'
        +'<span class="manual-meta">'+leasing+' · '+t+' bulan</span></div>';
      display+='<div class="manual-key-metrics" role="status"><div data-tone="dp"><span>DP Bayar</span><strong>'+this.fRupiah(dp)+'</strong></div>'
        +'<div data-tone="installment"><span>'+(last?'Angsuran 1–'+count:exact?'Angsuran':'Estimasi angsuran')+'</span><strong>'+this.fRupiah(monthly)+'</strong>'
        +(monthly!=null?'<small>per bulan</small>':'')+'</div></div>';
      if(last)display+=this.creditLine('Angsuran ke-'+p.tenor+(exact?'':' (estimasi)'),this.fRupiah(last));
      if(noKnownSchedule)display+=this.creditLine('Jadwal tercantum','× '+count);
      display+='<div class="manual-money-lines">'+this.creditMoneyLines(pd,nik,card.deductions,tdp)+'</div>';
      display+='<div class="manual-total-line">'+this.creditLine(exact?'Total investasi':'Total investasi (estimasi)',this.fRupiah(total))+'</div>';
      const details=(!exact?'<p class="data-note">Simulasi, bukan penawaran leasing.</p>':'')
        +(noKnownSchedule?'<p class="data-note">BCA belum mencantumkan apakah angsuran pertama termasuk TDP. Total tidak diasumsikan.</p>':'')
        +(!exact&&last?'<p class="data-note">Fifty Deal 0%: tambahan TDP mengurangi angsuran terakhir jika biaya tetap.</p>':'')
        +(!exact&&!last&&monthly!=null?'<p class="data-note">'+plan.method+': angsuran tabel × (OTR − TDP hitung) ÷ (OTR − TDP tabel).</p>':'')
        +(monthly==null?'<p class="data-note">DP ini di luar rentang estimasi dari paket tabel.</p>':'')
        +(sufi?'<p class="data-note">Potongan SUFI otomatis sesuai syarat SKPK dan faktur Desember 2026.</p>':'');
      return '<section class="manual-simple-result"><p class="manual-result-kicker">HASIL KREDIT <span>'+safeEstimate+'</span></p>'+display
        +'<details class="manual-extra"><summary>Rincian & paket acuan</summary>'+details+card.html+'</details></section>';
    };
    r.innerHTML=plan.state==='exact'?plan.cards.map(x=>render(x,true)).join(''):render(plan.ref,false);
    const ref=plan.state==='exact'?plan.cards[0]:plan.ref;
    const monthly=plan.state==='exact'?ref.p.angsuran:plan.monthly;
    const final=plan.state==='exact'?ref.p.angsuranAkhir:plan.final;
    const total=plan.state==='exact'?ref.c.total:plan.total;
    if(monthly!=null&&(plan.state!=='exact'||plan.cards?.length===1)) {
      this.lastManualSummary={model,type,leasing,tenor:t,dpBayar:dp,angsuran:monthly,totalInvestasi:total,final:final||0,
        count:final?11:ref.p.leasing==='BCA'?ref.p.jumlahAngsuran:t,estimate:plan.state!=='exact'};
      r.insertAdjacentHTML('beforeend','<button type="button" class="btn-outline btn-sm copy-credit" onclick="APP.copyManualSummary()">Salin ringkasan</button>');
    }
  },

  async copyManualSummary() {
    const m=this.lastManualSummary;
    if(!m)return;
    const caption=[m.model+' '+m.type+' · '+m.leasing+' · '+m.tenor+' bulan','DP Bayar: '+this.fRupiah(m.dpBayar),
      (m.estimate?'Estimasi angsuran: ':'Angsuran tabel: ')+this.fRupiah(m.angsuran)+'/bulan'
        +(m.final?' × 11':m.leasing==='BCA'?' (× '+m.count+' tercantum di tabel)':''),
      ...(m.final?['Angsuran ke-12'+(m.estimate?' (estimasi)':'')+': '+this.fRupiah(m.final)]:[]),
      ...(m.totalInvestasi!=null?['Total investasi'+(m.estimate?' (estimasi)':'')+': '+this.fRupiah(m.totalInvestasi)]:[]),
      'Konfirmasi ke leasing sebelum penawaran.'].join('\n');
    try{await navigator.clipboard.writeText(caption);this.addKreditHistory(m);this.toast('Ringkasan disalin.');}
    catch{this.toast('Gagal menyalin. Pilih teks hasil untuk menyalin manual.',true);}
  },

  // ---------- STOCK ----------
  initStockPage() {
    this.setupDragDrop();
    if (this.state.stockUnits.length) {
      $('stock-summary')?.classList.remove('hidden');
      this.populateFilters();
      if (this.state.last.filterModel) { const el = $('stock-model'); if (el) el.value = this.state.last.filterModel; }
      if (this.state.last.filterType) { this.onStockModelChange(); const el = $('stock-type'); if (el) el.value = this.state.last.filterType; }
      if (this.state.last.filterNik) { const el = $('stock-nik'); if (el) el.value = this.state.last.filterNik; }
      if (this.state.last.filterColor) { const el = $('stock-color'); if (el) el.value = this.state.last.filterColor; }
      if (this.state.last.search) { const el = $('stock-search'); if (el) el.value = this.state.last.search; }
      this.applyFilters();
      $('stock-filters')?.classList.remove('hidden');
    }
  },

  loadStockReader() {
    if(typeof XLSX!=='undefined')return Promise.resolve();
    if(this.stockReaderPromise)return this.stockReaderPromise;
    this.stockReaderPromise=new Promise((resolve,reject)=>{
      const script=document.createElement('script');
      script.src='https://cdn.sheetjs.com/xlsx-0.20.0/package/dist/xlsx.full.min.js';
      script.integrity='sha384-7hwyYzxURfZMLwHgvEKrYEmM5tX+1DVWK5iDR4R69bOQeY90Q8B8n9Cobuyqybhw';
      script.crossOrigin='anonymous';script.async=true;
      script.onload=()=>typeof XLSX==='undefined'?reject(new Error('Pembaca Excel tidak tersedia.')):resolve();
      script.onerror=()=>{script.remove();reject(new Error('Pembaca Excel gagal dimuat. Periksa koneksi, lalu coba lagi.'));};
      document.head.appendChild(script);
    }).catch(err=>{this.stockReaderPromise=null;throw err;});
    return this.stockReaderPromise;
  },
  async handleStockUpload(input) {
    const file = input.files[0];
    if (!file) return;
    this.state.activeFileName = file.name;
    if (!file.name.match(/\.(xlsx|xls)$/i)) {
      const s = $('upload-status'); if (s) s.innerHTML = '❌ Format tidak didukung. Gunakan .xlsx atau .xls';
      return;
    }
    const job=this.stockImportJob=(this.stockImportJob||0)+1;
    try {
      if(typeof XLSX==='undefined'){
        const label=$('upload-status');if(label)label.textContent='Menyiapkan pembaca Excel…';
        await this.loadStockReader();
      }
    } catch(err) {
      const label=$('upload-status');if(job===this.stockImportJob&&label)label.textContent=err.message;
      input.value='';return;
    }
    if(job!==this.stockImportJob)return;
    const pc = $('upload-progress-container'); if (pc) pc.classList.remove('hidden');
    this.setProgressStep(0, 'Membaca File');
    const reader = new FileReader();
    const startTime = performance.now();
    reader.onload = e => {
      if(job!==this.stockImportJob)return;
      try {
        this.setProgressStep(1, 'Parsing Data');
        const data = new Uint8Array(e.target.result);
        const wb = XLSX.read(data, { type: 'array' });
        if (!wb.SheetNames.length) throw new Error('File Excel kosong.');

        let targetSheet = null;
        const sheetNamesUpper = wb.SheetNames.map(s => s.toUpperCase().trim());
        const priorityNames = ['STOCK', 'RINCIAN', 'DATA', 'UNIT', 'INVENTORY'];
        for (const name of priorityNames) {
          const found = sheetNamesUpper.find(s => s.includes(name));
          if (found) {
            targetSheet = wb.Sheets[wb.SheetNames[sheetNamesUpper.indexOf(found)]];
            break;
          }
        }
        if (!targetSheet) targetSheet = wb.Sheets[wb.SheetNames[0]];

        const rows = XLSX.utils.sheet_to_json(targetSheet, { header: 1, defval: '' });
        this.setProgressStep(2, 'Validasi Data');

        const { headerIdx, secondRowIdx } = this.findHeaderRows(rows);
        let headers = rows[headerIdx].map(h => String(h || '').toUpperCase().trim());
        if (secondRowIdx !== -1) {
          const sr = rows[secondRowIdx].map(h => String(h || '').toUpperCase().trim());
          headers = Array.from({length:Math.max(headers.length,sr.length)},(_,i)=>((headers[i]||'')+' '+(sr[i]||'')).trim());
        }

        const col = this.mapColumns(headers);
        if (col.model === -1) throw new Error('Kolom MODEL tidak ditemukan. Header: ' + headers.join(', '));
        if (col.nik === -1) throw new Error('Kolom NIK tidak ditemukan. Header: ' + headers.join(', '));

        if (col.noRangka===-1||col.noMesin===-1) throw new Error('Kolom nomor rangka dan mesin harus tersedia.');
        const startRow=(secondRowIdx===-1?headerIdx:secondRowIdx)+1;

        const newUnits = [];
        const seenRangka = new Set(), seenMesin = new Set();
        let errorCount = 0, duplikat = 0;
        const errorDetails = [];

        for (let i = startRow; i < rows.length; i++) {
          const row = rows[i];
          if (!row || row.every(c => !String(c || '').trim())) continue;   // ✅ perbaikan baris kosong
          if (String(row[0] || '').toUpperCase().includes('TOTAL')) continue;

          // A single date outside vehicle identity columns is sheet metadata,
          // not an invalid vehicle. All partially filled vehicle rows remain validated.
          const populated = row.map((value, index) => ({ value, index }))
            .filter(({value}) => value != null && String(value).trim() !== '');
          if (populated.length === 1 && populated[0].index > 0
              && ![col.model, col.type, col.nik, col.noRangka, col.noMesin].includes(populated[0].index)) {
            const v = populated[0].value;
            const isDate = v instanceof Date
              || (typeof v === 'number' && Number.isFinite(v) && v >= 30000 && v <= 80000)
              || (typeof v === 'string' && /^(?:\d{4}[-/]\d{1,2}[-/]\d{1,2}|\d{1,2}[-/]\d{1,2}[-/]\d{4})(?:$|[ T])/.test(v.trim()));
            if (isDate) continue;
          }

          const modelRaw = String(row[col.model] || '').trim();
          const typeHint = String(row[col.type] || '').trim(); // ✅ perbaikan
          const resolved = this.parseModelType(modelRaw, typeHint);
          if (!resolved) {
            errorCount++;
            errorDetails.push(`Baris ${i+1}: Model/Tipe tidak dikenal — Model: "${modelRaw}" | Type: "${typeHint}" | NIK: "${String(row[col.nik] || '').trim()}"`);
            continue;
          }

          const nikRaw = String(row[col.nik] || '').trim();
          let nikGroup = 'unknown';
          const nikMatch = nikRaw.match(/\b(20)?(\d{2})\b/);
          if (nikMatch) {
            const year = nikMatch[2];
            if (year === '25' || year === '26') nikGroup = year;
          }
          if (nikGroup === 'unknown') {
            const simpleMatch = nikRaw.match(/\b(25|26)\b/);
            if (simpleMatch) nikGroup = simpleMatch[1];
          }
          if (nikGroup === 'unknown') { errorCount++; errorDetails.push(`Baris ${i+1}: NIK tidak valid (${nikRaw})`); continue; }

          const noRangka = String(row[col.noRangka] || '').trim();
          if (!noRangka) { errorCount++; errorDetails.push(`Baris ${i+1}: No Rangka kosong`); continue; }

          const noMesin = String(row[col.noMesin] || '').trim();
          if (!noMesin) { errorCount++; errorDetails.push(`Baris ${i+1}: No Mesin kosong`); continue; }

          let warna = String(row[col.warna] || '').trim();
          if (!warna) warna = 'Tidak Diketahui';

          const rangkaKey=noRangka.toUpperCase(),mesinKey=noMesin.toUpperCase();
          if(seenRangka.has(rangkaKey)||seenMesin.has(mesinKey)){duplikat++;continue;}
          seenRangka.add(rangkaKey);seenMesin.add(mesinKey);

          const normalizedType = this.normalizeType(resolved.type);
          const searchKey = `${resolved.model} ${resolved.type} ${warna} ${noRangka} ${noMesin}`.toLowerCase();
          const stockState = this.classifyStock(row[col.customer],row[col.keterangan],col.customer>=0);
          newUnits.push({
            idx: newUnits.length,
            model: resolved.model,
            type: resolved.type,
            normalizedType,
            warna,
            nik: nikRaw,
            nikGroup,
            noRangka,
            noMesin,
            gd: String(row[col.gd] || '').trim(),
            stockState,
            displayLocation: stockState==='display' ? this.stockDisplayLocation(row[col.customer],row[col.keterangan]) : '',
            noDO: String(row[col.noDO] || '').trim(),
            tanggal: String(row[col.tanggal] || '').trim(),
            keterangan: String(row[col.keterangan] || '').trim(),
            searchKey
          });
        }

        this.setProgressStep(3, 'Import Database');
        this.state.stockUnits = newUnits;
        const liveKeys=new Set(newUnits.map(u=>this.stockKey(u)));
        this.state.favorites=this.state.favorites.filter(item=>liveKeys.has(item.key));
        this.state.recentViews=this.state.recentViews.filter(item=>liveKeys.has(item.key));
        this.buildStockIndex();
        const endTime = performance.now();
        this.state.importTime = ((endTime - startTime) / 1000).toFixed(2);
        this.state.stockDate = new Date().toLocaleDateString('id-ID');
        this.updateFooter();
        this.setProgressStep(4, 'Selesai');

        const status = $('upload-status');
        if (status) status.textContent = `✅ ${this.state.activeFileName} • ${newUnits.length} Unit`;
        this.toast(`${newUnits.length} unit berhasil dimuat.`);
        this.showImportSummary(newUnits.length, errorCount, duplikat, errorDetails);

        const summary = $('stock-summary');
        if (summary) {
          summary.classList.remove('hidden');
          summary.innerHTML = `<div class="stat-grid">
            <div class="stat-card"><div>📦</div><div class="stat-number">${newUnits.length}</div></div>
            <div class="stat-card"><div>🔵</div><div class="stat-number">${newUnits.filter(u=>u.nikGroup==='25').length}</div></div>
            <div class="stat-card"><div>🟣</div><div class="stat-number">${newUnits.filter(u=>u.nikGroup==='26').length}</div></div>
            <div class="stat-card"><div>⭐</div><div class="stat-number">${this.state.favorites.length}</div></div>
          </div>`;
        }
        this.populateFilters();
        this.resetFilters();
        $('stock-filters')?.classList.remove('hidden');
        $('stock-summary')?.scrollIntoView({ behavior: 'smooth' });
        this.saveState();
      } catch (err) {
        console.error(err);
        const status = $('upload-status');
        if (status) status.textContent = `Gagal memuat file: ${err.message}`;
        $('upload-progress-container')?.classList.add('hidden');
      }
    };
    reader.onerror = () => {
      if(job!==this.stockImportJob)return;
      const status = $('upload-status');
      if (status) status.textContent = 'Gagal membaca file.';
      $('upload-progress-container')?.classList.add('hidden');
    };
    reader.readAsArrayBuffer(file);
    input.value = '';
  },

  findHeaderRows(rows) {
    const normal=v=>String(v??'').toUpperCase().trim();
    const columns=['model','nik','noRangka','noMesin'];
    const subtokens=new Set(['DO','KEDATANGAN','STOCK','CUSTOMER','SALES','TERIMA UNIT','UNIT','RANGKA','MESIN','TAHUN','NIK','TIPE','TYPE']);
    const all=(c)=>columns.every(x=>c[x]>=0);
    for(let i=0;i<rows.length;i++) {
      const r=(rows[i]||[]).map(normal),next=(rows[i+1]||[]).map(normal),base=this.mapColumns(r);
      const subCount=next.filter(x=>subtokens.has(x)).length;
      const looksLikeData=base.noRangka>=0&&base.noMesin>=0&&!!next[base.noRangka]&&!!next[base.noMesin]
        &&!subtokens.has(next[base.noRangka])&&!subtokens.has(next[base.noMesin]);
      const combo=Array.from({length:Math.max(r.length,next.length)},(_,n)=>((r[n]||'')+' '+(next[n]||'')).trim());
      if(columns.filter(k=>base[k]>=0).length>=2&&subCount>=2&&!looksLikeData&&all(this.mapColumns(combo)))return {headerIdx:i,secondRowIdx:i+1};
      if(all(base))return {headerIdx:i,secondRowIdx:-1};
    }
    throw new Error('Header tidak ditemukan. Pastikan ada Model, NIK, Rangka, dan Mesin.');
  },

  mapColumns(headers) {
    const aliases = {
      model: ['MODEL', 'MODEL UNIT', 'NAMA MODEL', 'TYPE UNIT', 'VARIAN', 'UNIT', 'TIPE', 'TIPE UNIT', 'PRODUK', 'PRODUCT'],
      type: ['TYPE', 'TIPE', 'VARIAN', 'TYPE UNIT', 'TIPE UNIT', 'MODEL TYPE'], // ✅ tambahan
      gd: ['GD', 'GRADE', 'GUDANG', 'LOKASI', 'LOKASI UNIT', 'CABANG'],
      warna: ['WARNA', 'COLOR', 'COLOUR', 'BODY COLOR', 'WARNA UNIT', 'KODE WARNA', 'COLOR CODE'],
      noRangka: ['NO RANGKA', 'RANGKA', 'CHASSIS', 'FRAME', 'NOMOR RANGKA', 'NO CHASSIS', 'NOMOR CHASSIS', 'VIN', 'NO VIN'],
      noMesin: ['NO MESIN', 'MESIN', 'ENGINE', 'NOMOR MESIN', 'ENGINE NUMBER', 'NO ENGINE', 'NOMOR ENGINE'],
      nik: ['NIK', 'NO NIK', 'NIK UNIT', 'TAHUN', 'MY', 'MODEL YEAR', 'TAHUN PRODUKSI', 'YEAR'],
      noDO: ['NO DO', 'NOMOR DO', 'DO', 'DELIVERY ORDER', 'SURAT JALAN'],
      tanggal: ['TANGGAL DO', 'TANGGAL', 'TGL DO', 'TGL', 'DATE', 'TANGGAL MASUK'],
      customer: ['CUSTOMER', 'PEMBELI', 'NAMA CUSTOMER', 'NAMA PEMBELI', 'PELANGGAN', 'KONSUMEN', 'NAMA KONSUMEN', 'NAMA PELANGGAN', 'NAMA CUSTOMER UNIT', 'NAMA CUSTOMER PEMBELI'],
      sales: ['SALES', 'NAMA SALES', 'SALESMAN', 'MARKETING', 'SALES EXECUTIVE'],
      salesHead: ['SALES HEAD', 'SUPERVISOR', 'SPV', 'KEPALA SALES', 'MANAGER'],
      keterangan: ['KETERANGAN', 'KET', 'KONDISI', 'STATUS', 'NOTE', 'CATATAN', 'REMARKS']
    };
    const map = {};
    for (const k in aliases) map[k] = -1;
    headers.forEach((h, i) => {
      const hc = String(h || '').trim().toUpperCase().replace(/[_\-.\s]+/g, ' ');
      for (const [key, al] of Object.entries(aliases)) {
        if (map[key] !== -1) continue;
        if (key === 'customer' ? al.includes(hc) : al.some(a => hc.includes(a))) {
          map[key] = i;
          break;
        }
      }
    });
    return map;
  },

  showImportSummary(total, error, dup, details) {
    const c = $('import-summary-container'); if (!c) return;
    let h = `<div class="import-summary">
      <div class="row"><span>Total Unit Tersimpan</span><strong>${total}</strong></div>
      <div class="row"><span>Error Parsing</span><span style="color:#DC2626;">${error}</span></div>
      <div class="row"><span>Duplikat (No Rangka/Mesin)</span><span style="color:#D97706;">${dup}</span></div>
      <div class="row"><span>Waktu Import</span><span>${this.state.importTime}s</span></div>`;
    if (details.length) h += `<div style="margin-top:0.5rem; color:#DC2626;"><strong>Detail Error:</strong><br>${details.slice(0, 5).map(e => '• ' + this.escapeStockText(e)).join('<br>')}</div>`;
    c.innerHTML = h + '</div>';
  },

  buildStockIndex() {
    const idx = {};
    this.state.stockUnits.forEach(u => {
      if (!idx[u.model]) idx[u.model] = {};
      if (!idx[u.model][u.normalizedType]) idx[u.model][u.normalizedType] = {};
      if (!idx[u.model][u.normalizedType][u.nikGroup]) idx[u.model][u.normalizedType][u.nikGroup] = [];
      idx[u.model][u.normalizedType][u.nikGroup].push(u);
    });
    this.state.stockIndex = idx;
  },

  setProgressStep(step, label) {
    const steps = $('progress-steps')?.children;
    if (steps) for (let i = 0; i < steps.length; i++) {
      steps[i].classList.remove('active', 'done');
      if (i < step) steps[i].classList.add('done');
      else if (i === step) steps[i].classList.add('active');
    }
    const fill = $('progress-fill'); if (fill) fill.style.width = (step / 4 * 100) + '%';
    const lbl = $('progress-label'); if (lbl) lbl.textContent = label;
  },

  populateFilters() {
    const models = [...new Set(this.state.stockUnits.map(u => u.model))].filter(Boolean).sort();
    this.fillSelect('stock-model', models);
    const sm = $('stock-model')?.value;
    if (sm) {
      const types = [...new Set(this.state.stockUnits.filter(u => u.model === sm).map(u => u.type))].filter(Boolean).sort();
      this.fillSelect('stock-type', types);
    } else {
      const t = $('stock-type'); if (t) t.innerHTML = '<option value="">Semua</option>';
    }
    const colors = [...new Set(this.state.stockUnits.map(u => this.getColorName(u.warna)).filter(Boolean))].sort();
    this.fillSelect('stock-color', colors);
  },

  fillSelect(id, opts) {
    const sel = $(id); if (!sel) return;
    sel.innerHTML = '<option value="">Semua</option>';
    opts.forEach(o=>{const x=document.createElement('option');x.value=String(o);x.textContent=String(o);sel.appendChild(x);});
  },

  onStockModelChange() {
    const sm = $('stock-model')?.value;
    const types = sm ? [...new Set(this.state.stockUnits.filter(u => u.model === sm).map(u => u.type))].filter(Boolean).sort() : [];
    this.fillSelect('stock-type', types);
    requestAnimationFrame(() => this.applyFilters());
  },

  resetFilters() {
    const m = $('stock-model'); if (m) m.value = '';
    const t = $('stock-type'); if (t) t.innerHTML = '<option value="">Semua</option>';
    const n = $('stock-nik'); if (n) n.value = '';
    const c = $('stock-color'); if (c) c.value = '';
    const s = $('stock-search'); if (s) s.value = '';
    Object.assign(this.state.last, { filterModel: '', filterType: '', filterNik: '', filterColor: '', search: '' });
    this.populateFilters(); this.applyFilters(); this.saveState();
  },

  applyFilters() {
    clearTimeout(this._filterTimeout);
    this._filterTimeout = setTimeout(() => this._doFilter(), 200);
  },

  _doFilter() {
    const all = this.state.stockUnits;
    const fModel = $('stock-model')?.value || '', fType = $('stock-type')?.value || '', fNik = $('stock-nik')?.value || '', fColor = $('stock-color')?.value || '';
    const search = ($('stock-search')?.value || '').toLowerCase();
    let filtered = all;
    if (fModel && this.state.stockIndex) {
      const mi = this.state.stockIndex[fModel];
      if (!mi) filtered = [];
      else {
        const tk = fType ? this.normalizeType(fType) : null;
        const units = [];
        if (tk) { if (mi[tk]) for (const n in mi[tk]) if (!fNik || n === fNik) units.push(...mi[tk][n]); }
        else for (const t in mi) for (const n in mi[t]) if (!fNik || n === fNik) units.push(...mi[t][n]);
        filtered = units;
      }
    }
    if(fNik)filtered=filtered.filter(u=>u.nikGroup===fNik);
    if(fType)filtered=filtered.filter(u=>u.normalizedType===this.normalizeType(fType));
    if (fColor) filtered = filtered.filter(u => this.getColorName(u.warna) === fColor);
    if (search) filtered = filtered.filter(u => u.searchKey && u.searchKey.includes(search));
    const count = $('filter-count');
    if (count) {
      let ready = 0;
      const displays = new Map();
      for (const unit of filtered) {
        const status = this.stockAvailability(unit);
        if (status.ready) ready++;
        if (status.key === 'display') displays.set(status.label, (displays.get(status.label) || 0) + 1);
      }
      const labels = [...displays].sort(([a],[b]) => a.localeCompare(b, 'id')).map(([label,n]) => `${n} ${label}`);
      count.textContent = [`${filtered.length} unit ditemukan`, `${ready} Ready`, ...labels].join(' · ');
    }
    const list = $('stock-list'); if (!list) return;
    list.classList.remove('hidden');
    if (!filtered.length) { list.innerHTML = '<div class="card">Tidak ada unit.</div>'; return; }
    list.innerHTML = filtered.map(u => {
      const fav = this.isFavorite(u.idx),status=this.stockAvailability(u),esc=x=>this.escapeStockText(x);
      return `<button class="card stock-list-button" type="button" onclick="APP.showStockDetail(${u.idx})">
        <div style="display:flex;align-items:flex-start;gap:0.5rem;">
          <span style="font-size:1.4rem;">🚗</span>
          <div style="flex:1;"><strong>${esc(u.model)}</strong><div style="font-size:0.8rem;color:#334155;">${esc(u.type)}</div>
          <div style="font-size:0.7rem;color:#64748B;"><span class="color-dot ${this.getColorClass(u.warna)}"></span> ${esc(this.getColorName(u.warna)||u.warna)} ${u.nikGroup!=='unknown'?`<span class="badge badge-nik${u.nikGroup}">NIK ${u.nikGroup}</span>`:''}</div>
          <div style="font-size:0.68rem;color:#475569;">${u.gd ? `Gudang ${esc(u.gd)}` : ''}</div></div>
          <span class="badge ${status.className}">${esc(status.label)}</span>${fav?' <span class="fav-star">⭐</span>':''}
        </div></button>`;
    }).join('');
    this.saveState();
  },

  showStockDetail(idx) {
    const u=this.state.stockUnits[idx];if(!u)return;
    this.addRecentView(u);
    const esc=x=>this.escapeStockText(x||'—'),name=this.getColorName(u.warna)||u.warna;
    const status=this.stockAvailability(u);
    const row=(label,value)=>'<p><strong>'+label+':</strong> '+esc(value)+'</p>';
    const copy=(label,value,field)=>'<p><strong>'+label+':</strong> '+esc(value)+' <button type="button" class="btn-sm" onclick="APP.copyStockField('+idx+',\''+field+'\')">Salin</button></p>';
    let h='<h3 id="stock-modal-title">'+esc(u.model)+'</h3><p><span class="badge '+status.className+'">'+esc(status.label)+'</span></p>'
      +row('Tipe',u.type)+row('Warna',name)+row('NIK',u.nik)
      +'<button type="button" class="btn-sm" onclick="APP.toggleFavoriteFromModal('+idx+')">'+(this.isFavorite(idx)?'★ Hapus Favorit':'☆ Favorit')+'</button>'
      +'<div class="divider"></div>'+row('Gudang',u.gd)+copy('No Rangka',u.noRangka,'noRangka')+copy('No Mesin',u.noMesin,'noMesin')
      +row('No DO',u.noDO)+row('Tanggal DO',u.tanggal)+row('Keterangan',u.keterangan)
      +'<p class="data-note">Status dan lokasi mengikuti file yang dimuat, bukan nomor DO. Konfirmasi stok terbaru sebelum menjanjikan unit.</p>'
      +'<div class="flex-row">'+(idx>0?'<button type="button" class="btn-outline btn-sm" onclick="APP.showStockDetail('+(idx-1)+')">← Sebelumnya</button>':'')
      +(idx<this.state.stockUnits.length-1?'<button type="button" class="btn-outline btn-sm" onclick="APP.showStockDetail('+(idx+1)+')">Berikutnya →</button>':'')+'</div>';
    this.showModal(h);
  },
  copyStockField(idx, field) {
    if(!['noRangka','noMesin'].includes(field))return;
    const value=this.state.stockUnits[idx]?.[field];
    if(value)this.copyText(value);
  },

  toggleFavoriteFromModal(idx) {
    const u = this.state.stockUnits[idx];
    if (!u) return;
    this.toggleFavorite(u);
    this.showStockDetail(idx);
  },

  async downloadTemplate() {
    try{await this.loadStockReader();}catch(error){this.toast(error.message,true);return;}
    const headers = ['Model', 'Type', 'NIK', 'Warna', 'No Rangka', 'No Mesin', 'GD', 'No DO', 'Tanggal', 'Customer', 'Sales', 'Sales Head', 'Keterangan'];
    const ws = XLSX.utils.aoa_to_sheet([headers]);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Stock");
    XLSX.writeFile(wb, "template_stock_suzuki.xlsx");
  },

  setupDragDrop() {
    const zone = document.querySelector('#upload-zone');
    if (!zone) return;
    zone.addEventListener('dragover', e => { e.preventDefault(); zone.style.borderColor = '#005BAC'; });
    zone.addEventListener('dragleave', () => zone.style.borderColor = '#CBD5E1');
    zone.addEventListener('drop', e => {
      e.preventDefault(); zone.style.borderColor = '#CBD5E1';
      const file = e.dataTransfer.files[0];
      if (file) {
        const input = $('stock-file');
        if (input) { input.files = e.dataTransfer.files; APP.handleStockUpload(input); }
      }
    });
  },

  // ---------- SETTING ----------
  initSetting() {
    const stockInfo = this.state.stockUnits.length ? `${this.state.stockUnits.length} unit (${this.state.stockDate})` : 'Kosong';
    const info = $('setting-info');
    if (info) info.innerHTML = `<div class="sales-page-intro"><span class="quote-kicker">PENGATURAN</span><h2>Informasi aplikasi</h2></div>
      <dl class="settings-facts">
        <div><dt>Versi data</dt><dd>Desember 2026</dd></div>
        <div><dt>Periode OTR</dt><dd>${PERIOD}</dd></div>
        <div><dt>Stok di sesi ini</dt><dd>${stockInfo}</dd></div>
        <div><dt>Favorit di sesi ini</dt><dd>${this.state.favorites.length}</dd></div>
        <div><dt>Simulasi disalin</dt><dd>${this.state.kreditHistory.length}</dd></div>
        <div><dt>Pengembang</dt><dd>Heru Prasetyo</dd></div>
      </dl>
      <p class="sales-company"><strong>Perusahaan</strong><br>PT Sunmotor Indosentra Trada Semarang</p>
      <div class="settings-reset"><div><strong>Reset aplikasi</strong><p class="data-note">Hapus preferensi, stok sementara, dan riwayat sesi di perangkat ini.</p></div>
      <button type="button" class="btn-outline btn-sm" onclick="APP.clearCache()">Reset aplikasi</button></div>`;
  },

  clearCache() {
    if(!window.confirm('Hapus preferensi, stok sementara, dan riwayat sesi di perangkat ini?'))return;
    localStorage.removeItem("suzuki_hub_state_dec2026");
    this.state.stockUnits = []; this.state.favorites = []; this.state.recentViews = []; this.state.kreditHistory = [];
    this.state.stockDate = null; this.state.stockIndex = null; this.state.importTime = 0;
    window.location.reload();
  }
};

// ========== START ==========
window.addEventListener('load', () => APP.init());
