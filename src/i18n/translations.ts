import type { Language } from '../types/models';

export const INDIAN_STATES: Array<{ code: string; name: string }> = [
  { code: '01', name: 'Jammu & Kashmir' },
  { code: '06', name: 'Haryana' },
  { code: '07', name: 'Delhi' },
  { code: '08', name: 'Rajasthan' },
  { code: '09', name: 'Uttar Pradesh' },
  { code: '10', name: 'Bihar' },
  { code: '19', name: 'West Bengal' },
  { code: '23', name: 'Madhya Pradesh' },
  { code: '24', name: 'Gujarat' },
  { code: '27', name: 'Maharashtra' },
  { code: '29', name: 'Karnataka' },
  { code: '33', name: 'Tamil Nadu' },
  { code: '36', name: 'Telangana' },
];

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

const DICT = {
  en: {
    appTitle: 'KhataPanna',
    navRokad: 'Rokad Panna',
    navBilling: 'Fast Billing',
    navInventory: 'Stock & Godown',
    navParties: 'Parties & Fardi',
    navReports: 'Accounts & GST',
    navSync: 'Sync & Backup',
    quickSale: 'Quick Sale (F2)',
    quickPurchase: 'Quick Purchase (F3)',
    jama: 'Jama (Cash In)',
    jamaShort: 'Jama',
    naam: 'Naam (Cash Out)',
    naamShort: 'Naam',
    openingCash: 'Opening Cash Balance',
    closingCash: 'Closing Cash Balance',
    totalJama: 'Total Jama',
    totalNaam: 'Total Naam',
    party: 'Party / Account',
    cashAmount: 'Cash ₹',
    discount: 'Discount / Kasar ₹',
    interestExpense: 'Interest / Expense ₹',
    narration: 'Remark / Narration',
    addEntry: 'Add Entry',
    transferDay: 'Transfer Date',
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
    cashTendered: 'Cash Given by Customer',
    changeToReturn: 'Return Change',
    freight: 'Freight (Bhada)',
    hamali: 'Hamali (Labour)',
    packing: 'Packing',
    autoRoundOff: 'Auto Round-off',
    lena: 'Lena (To Receive)',
    dena: 'Dena (To Pay)',
    settled: 'Settled',
    creditLimitExceeded: 'Credit limit exceeded',
    lastRates: 'Recent Rates for Item',
    negativeStockWarn: 'Stock below zero',
    fardiTitle: 'Fardi / Takada Collection Sheet',
    sendWhatsapp: 'WhatsApp Reminder',
    taxInvoice: 'TAX INVOICE',
    scanToPay: 'Scan UPI QR to Pay',
    emptyRokad: 'No cash entries recorded for this date yet.',
  },
  hi: {
    appTitle: 'खाता पन्ना',
    navRokad: 'रोकड़ पन्ना',
    navBilling: 'तेज़ बिलिंग',
    navInventory: 'स्टॉक व गोदाम',
    navParties: 'पार्टी व फर्दी',
    navReports: 'खाते व GST',
    navSync: 'सिंक व बैकअप',
    quickSale: 'बिक्री बिल (F2)',
    quickPurchase: 'खरीद बिल (F3)',
    jama: 'जमा (रोकड़ आवक)',
    jamaShort: 'जमा',
    naam: 'नाम (रोकड़ जावक)',
    naamShort: 'नाम',
    openingCash: 'प्रारंभिक रोकड़ शेष',
    closingCash: 'अंतिम रोकड़ शेष',
    totalJama: 'कुल जमा',
    totalNaam: 'कुल नाम',
    party: 'पार्टी / खाता',
    cashAmount: 'नकद ₹',
    discount: 'छूट / कसर ₹',
    interestExpense: 'ब्याज / खर्च ₹',
    narration: 'विवरण',
    addEntry: 'एंट्री जोड़ें',
    transferDay: 'तारीख बदलें',
    prevDay: 'पिछला दिन',
    today: 'आज',
    nextDay: 'अगला दिन',
    saleInvoice: 'बिक्री बिल',
    purchaseBill: 'खरीद बिल',
    estimate: 'कच्चा एस्टीमेट',
    challan: 'डिलीवरी चालान',
    convertChallan: 'चालान से बिल बनाएं',
    wholesale: 'थोक (Wholesale)',
    retail: 'खुदरा (Retail)',
    saveAndPrint: 'सेव और प्रिंट',
    saveOnly: 'बिल सेव करें',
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
    fardiTitle: 'फर्दी / तकादा वसूली सूची',
    sendWhatsapp: 'व्हाट्सएप रिमाइंडर',
    taxInvoice: 'कर बीजक (TAX INVOICE)',
    scanToPay: 'UPI से भुगतान करें',
    emptyRokad: 'इस तारीख की कोई रोकड़ एंट्री नहीं है।',
  },
} as const;

export type TranslationKey = keyof typeof DICT.en;

export function t(lang: Language, key: TranslationKey): string {
  return DICT[lang][key] ?? DICT.en[key];
}
