// "name@gmial.com" → "name@gmail.com", for the slips people make most; "" if it looks
// fine. Same rules as the news sites' src/lib/newsletter.js: change both together.
const SLIPS: Record<string, RegExp> = {
  "gmail.com": /^(gmial|gmai|gmal|gamil|gnail|gmaill|gmail)\.(com|co|cm|om|con|cmo)$|^gmailcom$/,
  "yahoo.com": /^(yaho|yahooo|yhoo|yaoo|yahoo)\.(com|cm|om|con|cmo)$/,
  "hotmail.com": /^(hotmial|hotmai|hotmal|homail|hotmail)\.(com|cm|om|con|cmo)$/,
  "outlook.com": /^(outlok|outloo|outllok|outlook)\.(com|cm|om|con|cmo)$/,
  "icloud.com": /^(iclod|icloud|iclould|icoud)\.(com|cm|om|con|cmo)$/,
};
export function likelySlip(email: string): string {
  const [, name, domain] = email.trim().toLowerCase().match(/^([^\s@]+)@([^\s@]+)$/) || [];
  if (!domain) return "";
  const right = Object.keys(SLIPS).find((d) => SLIPS[d].test(domain)) || domain.replace(/\.con$/, ".com");
  return right === domain ? "" : `${name}@${right}`;
}
