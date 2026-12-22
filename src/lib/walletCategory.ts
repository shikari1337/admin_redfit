/**
 * A wallet movement's category in words, for the wallet statement and the Growcord Ship wallet (one copy for both;
 * they each had their own before WALLET-PAY-1).
 *
 * WALLET-PAY-1 (owner 23 Dec 2026): a Growcord invoice paid from the wallet is a debit of category
 * `growcord_invoice` whose note names the invoice number; it reads "Growcord invoice". Any other category reads as
 * its own words, first letter capital ("manual_credit" reads "Manual credit").
 */
const WALLET_CATEGORY_WORDS: Record<string, string> = {
  growcord_invoice: 'Growcord invoice',
};

export function walletCategoryText(c: string | null | undefined): string {
  const key = String(c ?? '');
  if (WALLET_CATEGORY_WORDS[key]) return WALLET_CATEGORY_WORDS[key];
  const words = key.replace(/_/g, ' ').trim();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : 'Other';
}
