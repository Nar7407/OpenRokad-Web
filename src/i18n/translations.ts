import type { Language, ShopRole } from '../types/models';

export const INDIAN_STATES: Array<{ code: string; name: string; nameHi: string }> = [
  { code: '01', name: 'Jammu & Kashmir', nameHi: 'जम्मू और कश्मीर' },
  { code: '06', name: 'Haryana', nameHi: 'हरियाणा' },
  { code: '07', name: 'Delhi', nameHi: 'दिल्ली' },
  { code: '08', name: 'Rajasthan', nameHi: 'राजस्थान' },
  { code: '09', name: 'Uttar Pradesh', nameHi: 'उत्तर प्रदेश' },
  { code: '10', name: 'Bihar', nameHi: 'बिहार' },
  { code: '19', name: 'West Bengal', nameHi: 'पश्चिम बंगाल' },
  { code: '23', name: 'Madhya Pradesh', nameHi: 'मध्य प्रदेश' },
  { code: '24', name: 'Gujarat', nameHi: 'गुजरात' },
  { code: '27', name: 'Maharashtra', nameHi: 'महाराष्ट्र' },
  { code: '29', name: 'Karnataka', nameHi: 'कर्नाटक' },
  { code: '33', name: 'Tamil Nadu', nameHi: 'तमिलनाडु' },
  { code: '36', name: 'Telangana', nameHi: 'तेलंगाना' },
];

export function translateStateName(lang: Language, stateName?: string): string {
  if (!stateName) return '';
  if (lang !== 'hi') return stateName;
  const found = INDIAN_STATES.find(
    (s) => s.name.toLowerCase() === stateName.trim().toLowerCase() || s.code === stateName.trim()
  );
  return found ? found.nameHi : stateName;
}

export function formatFinancialYear(lang: Language, fy?: string): string {
  const clean = (fy || 'FY 2026-27').trim();
  if (lang !== 'hi') return clean;
  if (/^FY\b/i.test(clean)) {
    return clean.replace(/^FY\b/i, 'वित्तीय वर्ष');
  }
  return `वित्तीय वर्ष ${clean}`;
}

export function translatePaymentMode(
  lang: Language,
  mode?: string
): string {
  const normalized = (mode || 'cash').toLowerCase();
  if (lang === 'hi') {
    if (normalized === 'cash') return 'नकद';
    if (normalized === 'upi') return 'यूपीआई';
    if (normalized === 'bank') return 'बैंक';
    if (normalized === 'credit') return 'उधार';
    return mode || 'नकद';
  }
  if (normalized === 'cash') return 'Cash';
  if (normalized === 'upi') return 'UPI';
  if (normalized === 'bank') return 'Bank';
  if (normalized === 'credit') return 'Credit';
  return mode || 'Cash';
}

export function translateRoleName(lang: Language, role: ShopRole): string {
  if (lang === 'hi') {
    switch (role) {
      case 'OWNER':
        return 'मालिक';
      case 'MANAGER':
        return 'प्रबंधक';
      case 'ACCOUNTANT':
        return 'मुनीम';
      case 'COUNTER_OPERATOR':
        return 'काउंटर ऑपरेटर';
    }
  }
  switch (role) {
    case 'OWNER':
      return 'Owner';
    case 'MANAGER':
      return 'Manager';
    case 'ACCOUNTANT':
      return 'Accountant';
    case 'COUNTER_OPERATOR':
      return 'Counter Operator';
  }
}

export function translateLocalUserName(lang: Language, nameOrRole?: string): string {
  if (!nameOrRole) return '';
  if (lang !== 'hi') return nameOrRole;
  const key = nameOrRole.trim().toLowerCase();
  if (key === 'owner (admin)') return 'मालिक (प्रशासक)';
  if (key === 'owner') return 'मालिक';
  if (key === 'manager') return 'प्रबंधक';
  if (key === 'munim (accountant)' || key === 'accountant' || key === 'munim') return 'मुनीम';
  if (key === 'counter operator' || key === 'counter') return 'काउंटर ऑपरेटर';
  if (key === 'auditor (read-only)' || key === 'auditor') return 'लेखा परीक्षक';
  return nameOrRole;
}

export function translateFirmName(
  lang: Language,
  firmName?: string,
  firmNameHi?: string
): string {
  const enName = (firmName || 'My Business').trim();
  if (lang !== 'hi') return enName;
  const hiName = (firmNameHi || '').trim();
  if (hiName && !/[A-Za-z]/.test(hiName)) return hiName;
  const lower = enName.toLowerCase();
  if (lower === 'my business' || lower === 'my shop' || lower === 'open rokad' || lower === 'khatapanna') {
    return 'मेरा व्यवसाय';
  }
  return hiName || enName;
}

const UNIT_MAP_HI: Record<string, string> = {
  kg: 'किग्रा',
  kgs: 'किग्रा',
  gm: 'ग्राम',
  g: 'ग्राम',
  pcs: 'नग',
  pc: 'नग',
  nos: 'नग',
  bag: 'बोरी',
  bags: 'बोरी',
  box: 'पेटी',
  boxes: 'पेटी',
  quintal: 'क्विंटल',
  qtl: 'क्विंटल',
  ton: 'टन',
  ltr: 'लीटर',
  l: 'लीटर',
  mtr: 'मीटर',
  m: 'मीटर',
  dozen: 'दर्जन',
  doz: 'दर्जन',
  tin: 'टिन',
  pack: 'पैक',
  pkt: 'पैकेट',
  set: 'सेट',
  unit: 'इकाई',
  job: 'कार्य',
  hour: 'घंटा',
  month: 'माह',
  service: 'सेवा',
  bale: 'गांठ',
  katta: 'कट्टा',
  bori: 'बोरी',
  carton: 'कार्टन',
  bottle: 'बोतल',
  strip: 'पत्ता',
  roll: 'रोल',
  pair: 'जोड़ी',
  pairs: 'जोड़ी',
  petti: 'पेटी',
  ctn: 'पेटी',
  sqft: 'वर्ग फुट',
};

export function translateUnit(lang: Language, unit?: string): string {
  if (!unit) return lang === 'hi' ? 'नग' : 'Pcs';
  if (lang !== 'hi') return unit;
  const mapped = UNIT_MAP_HI[unit.trim().toLowerCase()];
  return mapped || unit;
}

export function translateSystemAccount(
  lang: Language,
  accountIdOrName?: string
): string {
  const val = (accountIdOrName || '').trim();
  if (
    val === '__sys_cash_sale__' ||
    val.toLowerCase().includes('cash sale / direct receipt') ||
    val.includes('नकद बिक्री / सीधी आवक')
  ) {
    return lang === 'hi' ? 'नकद बिक्री / सीधी आवक' : 'Cash Sale / Direct Receipt';
  }
  if (
    val === '__sys_shop_exp__' ||
    val.toLowerCase().includes('shop expense / direct payment') ||
    val.includes('दुकान खर्च / सीधा भुगतान')
  ) {
    return lang === 'hi' ? 'दुकान खर्च / सीधा भुगतान' : 'Shop Expense / Direct Payment';
  }
  if (val.toLowerCase() === 'cash customer' || val === 'नकद ग्राहक') {
    return lang === 'hi' ? 'नकद ग्राहक' : 'Cash Customer';
  }
  if (val.toLowerCase() === 'cash supplier' || val === 'नकद सप्लायर') {
    return lang === 'hi' ? 'नकद सप्लायर' : 'Cash Supplier';
  }
  return val;
}

export function tr(lang: Language, en: string, hi: string): string {
  return lang === 'hi' ? hi : en;
}

export function formatINR(amount: number, showSymbol = true): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  const sign = safe < 0 ? '-' : '';
  const abs = Math.abs(safe);
  const formatted = abs.toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return `${sign}${showSymbol ? '₹' : ''}${formatted}`;
}

export function todayISO(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function shiftDateISO(dateStr: string, deltaDays: number): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(y, (m || 1) - 1, (d || 1) + deltaDays);
  const yy = dt.getFullYear();
  const mm = String(dt.getMonth() + 1).padStart(2, '0');
  const dd = String(dt.getDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

export function formatDisplayDate(dateStr: string): string {
  if (!dateStr) return '';
  const [y, m, d] = dateStr.split('-');
  if (!y || !m || !d) return dateStr;
  return `${d}/${m}/${y}`;
}

export const DICT = {
  en: {
    appTitle: 'KhataPanna',
    navRokad: 'Rokad Panna',
    navSale: 'Sales Billing',
    navPurchase: 'Purchase Bill',
    navBilling: 'Fast Billing',
    navInventory: 'Stock & Godown',
    navParties: 'Parties & Takada',
    navReports: 'GST & Final A/c',
    navTools: 'Payroll & Tools',
    navSync: 'Sync & Pen-Drive',
    quickSale: 'Quick Sale',
    quickPurchase: 'Quick Purchase',
    search: 'Search',
    bahi: 'Bahi',
    cash: 'Cash',
    mahajani: 'Mahajani',
    westernNotation: 'Dr / Cr',
    splitPane: 'Split Pane',
    splitOn: 'Split On',
    rightPane: 'Right Pane:',
    roleLabel: 'Role',
    prefixLabel: 'Prefix',
    trialBalLabel: 'Trial Bal',
    balanced: 'Balanced',
    unbalanced: 'Unbalanced',
    frozenUntil: 'Frozen ≤',
    loadingLedger: 'Loading Offline Bahi-Khata Ledger...',
    googleSignIn: 'Google Sign-In',
    liveSynced: 'Live Synced',
    syncing: 'Syncing...',
    syncIssue: 'Sync Issue',
    offline: 'Offline',
    queued: 'queued',
    jama: 'JAMA (Cash Receipts)',
    jamaShort: 'Jama',
    naam: 'NAAM (Cash Payments)',
    naamShort: 'Naam',
    openingCash: 'Opening Cash Balance',
    closingCash: 'Closing Cash Balance',
    totalJama: 'Total (Opening + Cash Jama)',
    totalNaam: 'Total (Cash Naam + Closing Cash)',
    dayCashIn: 'Day Cash In:',
    dayCashOut: 'Day Cash Out:',
    vchNo: 'Vch #',
    party: 'Party / Account',
    mode: 'Mode',
    disc: 'Disc',
    expDiff: 'Exp/Diff',
    amountRupee: 'Amount (₹)',
    badgeOpen: 'OPEN',
    badgeClose: 'CLOSE',
    badgeNew: '+NEW',
    badgeEdit: 'EDIT',
    jamaRemarkPlaceholder: 'Jama Remark / Narration (press Enter to save)',
    naamRemarkPlaceholder: 'Naam Remark / Expense Head (press Enter to save)',
    interestPlaceholder: 'Interest ₹',
    kasarPlaceholder: 'Kasar ₹',
    cashAmount: 'Cash ₹',
    discount: 'Discount / Kasar ₹',
    interestExpense: 'Interest / Expense ₹',
    narration: 'Remark / Narration',
    addEntry: 'Add Entry',
    transferDay: 'Transfer Date',
    printBahi: 'Print Bahi',
    openingLabel: 'Opening:',
    closingCashLabel: 'Closing Cash:',
    holaytiTab: 'Holayti (Petty)',
    uchantiTab: 'Uchanti',
    monthDayBookTab: 'Month-Wise Day Book',
    prevDay: 'Prev Day',
    today: 'Today',
    nextDay: 'Next Day',
    saleInvoice: 'Sales Invoice',
    purchaseBill: 'Purchase Bill',
    estimate: 'Estimate / Quote',
    challan: 'Delivery Challan',
    convertChallan: 'Convert Challan',
    wholesale: 'Wholesale',
    retail: 'Retail',
    saveAndPrint: 'Save & Print',
    saveOnly: 'Save Bill',
    cashTendered: 'Cash Received from Customer',
    changeToReturn: 'Return Change',
    freight: 'Freight',
    hamali: 'Labour / Hamali',
    packing: 'Packing',
    autoRoundOff: 'Auto Round-off',
    lena: 'Receivable (Lena)',
    dena: 'Payable (Dena)',
    settled: 'Settled',
    creditLimitExceeded: 'Credit limit exceeded',
    lastRates: 'Recent Rates for Item',
    negativeStockWarn: 'Stock below zero',
    fardiTitle: 'Takada Fardi Collection Sheet',
    sendWhatsapp: 'WhatsApp Reminder',
    taxInvoice: 'TAX INVOICE',
    scanToPay: 'Scan UPI QR to Pay',
    emptyRokad: 'No cash entries recorded for this date yet.',
    cancel: 'Cancel',
    save: 'Save',
    close: 'Close',
    confirm: 'Confirm',
    deleteLabel: 'Delete',
    editLabel: 'Edit',
    printLabel: 'Print',
    sysCashSale: 'Cash Sale / Direct Receipt',
    sysShopExpense: 'Shop Expense / Direct Payment',
    fwArticleNo: 'Article No.',
    fwBrand: 'Brand',
    fwColor: 'Color',
    fwSize: 'Size',
    fwPair: 'Pair',
    fwPairs: 'Pairs',
    fwCartonPetti: 'Carton / Petti',
    fwSizeExchange: 'Size Exchange',
    fwSizeMatrix: 'Footwear Size Matrix',
    fwGstSlab: 'Footwear GST Slab',
    fwShoeBoxSticker: 'Shoe-Box Sticker',
    fwGents: 'Gents',
    fwLadies: 'Ladies',
    fwKids: 'Kids',
    fwGeneral: 'General',
    fwOut: 'out',
    syncQueueTitle: 'Sync Queue Inspector',
    syncQueueSubtitle: 'Unsynced local entries waiting to upload to your Shop',
    syncQueueEmpty: 'All caught up — no pending entries in the local sync queue.',
    syncAllNow: 'Sync All Now',
    syncBannerOffline: "No internet connection — items will auto-sync as soon as you're back online.",
    syncBannerReady: 'Ready to sync — click below to push all queued entries to your Shop now.',
    syncBannerSynced: 'Connected & up to date — every entry is synced to your Shop.',
    colVoucherId: 'Voucher / ID',
    colType: 'Type',
    colDetailsAmount: 'Details & Amount',
    colCreatedTime: 'Created Time',
    colStatusActions: 'Status & Actions',
    statusPending: 'Pending',
    statusError: 'Error',
    viewJson: 'View JSON',
    hideJson: 'Hide JSON',
    copyJson: 'Copy',
    copiedJson: 'Copied',
    deleteQueuedConfirm: 'Remove from queue?',
    openSyncSettingsLink: 'Open Sync & Pen-Drive Settings',
    deletedTag: 'Deleted',
  },
  hi: {
    appTitle: 'खाता पन्ना',
    navRokad: 'रोकड़ पन्ना',
    navSale: 'बिक्री बिल',
    navPurchase: 'खरीद बिल',
    navBilling: 'तेज़ बिलिंग',
    navInventory: 'स्टॉक व गोदाम',
    navParties: 'पार्टी व तकादा',
    navReports: 'जीएसटी व फाइनल खाते',
    navTools: 'वेतन व टूल्स',
    navSync: 'सिंक व पेन-ड्राइव',
    quickSale: 'त्वरित बिक्री',
    quickPurchase: 'त्वरित खरीद',
    search: 'खोजें',
    bahi: 'बही',
    cash: 'रोकड़',
    mahajani: 'महाजनी',
    westernNotation: 'नामे / जमा',
    splitPane: 'द्वि-पटल दृश्य',
    splitOn: 'द्वि-पटल चालू',
    rightPane: 'दायाँ पटल:',
    roleLabel: 'भूमिका',
    prefixLabel: 'उपसर्ग',
    trialBalLabel: 'तलपट',
    balanced: 'संतुलित',
    unbalanced: 'असंतुलित',
    frozenUntil: 'लॉक तिथि ≤',
    loadingLedger: 'ऑफ़लाइन बही-खाता लोड हो रहा है...',
    googleSignIn: 'गूगल साइन-इन',
    liveSynced: 'लाइव सिंक',
    syncing: 'सिंक हो रहा है...',
    syncIssue: 'सिंक समस्या',
    offline: 'ऑफ़लाइन',
    queued: 'कतारबद्ध',
    jama: 'जमा (रोकड़ आवक)',
    jamaShort: 'जमा',
    naam: 'नाम (रोकड़ जावक)',
    naamShort: 'नाम',
    openingCash: 'प्रारंभिक रोकड़ शेष',
    closingCash: 'अंतिम रोकड़ शेष',
    totalJama: 'कुल योग (प्रारंभिक + नकद जमा)',
    totalNaam: 'कुल योग (नकद नाम + अंतिम रोकड़)',
    dayCashIn: 'आज की कुल आवक:',
    dayCashOut: 'आज की कुल जावक:',
    vchNo: 'वाउचर क्र.',
    party: 'पार्टी / खाता',
    mode: 'माध्यम',
    disc: 'छूट',
    expDiff: 'खर्च/अंतर',
    amountRupee: 'राशि (₹)',
    badgeOpen: 'प्रारंभ',
    badgeClose: 'अंतिम',
    badgeNew: '+नया',
    badgeEdit: 'संपादन',
    jamaRemarkPlaceholder: 'जमा विवरण / टिप्पणी (सहेजने हेतु एंटर दबाएँ)',
    naamRemarkPlaceholder: 'नाम विवरण / खर्च मद (सहेजने हेतु एंटर दबाएँ)',
    interestPlaceholder: 'ब्याज ₹',
    kasarPlaceholder: 'कसर ₹',
    cashAmount: 'नकद ₹',
    discount: 'छूट / कसर ₹',
    interestExpense: 'ब्याज / खर्च ₹',
    narration: 'विवरण',
    addEntry: 'एंट्री जोड़ें',
    transferDay: 'तिथि स्थानांतरण',
    printBahi: 'बही प्रिंट करें',
    openingLabel: 'प्रारंभिक शेष:',
    closingCashLabel: 'अंतिम रोकड़:',
    holaytiTab: 'होलायती (छुटकर)',
    uchantiTab: 'उचंती खाता',
    monthDayBookTab: 'मासिक रोजनामचा',
    prevDay: 'पिछला दिन',
    today: 'आज',
    nextDay: 'अगला दिन',
    saleInvoice: 'बिक्री बिल',
    purchaseBill: 'खरीद बिल',
    estimate: 'कच्चा अनुमान',
    challan: 'डिलीवरी चालान',
    convertChallan: 'चालान से बिल बनाएं',
    wholesale: 'थोक',
    retail: 'खुदरा',
    saveAndPrint: 'सहेजें और प्रिंट करें',
    saveOnly: 'बिल सहेजें',
    cashTendered: 'ग्राहक से प्राप्त नकद',
    changeToReturn: 'वापस छुट्टे',
    freight: 'भाड़ा',
    hamali: 'हमाली / मजदूरी',
    packing: 'पैकिंग',
    autoRoundOff: 'राउंड-ऑफ',
    lena: 'लेना (बाकी आवक)',
    dena: 'देना (बाकी जावक)',
    settled: 'चुकता',
    creditLimitExceeded: 'उधार सीमा पार हो गई',
    lastRates: 'आइटम के पिछले भाव',
    negativeStockWarn: 'स्टॉक शून्य से कम',
    fardiTitle: 'तकादा फर्दी वसूली सूची',
    sendWhatsapp: 'व्हाट्सएप रिमाइंडर',
    taxInvoice: 'कर बीजक',
    scanToPay: 'यूपीआई क्यूआर स्कैन कर भुगतान करें',
    emptyRokad: 'इस तारीख की कोई रोकड़ एंट्री दर्ज नहीं है।',
    cancel: 'रद्द करें',
    save: 'सहेजें',
    close: 'बंद करें',
    confirm: 'पुष्टि करें',
    deleteLabel: 'हटाएँ',
    editLabel: 'संपादित करें',
    printLabel: 'प्रिंट करें',
    sysCashSale: 'नकद बिक्री / सीधी आवक',
    sysShopExpense: 'दुकान खर्च / सीधा भुगतान',
    fwArticleNo: 'आर्टिकल नं.',
    fwBrand: 'ब्रांड',
    fwColor: 'रंग',
    fwSize: 'साइज / नंबर',
    fwPair: 'जोड़ी',
    fwPairs: 'जोड़ी',
    fwCartonPetti: 'पेटी / कार्टन',
    fwSizeExchange: 'साइज अदला-बदली',
    fwSizeMatrix: 'फुटवियर साइज मैट्रिक्स',
    fwGstSlab: 'फुटवियर जीएसटी स्लैब',
    fwShoeBoxSticker: 'जूता बॉक्स स्टीकर',
    fwGents: 'जेंट्स',
    fwLadies: 'लेडीज',
    fwKids: 'किड्स',
    fwGeneral: 'सामान्य',
    fwOut: 'खत्म',
    syncQueueTitle: 'सिंक कतार निरीक्षक',
    syncQueueSubtitle: 'दुकान के क्लाउड पर अपलोड होने की प्रतीक्षा में स्थानीय प्रविष्टियाँ',
    syncQueueEmpty: 'सब कुछ सिंक है — स्थानीय कतार में कोई लंबित प्रविष्टि नहीं है।',
    syncAllNow: 'अभी सब सिंक करें',
    syncBannerOffline: 'इंटरनेट कनेक्शन नहीं है — ऑनलाइन आते ही सभी प्रविष्टियाँ स्वतः सिंक हो जाएँगी।',
    syncBannerReady: 'सिंक के लिए तैयार — कतार की सभी प्रविष्टियाँ अभी अपनी दुकान पर भेजें।',
    syncBannerSynced: 'जुड़ा हुआ व अद्यतन — सभी प्रविष्टियाँ आपकी दुकान से सिंक हैं।',
    colVoucherId: 'वाउचर / क्र.',
    colType: 'प्रकार',
    colDetailsAmount: 'विवरण व राशि',
    colCreatedTime: 'बनाने का समय',
    colStatusActions: 'स्थिति व क्रिया',
    statusPending: 'लंबित',
    statusError: 'त्रुटि',
    viewJson: 'डेटा देखें',
    hideJson: 'डेटा छुपाएँ',
    copyJson: 'कॉपी करें',
    copiedJson: 'कॉपी हुआ',
    deleteQueuedConfirm: 'कतार से हटाएँ?',
    openSyncSettingsLink: 'सिंक व पेन-ड्राइव सेटिंग्स खोलें',
    deletedTag: 'हटाया गया',
  },
} as const;

export type TranslationKey = keyof typeof DICT.en;

export function t(lang: Language, key: TranslationKey): string {
  return DICT[lang][key] ?? DICT.en[key];
}
