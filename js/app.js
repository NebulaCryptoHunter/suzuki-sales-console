/* ============================================================
   Suzuki Sales Console v2.5 — Internal Dealer Application
   Engineered by Heru Prasetyo, SIT Semarang
   (Final: all fixes, BRI integrated, stock matching, tenor handling)
   ============================================================ */

// ========== CONFIG ==========
const DATA_BASE = 'data/';
const VERSION = '20261207-manual4';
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
function manualCreditPlan(cards, dp, monthly, otr) {
  const usable=cards.filter(x=>x.c && Number.isSafeInteger(x.c.dp) && x.c.dp>=0 && x.c.dp<otr)
    .sort((a,b)=>a.c.dp-b.c.dp || a.p.angsuran-b.p.angsuran);
  if(!usable.length) return {state:'no-data',min:null};
  const min=usable[0].c.dp;
  if(dp==null) return {state:'empty',min};
  if(!Number.isSafeInteger(dp)||dp<0||dp>=otr) return {state:'invalid',min};
  if(dp<min) return {state:'low',min};
  const same=usable.filter(x=>x.c.dp===dp);
  if(same.length) return {state:'exact',min,cards:same};
  const ref=usable.filter(x=>x.c.dp<dp).reduce((best,x)=>!best||x.c.dp>best.c.dp?x:best,null);
  const p=ref.p;
  const schedule=creditPaymentSchedule(p);
  const canUseMonthly=!!schedule&&!schedule.final;
  const method=MANUAL_ESTIMATORS[p.leasing+'|'+p.program];
  const confirmed=canUseMonthly&&Number.isSafeInteger(monthly)&&monthly>0 ? monthly : null;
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
  const used=confirmed??(Number.isSafeInteger(estimate)&&estimate>0?estimate:null);
  const amount=used!=null&&canUseMonthly ? dp+used*schedule.regular : null;
  return {state:'custom',min,ref,canUseMonthly,confirmed,method:method?.name,printedCount,monthly:used,total:Number.isSafeInteger(amount)?amount:null};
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
  pricelist: { icon:'📋', title:'Pricelist', subtitle:'OTR dan promo 5–31 Desember 2026' },
  kredit:   { icon:'💳', title:'Simulasi Kredit', subtitle:'Perbandingan & Kalkulator' },
  stock:    { icon:'📦', title:'Stock Unit', subtitle:'Cek Ketersediaan Unit' },
  setting:  { icon:'⚙️', title:'Setting', subtitle:'Versi Desember 2026' }
};

// ========== UTILITY ==========
const $ = id => document.getElementById(id);

async function loadJSON(filename) {
  const res = await fetch(`${DATA_BASE}${filename}?v=${VERSION}`);
  if (!res.ok) throw new Error(`Gagal memuat ${filename}`);
  return res.json();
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
      document.body.innerHTML = `<div style="padding:2rem;text-align:center;color:#DC2626;">
        <h2>❌ Gagal Memuat Data</h2>
        <p>${err.message}</p>
        <p>Pastikan file JSON tersedia di folder /data/</p>
      </div>`;
    }
  },

  async loadAllData() {
    const [pricelist, packages, sufiSubsidi] = await Promise.all([
      loadJSON('pricelist.json'), loadJSON('leasing-desember-2026.json'), loadJSON('sufi-potongan-dp.json')
    ]);
    if (pricelist.period !== PERIOD || !Array.isArray(packages)) throw new Error('Versi data tidak cocok. Muat ulang halaman.');
    this.data = { pricelist, packages, sufiSubsidi };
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
    for (const p of this.data.packages) {
      const unit = this.db.priceIndex[p.model + '|' + p.type];
      if (!unit || unit.otr !== p.otr || !ALL_LEASINGS.includes(p.leasing)) continue;
      const key = [p.leasing, p.model, p.type, p.tenor].join('|');
      (this.db.leasingIndex[key] ??= []).push(p);
    }
  },

  loadState() {
    try {
      const saved = JSON.parse(localStorage.getItem('suzuki_hub_state_dec2026'));
      if (saved) {
        const { stockUnits, stockDate, stockIndex, importTime, ...rest } = saved;
        // Gabungkan dengan default agar properti baru tidak undefined
        this.state = {
          ...this.state,
          ...rest,
          last: {
            ...this.state.last,
            ...(rest.last || {})
          },
          stockUnits: [],
          stockDate: null,
          stockIndex: null,
          importTime: 0
        };
      }
    } catch (e) {}
  },

  saveState() {
    const toSave = { ...this.state };
    delete toSave.stockUnits; delete toSave.stockIndex; delete toSave.history;
    try { localStorage.setItem('suzuki_hub_state_dec2026', JSON.stringify(toSave)); } catch (e) {}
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
  copyText(t) { navigator.clipboard?.writeText(t).then(() => this.toast('Disalin!')) ?? this.toast('Gagal', true); },
  showModal(h) { this.dom.modalBody.innerHTML = h; this.dom.modalBackdrop.classList.add('active'); },
  closeModal() { this.dom.modalBackdrop.classList.remove('active'); },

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
  parseModelType(raw, typeHint = '') {
    let s = (raw + ' ' + typeHint).toUpperCase().replace(/[.,\/\\_\-()\[\]{}]/g,' ').replace(/\s+/g,' ').trim();
    s = s.replace(/\b20(2[3-9]|3[0-9])\b/g,'').replace(/\bNIK\s*2[56]\b/gi,'').replace(/\bMY\s*2[56]\b/gi,'');
    s = s.replace(/\s+/g,' ').replace(/\b2TONE\b/g,'TWO TONE').replace(/\b2 TONE\b/g,'TWO TONE').replace(/\b5 DOORS\b/g,'5 DOOR').replace(/\b3 DOORS\b/g,'3 DOOR');
    for (const p of this.db.modelPatterns) {
      if (p.regex.test(s)) {
        let type = p.extract(s).replace(/\s+/g,' ').trim();
        const tu = type.toUpperCase();
        if (tu === 'GA MT' && p.model === 'All New Ertiga') type = 'GA PW';
        else if (tu.includes('GLX AT TWO TONE WHITE')) type = 'GLX AT (Two Tone White & Black)';
        else if (tu.includes('GLX AT TWO TONE')) type = 'GLX AT (Two Tone)';
        else if (tu.includes('GLX AT')) type = 'GLX AT';
        return { model: p.model, type: type || '' };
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
    this.dom.footerStock.textContent = `Stock: ${this.state.stockDate||'belum diunggah'} | ${this.state.stockUnits.length||0} unit`;
  },
  addRecentView(u) { this.state.recentViews = this.state.recentViews.filter(x=>x.idx!==u.idx); this.state.recentViews.unshift(u); if(this.state.recentViews.length>10) this.state.recentViews.pop(); this.saveState(); },
  toggleFavorite(u) { const i=this.state.favorites.findIndex(x=>x.idx===u.idx); i>=0 ? this.state.favorites.splice(i,1) : this.state.favorites.push(u); this.saveState(); },
  isFavorite(idx) { return this.state.favorites.some(x=>x.idx===idx); },
  addKreditHistory(s) { this.state.kreditHistory.unshift(s); if(this.state.kreditHistory.length>20) this.state.kreditHistory.pop(); this.saveState(); },
  // ---------- DASHBOARD ----------
  initDashboard() {
    const all = this.state.stockUnits;
    const el = $('dashboard-stock-sub'); if (el) el.textContent = all.length ? `${all.length} Unit Ready` : 'Upload Excel • Cek Unit';
    const stats = $('dashboard-stats');
    if (stats) {
      stats.hidden = !all.length;
      if (all.length) {
        const n25 = all.filter(u => u.nikGroup === '25').length;
        const n26 = all.filter(u => u.nikGroup === '26').length;
        stats.innerHTML = `<div class="dashboard-stock-numbers">
          <div><strong>${all.length}</strong><span>Total stok</span></div>
          <div><strong>${n25}</strong><span>NIK 25</span></div>
          <div><strong>${n26}</strong><span>NIK 26</span></div>
        </div>`;
      }
    }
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

  // ---------- PRICELIST ----------
  openModelPrice(model) {
    const cat = Object.keys(CATEGORIES_MAP).find(key => CATEGORIES_MAP[key].includes(model));
    if (!cat) return;
    this.state.last = { ...this.state.last, category: cat, model, type: '' };
    this.navigateTo('pricelist');
  },

  updateNIKDropdown(cid, model, type) {
    const dd = document.getElementById(cid);
    if (!dd) return;
    dd.innerHTML = '<option value="">-- Pilih NIK --</option>';
    dd.disabled = true;
    if (!model || !type) return;
    const pd = this.db.priceIndex[model + '|' + type];
    if (!pd) return;
    dd.innerHTML = '<option value="nik26">NIK 26</option><option value="nik25">NIK 25</option>';
    dd.disabled = false;
    dd.value = pd.nik25 && !pd.nik26 ? 'nik25' : 'nik26';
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
      this.showPriceAndStock();
    }
    this.saveState();
  },
  showPriceAndStock() {
    const model = $('model-select')?.value, type = $('type-select')?.value;
    if (!model || !type) { $('price-display')?.classList.add('hidden'); this.state.selectedPrice=null; return; }
    this.state.last.type = type;
    this.updateNIKDropdown('nik-dropdown', model, type);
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
    const d = pd[this.state.selectedNIK];
    const disp = $('price-display'); if (disp) disp.classList.remove('hidden');
    this.state.selectedPrice = { model, type, otr: pd.otr, nett: d?.nett ?? null };
    const c = $('price-content');
    if (!c) return;
    const promo = d ? this.fRupiah(d.total_discount) : 'Belum tersedia';
    const nik = this.state.selectedNIK === 'nik25' ? 'NIK 25' : 'NIK 26';
    c.innerHTML = `<div class="quote-intro"><span class="quote-kicker">PLAT H &amp; K</span><span class="quote-chip">${nik}</span></div>
      <h2 class="quote-title">${model} ${type}</h2>
      <div class="nett-hero"><span>Harga Nett</span><strong>${this.fRupiah(d?.nett)}</strong></div>
      <div class="price-breakdown">`
      + this.creditLine('Harga OTR', this.fRupiah(pd.otr))
      + this.creditLine('Diskon', this.fRupiah(d?.discount))
      + this.creditLine('Cashback wilayah', this.fRupiah(d?.cashback))
      + `<div class="price-breakdown-total">${this.creditLine('Total diskon', promo)}</div></div>`;
  },
  findStockUnits(model, type) {
    if (!model || !type) return [];
    const normalizedModel = this.normalizeModel(model);
    const normalizedType = this.normalizeType(type);
    const aggressiveType = this.normalizeTypeAggressive(type);
    let units = [];
    units = this.state.stockUnits.filter(u => this.normalizeModel(u.model) === normalizedModel && u.normalizedType === normalizedType);
    if (units.length) return units;
    units = this.state.stockUnits.filter(u => this.normalizeModel(u.model) === normalizedModel && this.normalizeTypeAggressive(u.type) === aggressiveType);
    if (units.length) return units;
    units = this.state.stockUnits.filter(u => {
      const um = this.normalizeModel(u.model);
      const ut = this.normalizeTypeAggressive(u.type);
      const modelMatch = um.includes(normalizedModel) || normalizedModel.includes(um);
      const typeMatch = ut.includes(aggressiveType) || aggressiveType.includes(ut);
      return modelMatch && typeMatch;
    });
    if (units.length) return units;
    const typeKeywords = aggressiveType.match(/[A-Z0-9]+/g) || [aggressiveType];
    units = this.state.stockUnits.filter(u => {
      const um = this.normalizeModel(u.model);
      const modelMatch = um.includes(normalizedModel) || normalizedModel.includes(um) || um === normalizedModel;
      if (!modelMatch) return false;
      const ut = this.normalizeTypeAggressive(u.type);
      return typeKeywords.every(kw => ut.includes(kw));
    });
    // Tahap 5: pencarian liar di searchKey
    const modelKeywords = model.toUpperCase().split(/\s+/).filter(k => k.length > 1);
    const typeKeywordsFull = type.toUpperCase().split(/\s+/).filter(k => k.length > 1);
    if (modelKeywords.length && typeKeywordsFull.length) {
      units = this.state.stockUnits.filter(u => {
        const haystack = (u.searchKey || '').toUpperCase();
        const modelOk = modelKeywords.every(kw => haystack.includes(kw));
        const typeOk = typeKeywordsFull.every(kw => haystack.includes(kw));
        return modelOk && typeOk;
      });
    }
    return units;
  },
  showStockSummary() {
    const model = $('model-select')?.value, type = $('type-select')?.value;
    if (!model || !type) return;
    const units = this.findStockUnits(model, type);
    const c = $('stock-summary-pricelist'); if (!c) return;
    if (!this.state.stockDate) { c.innerHTML = '<p class="data-note">Stok belum tersedia. Unggah daftar stok untuk mengecek.</p>'; return; }
    if (!units.length) {
      c.innerHTML = '<div style="margin-top:0.5rem;padding:0.7rem;background:#F1F5F9;border-radius:10px;text-align:center;color:#64748B;">Tidak ditemukan dalam file stok</div>';
      return;
    }
    const wm = {};
    units.forEach(u => {
      const w = this.getColorName(u.warna) || u.warna || 'Lainnya';
      if (!wm[w]) wm[w] = { nik25: 0, nik26: 0, total: 0 };
      if (u.nikGroup === '25') wm[w].nik25++; else if (u.nikGroup === '26') wm[w].nik26++;
      wm[w].total++;
    });
    let h = `<div style="margin-top:0.5rem;padding:0.7rem;background:#F8FAFC;border-radius:10px;"><div style="display:flex;align-items:center;gap:0.5rem;margin-bottom:0.5rem;"><span class="badge badge-ready">🟢 ${units.length} Unit Ready</span></div>`;
    for (const [w, d] of Object.entries(wm)) {
      const cls = this.getColorClass(w);
      h += `<div style="display:flex;align-items:center;gap:0.4rem;padding:0.3rem 0;font-size:0.8rem;border-bottom:1px solid #F1F5F9;"><span class="color-dot ${cls}"></span> <strong>${w}</strong> (${d.total}) ${d.nik25?`<span class="badge badge-nik25">NIK 25 · ${d.nik25}</span>`:''} ${d.nik26?`<span class="badge badge-nik26">NIK 26 · ${d.nik26}</span>`:''}</div>`;
    }
    c.innerHTML = h + '</div>';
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
    $('kredit-result')?.classList.add('hidden'); this.refreshSufiControl('paket',[]); $('kredit-tenor-paket').disabled=true; $('kredit-nik-selector-paket')?.classList.add('hidden'); $('kredit-sort-options')?.classList.add('hidden');
    const cat = $('kredit-cat-paket')?.value;
    const s = $('kredit-model-paket'); if (!s) return;
    s.innerHTML = '<option value="">-- Pilih Model --</option>';
    if (!cat) { s.disabled = true; return; }
    s.disabled = false;
    (CATEGORIES_MAP[cat] || []).forEach(m => s.innerHTML += `<option value="${m}">${m}</option>`);
    const t = $('kredit-type-paket'); if (t) { t.disabled = true; t.innerHTML = '<option value="">-- Pilih Type --</option>'; }
  },
  loadKreditTypesPaket() {
    $('kredit-result')?.classList.add('hidden'); this.refreshSufiControl('paket',[]); $('kredit-tenor-paket').disabled=true; $('kredit-nik-selector-paket')?.classList.add('hidden'); $('kredit-sort-options')?.classList.add('hidden');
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
    this.refreshSufiControl('paket',[]);
    this.updateNIKDropdown('kredit-nik-dropdown-paket', model, type);
    const ns = $('kredit-nik-selector-paket'), nd = $('kredit-nik-dropdown-paket');
    if (ns && nd) ns.classList.toggle('hidden', nd.disabled);
    const tn = $('kredit-tenor-paket'); if (tn) { tn.disabled = false; tn.value = '60'; }
    const r = $('kredit-result'); if (r) { r.classList.add('hidden'); }
    const s = $('kredit-sort-options'); if (s) s.classList.add('hidden');
    this.showAllLeasingResult(); // ✅ perbaikan poin 1
  },
  setSortMode(mode) { this.state.kreditSortMode = mode; this.showAllLeasingResult(); },
  creditLine(label, val) {
    return `<div class="detail-row"><span>${label}</span><strong>${val}</strong></div>`;
  },
  promoActive() {
    const date = new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Jakarta',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
    return date >= '2026-12-05' && date <= '2026-12-31';
  },
  sufiAmount(p) {
    return p?.leasing === 'SUFI' && this.promoActive()
      ? this.data.sufiSubsidi[p.model + '|' + p.type] || 0 : 0;
  },
  refreshSufiControl(prefix, pk) {
    const wrap = $(prefix + '-subsidy-wrap'), box = $(prefix + '-subsidy');
    if (!wrap || !box) return false;
    const amount = pk.map(p=>this.sufiAmount(p)).find(v=>v > 0);
    wrap.classList.toggle('hidden',!amount);
    box.disabled = !amount;
    if (!amount) box.checked=false;
    else $(prefix + '-subsidy-label').textContent = 'Potongan DP SUFI ' + this.fRupiah(amount);
    return box.checked && !box.disabled;
  },
  creditCard(p, pd, nik, opt = {}) {
    const conditions = this.promoActive();
    const source = p.periode === 'Brosur tanpa tanggal' ? 'Referensi brosur SUFI' : 'Referensi ' + p.periode;
    const d = conditions && opt.discount ? pd[nik]?.total_discount : 0;
    const eligible = this.sufiAmount(p);
    const sub = opt.subsidy ? eligible : 0;
    const c = calcCredit(p,d || 0,sub);
    const scheme = p.skema === 'FIFTY' ? 'ADDB' : p.skema === 'BELUM DIKONFIRMASI' ? 'Skema belum dikonfirmasi' : p.skema;
    const first = p.skema === 'ADDM' ? 'Angsuran pertama sudah termasuk dalam TDP.'
      : (p.skema === 'ADDB' || p.skema === 'FIFTY') ? 'Angsuran pertama dibayar terpisah dari TDP.'
      : 'Tabel tidak menjelaskan apakah angsuran pertama termasuk TDP.';

    return {
      c, deductions:{dealer:d||0,sufi:sub}, html: `<section class="leasing-card quote-card">
      <div class="quote-intro"><span class="quote-kicker">${p.leasing}</span><span class="quote-chip">${p.tenor} bulan</span></div>
      <h3 class="quote-title">${p.program}</h3>
      <p class="quote-source">${source} <span aria-hidden="true">·</span> ${scheme}</p>
      <div class="credit-metrics">
        <div class="credit-metric"><span>DP Bayar${d || sub ? ' (estimasi)' : ''}</span><strong>${this.fRupiah(c?.dp)}</strong></div>
        <div class="credit-metric"><span>${p.angsuranAkhir ? 'Angsuran 1–11' : 'Cicilan / bulan'}</span><strong>${this.fRupiah(p.angsuran)}</strong></div>
      </div>`
      + (eligible ? `<p class="sufi-note">${sub ? 'Potongan DP diterapkan: −' : 'Potongan DP SUFI: '}${this.fRupiah(eligible)} <span>• SKPK dan faktur Desember 2026</span></p>` : '')
      + `<div class="payment-total">${this.creditLine('Total pembayaran',this.fRupiah(c?.total))}</div>
      <details class="payment-details"><summary>Rincian perhitungan</summary>`
      + this.creditLine('OTR Desember',this.fRupiah(pd.otr))
      + this.creditLine('TDP acuan (tabel leasing)',this.fRupiah(p.tdp))
      + '<p class="data-note">' + first + '</p>'
      + (d ? this.creditLine('Potongan dealer','−' + this.fRupiah(d)) : '')
      + (sub ? this.creditLine('Potongan DP SUFI','−' + this.fRupiah(sub)) : '')
      + (opt.discount && conditions && d == null ? '<p class="data-note">Diskon untuk NIK ini belum tersedia.</p>' : '')
      + (p.angsuranAkhir ? this.creditLine('Angsuran terakhir (ke-12)',this.fRupiah(p.angsuranAkhir)) : '')
      + (p.skema==='FIFTY' ? this.creditLine('Jadwal di luar TDP','11 cicilan reguler + 1 cicilan terakhir')
        : creditPaymentSchedule(p) ? this.creditLine('Jumlah angsuran di luar TDP',String(p.jumlahAngsuran))
        : this.creditLine('Jumlah tercantum di tabel',`× ${p.jumlahAngsuran} (belum dikonfirmasi)`))
      + '</details>'
      + (!c ? '<p class="data-note">Potongan melebihi bayar pertama. Minta hitungan baru dari leasing.</p>' : '')
      + '</section>'
    };
  },
  showAllLeasingResult() {
    const c = $('kredit-result'); if (!c) return;
    const model = $('kredit-model-paket')?.value, type = $('kredit-type-paket')?.value;
    const tenor = Number($('kredit-tenor-paket')?.value), nik = $('kredit-nik-dropdown-paket')?.value;
    const pd = this.db.priceIndex[model + '|' + type];
    c.classList.toggle('hidden',!pd || !tenor);if (!pd || !tenor) { c.innerHTML=''; this.refreshSufiControl('paket',[]); return; }
    const subsidy = this.refreshSufiControl('paket',this.db.leasingIndex[['SUFI',model,type,tenor].join('|')]||[]);
    const cards=[], empty=[];
    for (const l of ALL_LEASINGS) {
      const pk = this.db.leasingIndex[[l,model,type,tenor].join('|')] || [];
      if (!pk.length) empty.push(`<div class="availability"><strong>${l}</strong><span>Belum tersedia</span></div>`);
      for (const p of pk) cards.push(this.creditCard(p,pd,nik,{discount:$('paket-discount')?.checked,subsidy}));
    }
    const metric=this.state.kreditSortMode==='dp' ? 'dp' : 'total';
    cards.sort((a,b)=>(a.c?.[metric] ?? Infinity) - (b.c?.[metric] ?? Infinity));
    $('kredit-sort-options')?.classList.toggle('hidden',cards.length < 2);
    c.innerHTML = `<div class="comparison-heading"><div><span class="quote-kicker">HASIL PERBANDINGAN</span><h2>${model} ${type}</h2></div><span class="quote-chip">${nik==='nik25'?'NIK 25':'NIK 26'}</span></div>`
      + `<div class="quote-grid">${cards.map(x=>x.html).join('')}</div>`
      + (empty.length ? `<section class="card availability-panel"><h3>Paket belum tersedia</h3>${empty.join('')}</section>` : '');
  },
  initManualTab() {
    const sel = $('manual-leasing-select'); if (sel) { sel.innerHTML = '<option value="">-- Pilih Leasing --</option>'; ALL_LEASINGS.forEach(l => sel.innerHTML += `<option value="${l}">${l}</option>`); }
    const cat = $('manual-cat'); if (cat) { cat.innerHTML = '<option value="">-- Pilih Kategori --</option>'; for (const k in CATEGORIES_MAP) cat.innerHTML += `<option value="${k}">${k}</option>`; }
    const m = $('manual-model'); if (m) { m.innerHTML = '<option value="">-- Pilih Model --</option>'; m.disabled = true; }
    const t = $('manual-type'); if (t) { t.innerHTML = '<option value="">-- Pilih Type --</option>'; t.disabled = true; }
    const ns = $('manual-nik-selector'); if (ns) ns.classList.add('hidden');
    const tn = $('manual-tenor'); if (tn) tn.value = '60';
    const r = $('manual-result'); if (r) r.innerHTML = '';
    const us = $('manual-unit-section'); if (us) us.classList.add('hidden');
  },
  onManualLeasingChange() {
    this.resetManualQuote();
    const l = $('manual-leasing-select')?.value;
    const available = this.data.packages.some(p=>p.leasing===l);
    $('manual-unit-section')?.classList.toggle('hidden',!available);
    $('manual-no-data').textContent = l && !available ? l+' · Belum tersedia' : '';
    this.refreshSufiControl('manual',[]);
    if ($('manual-subsidy')) $('manual-subsidy').checked=false;
    this.hitungManualPerLeasing();
  },
  loadManualModels() {
    this.resetManualQuote();
    $('manual-result').innerHTML=''; this.refreshSufiControl('manual',[]); $('manual-nik-selector')?.classList.add('hidden');
    const cat = $('manual-cat')?.value;
    const s = $('manual-model'); if (!s) return;
    s.innerHTML = '<option value="">-- Pilih Model --</option>';
    if (!cat) { s.disabled = true; return; }
    s.disabled = false;
    (CATEGORIES_MAP[cat] || []).forEach(m => s.innerHTML += `<option value="${m}">${m}</option>`);
    const t = $('manual-type'); if (t) t.disabled = true;
  },
  loadManualTypes() {
    this.resetManualQuote();
    $('manual-result').innerHTML=''; this.refreshSufiControl('manual',[]); $('manual-nik-selector')?.classList.add('hidden');
    const model = $('manual-model')?.value;
    const s = $('manual-type'); if (!s) return;
    s.innerHTML = '<option value="">-- Pilih Type --</option>';
    if (!model) { s.disabled = true; return; }
    s.disabled = false;
    Object.keys(this.db.priceIndex).filter(k => k.startsWith(model + '|')).map(k => k.split('|')[1]).forEach(t => s.innerHTML += `<option value="${t}">${t}</option>`);
  },
  onManualTypeChange() {
    this.resetManualQuote();
    const model = $('manual-model')?.value, type = $('manual-type')?.value;
    if (!model || !type) { $('manual-result').innerHTML=''; return; }
    this.refreshSufiControl('manual',[]);
    this.updateNIKDropdown('manual-nik-dropdown', model, type);
    const ns = $('manual-nik-selector'), nd = $('manual-nik-dropdown');
    if (ns && nd) ns.classList.toggle('hidden', nd.disabled);
    this.hitungManualPerLeasing();
  },
  resetManualQuote() {
    const i=$('manual-confirmed-cicilan'); if(i) i.value='';
    $('manual-confirmed-box')?.classList.add('hidden');
    $('manual-dp-box')?.classList.add('hidden');
  },
  manualContextChanged() { this.resetManualQuote(); this.hitungManualPerLeasing(); },
  onManualAmount(input, changedDP) {
    const clean=input.value.replace(/\D/g,'');
    input.value=clean ? this.formatRupiahInput(clean) : '';
    if(changedDP && $('manual-confirmed-cicilan')) $('manual-confirmed-cicilan').value='';
    this.hitungManualPerLeasing();
  },
  hitungManualPerLeasing() {
    const leasing=$('manual-leasing-select')?.value, model=$('manual-model')?.value, type=$('manual-type')?.value;
    const r=$('manual-result'),box=$('manual-dp-box'),hint=$('manual-dp-min'),verify=$('manual-confirmed-box');
    if (!r || !box || !hint || !verify) return;
    const t=Number($('manual-tenor')?.value), nik=$('manual-nik-dropdown')?.value;
    const pd=this.db.priceIndex[model+'|'+type];
    verify.classList.add('hidden');
    if (!leasing || !pd || !t) {r.innerHTML='';box.classList.add('hidden');this.refreshSufiControl('manual',[]);return;}
    const pk=this.db.leasingIndex[[leasing,model,type,t].join('|')]||[];
    const subsidy=this.refreshSufiControl('manual',pk),discount=$('manual-discount')?.checked;
    const cards=pk.map(p=>({...this.creditCard(p,pd,nik,{discount,subsidy}),p}));
    const raw=$('manual-dp')?.value;
    const dp=raw ? this.parseRupiahInput(raw) : null;
    const monthly=this.parseRupiahInput($('manual-confirmed-cicilan')?.value);
    const plan=manualCreditPlan(cards,dp,monthly,pd.otr);
    box.classList.toggle('hidden',plan.min==null);
    hint.textContent=plan.min==null ? '' : 'DP Bayar minimum berdasarkan tabel: '+this.fRupiah(plan.min)+'.';
    const summary=(message,kind='')=>'<div role="status" class="manual-dp-summary '+kind+'">'+message+'</div>';
    if (!pk.length) {r.innerHTML='<div class="leasing-card">Belum tersedia untuk varian dan tenor ini.</div>';return;}
    if (plan.state==='no-data'||plan.state==='empty') {r.innerHTML=cards.map(x=>x.html).join('');return;}
    if (plan.state==='invalid') {r.innerHTML=summary('Masukkan DP Bayar di bawah harga OTR.','manual-dp-warning');return;}
    if (plan.state==='low') {r.innerHTML=summary('DP Bayar kurang '+this.fRupiah(plan.min-dp)+' dari minimum tabel leasing.','manual-dp-warning');return;}
    const tdpLines=card=>{
      const {dealer,sufi}=card.deductions;
      const tdp=manualLeaseTdp(dp,card.deductions);
      return this.creditLine('DP Bayar yang dimasukkan',this.fRupiah(dp))
        +(dealer ? this.creditLine('Diskon + cashback','+'+this.fRupiah(dealer)) : '')
        +(sufi ? this.creditLine('Potongan DP SUFI','+'+this.fRupiah(sufi)) : '')
        +this.creditLine('TDP leasing (hasil hitung)',this.fRupiah(tdp))
        +'<p class="data-note">TDP leasing bukan tambahan yang dibayar konsumen.</p>';
    };
    if (plan.state==='exact') {
      r.innerHTML=plan.cards.map(x=>summary(tdpLines(x)+'<p class="data-note">Nominal DP Bayar cocok dengan paket di tabel.</p>')+x.html).join('');
      return;
    }
    verify.classList.toggle('hidden',!plan.canUseMonthly);
    let outcome='';
    if (plan.kind==='balloon') {
      outcome=this.creditLine('Angsuran 1–'+plan.regularCount+' (tetap sesuai tabel)',this.fRupiah(plan.monthly)+'/bulan')
        +this.creditLine('Estimasi angsuran ke-12',this.fRupiah(plan.final))
        +this.creditLine('Total pembayaran (estimasi)',this.fRupiah(plan.total))
        +'<p class="data-note">Adira Fifty Deal 0%: tambahan TDP mengurangi angsuran ke-12, dengan asumsi biaya tetap. Simulasi, bukan penawaran leasing.</p>';
    } else if (plan.monthly!=null) {
      outcome=this.creditLine(plan.confirmed?'Cicilan yang dimasukkan':'Estimasi angsuran',this.fRupiah(plan.monthly)+'/bulan');
      if(plan.printedCount){
        outcome+=this.creditLine('Jumlah angsuran tercantum di tabel','× '+plan.printedCount)
          +this.creditLine('Total pembayaran','Belum tersedia')
          +'<p class="data-note">Tabel BCA tidak menjelaskan apakah angsuran pertama masuk TDP; angka bulanan hanya simulasi.</p>';
      } else if(plan.total!=null){
        outcome+=this.creditLine('Jumlah angsuran di luar TDP','× '+plan.ref.p.jumlahAngsuran)
          +this.creditLine(plan.confirmed?'Total dari cicilan yang dimasukkan':'Total pembayaran (estimasi)',this.fRupiah(plan.total));
      }
      if(!plan.confirmed) outcome+='<p class="data-note">'+plan.method+' • leasing, tipe, dan tenor sama. Simulasi, bukan penawaran leasing.</p>'
        +'<details class="payment-details"><summary>Lihat rumus estimasi</summary><p class="data-note">Angsuran tabel × (OTR − TDP hasil hitung) ÷ (OTR − TDP tabel). Selisih OTR dan TDP hanya dasar estimasi, bukan pokok kredit terverifikasi.</p></details>';
    } else {
      outcome='<p class="data-note">'+(plan.canUseMonthly
        ? 'DP ini di luar rentang yang bisa disimulasikan dari tabel. Isi cicilan terkonfirmasi untuk menghitung total.'
        : 'DP ini di luar rentang simulasi paket. Minta jadwal baru ke leasing.')+'</p>';
    }
    r.innerHTML=summary(tdpLines(plan.ref)+outcome)
      +'<h3 class="manual-ref-title">Paket tabel terdekat di bawah nominal</h3>'+plan.ref.html;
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

  handleStockUpload(input) {
    const file = input.files[0];
    if (!file) return;
    this.state.activeFileName = file.name;
    if (!file.name.match(/\.(xlsx|xls)$/i)) {
      const s = $('upload-status'); if (s) s.innerHTML = '❌ Format tidak didukung. Gunakan .xlsx atau .xls';
      return;
    }
    const pc = $('upload-progress-container'); if (pc) pc.classList.remove('hidden');
    this.setProgressStep(0, 'Membaca File');
    const reader = new FileReader();
    const startTime = performance.now();
    reader.onload = e => {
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
          headers = headers.map((h, i) => (h + ' ' + (sr[i] || '')).trim());
        }

        const col = this.mapColumns(headers);
        if (col.model === -1) throw new Error('Kolom MODEL tidak ditemukan. Header: ' + headers.join(', '));
        if (col.nik === -1) throw new Error('Kolom NIK tidak ditemukan. Header: ' + headers.join(', '));

        let startRow = -1;
        const minSearch = secondRowIdx !== -1 ? secondRowIdx + 1 : headerIdx + 1;
        for (let i = minSearch; i < rows.length; i++) {
          const row = rows[i];
          if (!row || row.every(c => !String(c || '').trim())) continue;  // ✅ perbaikan baris kosong
          const noRangkaCell = String(row[col.noRangka] || '').trim();
          if (noRangkaCell) {
            startRow = i;
            break;
          }
        }
        if (startRow === -1) startRow = minSearch;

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

          if (seenRangka.has(noRangka)) { duplikat++; continue; }
          if (seenMesin.has(noMesin)) { duplikat++; continue; }
          seenRangka.add(noRangka);
          seenMesin.add(noMesin);

          const normalizedType = this.normalizeType(resolved.type);
          const searchKey = `${resolved.model} ${resolved.type} ${warna} ${noRangka} ${noMesin}`.toLowerCase();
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
            noDO: String(row[col.noDO] || '').trim(),
            tanggal: String(row[col.tanggal] || '').trim(),
            customer: String(row[col.customer] || '').trim(),
            sales: String(row[col.sales] || '').trim(),
            salesHead: String(row[col.salesHead] || '').trim(),
            keterangan: String(row[col.keterangan] || '').trim(),
            status: 'READY',
            searchKey
          });
        }

        this.setProgressStep(3, 'Import Database');
        this.state.stockUnits = newUnits;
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
        if (status) status.innerHTML = `❌ ${err.message}`;
        $('upload-progress-container')?.classList.add('hidden');
      }
    };
    reader.onerror = () => {
      const status = $('upload-status');
      if (status) status.innerHTML = '❌ Gagal membaca file.';
      $('upload-progress-container')?.classList.add('hidden');
    };
    reader.readAsArrayBuffer(file);
    input.value = '';
  },

  findHeaderRows(rows) {
    const keywords = ['MODEL', 'NIK', 'RANGKA', 'MESIN', 'TYPE', 'WARNA', 'GD', 'NO'];
    for (let i = 0; i < rows.length - 1; i++) {
      const row1 = (rows[i] || []).map(c => String(c || '').toUpperCase().trim());
      const row2 = (rows[i + 1] || []).map(c => String(c || '').toUpperCase().trim());
      const combined = row1.map((cell, idx) => (cell + ' ' + (row2[idx] || '')).trim());
      const matched = keywords.filter(k => combined.some(t => t.includes(k)));
      if (matched.length >= 3) return { headerIdx: i, secondRowIdx: i + 1 };
    }
    for (let i = 0; i < rows.length; i++) {
      const texts = (rows[i] || []).map(c => String(c || '').toUpperCase().trim());
      const matched = keywords.filter(k => texts.some(t => t.includes(k)));
      if (matched.length >= 2) return { headerIdx: i, secondRowIdx: -1 };
    }
    throw new Error('Header tidak ditemukan. Pastikan kolom Model dan NIK ada.');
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
      customer: ['CUSTOMER', 'PEMBELI', 'NAMA CUSTOMER', 'NAMA PEMBELI', 'PELANGGAN', 'KONSUMEN'],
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
        if (al.some(a => hc.includes(a))) {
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
    opts.forEach(o => sel.innerHTML += `<option value="${o}">${o}</option>`);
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
    if (fColor) filtered = filtered.filter(u => this.getColorName(u.warna) === fColor);
    if (search) filtered = filtered.filter(u => u.searchKey && u.searchKey.includes(search));
    const count = $('filter-count'); if (count) count.textContent = `${filtered.length} unit ditemukan`;
    const list = $('stock-list'); if (!list) return;
    list.classList.remove('hidden');
    if (!filtered.length) { list.innerHTML = '<div class="card">Tidak ada unit.</div>'; return; }
    list.innerHTML = filtered.map(u => {
      const fav = this.isFavorite(u.idx);
      return `<div class="card" style="cursor:pointer;padding:0.7rem;" onclick="APP.showStockDetail(${u.idx})">
        <div style="display:flex;align-items:flex-start;gap:0.5rem;">
          <span style="font-size:1.4rem;">🚗</span>
          <div style="flex:1;"><strong>${u.model}</strong><div style="font-size:0.8rem;color:#334155;">${u.type}</div>
          <div style="font-size:0.7rem;color:#64748B;"><span class="color-dot ${this.getColorClass(u.warna)}"></span> ${this.getColorName(u.warna)||u.warna} ${u.nikGroup!=='unknown'?`<span class="badge badge-nik${u.nikGroup}">NIK ${u.nikGroup}</span>`:''}</div>
          <div style="font-size:0.65rem;color:#94A3B8;">📍 ${u.gd||'-'}</div></div>
          <span class="badge badge-ready">READY</span>${fav?' <span class="fav-star">⭐</span>':''}
        </div></div>`;
    }).join('');
    this.saveState();
  },

  showStockDetail(idx) {
    const u = this.state.stockUnits[idx];
    if (!u) return;
    this.addRecentView(u);
    const cn = this.getColorName(u.warna) || u.warna;
    const fav = this.isFavorite(idx);
    const hasPrev = idx > 0, hasNext = idx < this.state.stockUnits.length - 1;
    let h = `<h3>${u.model}</h3><p><strong>Type:</strong> ${u.type}</p><p><strong>Warna:</strong> <span class="color-dot ${this.getColorClass(u.warna)}"></span> ${cn}</p>
    <p><strong>NIK:</strong> ${u.nik||'-'} (${u.nikGroup})</p>
    <button class="btn-sm" onclick="APP.toggleFavoriteFromModal(${idx})">${fav?'★ Hapus Favorit':'☆ Favorit'}</button>
    <div class="divider"></div><p><strong>GD:</strong> ${u.gd||'-'}</p><p><strong>No Rangka:</strong> ${u.noRangka||'-'} <button class="btn-sm" onclick="APP.copyText('${u.noRangka}')">Copy</button></p>
    <p><strong>No Mesin:</strong> ${u.noMesin||'-'} <button class="btn-sm" onclick="APP.copyText('${u.noMesin}')">Copy</button></p>
    <p><strong>No DO:</strong> ${u.noDO||'-'}</p><p><strong>Tanggal DO:</strong> ${u.tanggal||'-'}</p>
    <div class="divider"></div><p><strong>Customer:</strong> ${u.customer||'-'}</p><p><strong>Sales:</strong> ${u.sales||'-'}</p>
    <p><strong>Sales Head:</strong> ${u.salesHead||'-'}</p><p><strong>Keterangan:</strong> ${u.keterangan||'-'}</p>
    <div class="flex-row" style="margin-top:0.8rem;">${hasPrev?`<button class="btn-outline btn-sm" onclick="APP.showStockDetail(${idx-1})">← Sebelumnya</button>`:''}${hasNext?`<button class="btn-outline btn-sm" onclick="APP.showStockDetail(${idx+1})">Berikutnya →</button>`:''}</div>`;
    this.showModal(h);
  },

  toggleFavoriteFromModal(idx) {
    const u = this.state.stockUnits[idx];
    if (!u) return;
    this.toggleFavorite(u);
    this.showStockDetail(idx);
  },

  downloadTemplate() {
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
    if (info) info.innerHTML = `<div class="card"><h3>⚙️ Setting</h3>
      <p>Versi: Desember 2026</p>
      <p>Pricelist: ${PERIOD}</p>
      <p>Stok: ${stockInfo}</p>
      <p>Favorit: ${this.state.favorites.length}</p>
      <p>Riwayat Simulasi: ${this.state.kreditHistory.length}</p>
      <p><strong>Dikembangkan oleh:</strong> Heru Prasetyo</p>
      <p><strong>Perusahaan:</strong> PT Sunmotor Indosentra Trada Semarang</p>
      <button class="btn-outline btn-sm btn-block" onclick="APP.clearCache()">🗑️ Hapus Cache & Reset</button>
    </div>`;
  },

  clearCache() {
    localStorage.removeItem("suzuki_hub_state_dec2026");
    this.state.stockUnits = []; this.state.favorites = []; this.state.recentViews = []; this.state.kreditHistory = [];
    this.state.stockDate = null; this.state.stockIndex = null; this.state.importTime = 0;
    window.location.reload();
  }
};

// ========== START ==========
window.addEventListener('load', () => APP.init());
