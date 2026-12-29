// Czy serwer może połączyć się z podanym hostem. Sama nazwa nie wystarczy: „127.0.0.1.nip.io” wygląda jak zwykła domena,
// a prowadzi do wnętrza serwera. Dlatego pytamy DNS i sprawdzamy prawdziwe adresy IP.
import { promises as dns } from "node:dns";
import { isIP } from "node:net";

const HOST = /^(?=.{1,253}$)(?!-)[a-z0-9-]{1,63}(?:\.(?!-)[a-z0-9-]{1,63})+$/i;
const INSIDE = /^(.*\.localhost|.*\.local|.*\.internal|.*\.lan|.*\.home|.*\.home\.arpa|\d+\.\d+\.\d+\.\d+)$/i;
/** Nazwa wygląda na publiczną. To szybkie sprawdzenie formularza, bez pytania DNS. */
export const isPublicName = host => HOST.test(String(host || "")) && !INSIDE.test(String(host || ""));

/** Zakresy IPv4, które nie są zwykłym internetem: sieci prywatne, sam serwer, sieć operatora, przykłady, multicast i zarezerwowane. */
const CLOSED_V4 = [["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.88.99.0", 24],
  ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 3]];
const toNumber = ip => ip.split(".").reduce((sum, part) => sum * 256 + Number(part), 0);

export function isPublicAddress(value) {
  const ip = String(value || "");
  if (isIP(ip) === 4) return !CLOSED_V4.some(([net, size]) => Math.floor(toNumber(ip) / 2 ** (32 - size)) === Math.floor(toNumber(net) / 2 ** (32 - size)));
  if (isIP(ip) !== 6) return false;
  // Zwykły internet w IPv6 to tylko 2000::/3. Bez Teredo, 6to4 (kryją w sobie adres IPv4) i adresów z przykładów.
  const [first, second] = ip.split(":").map(group => parseInt(group || "0", 16));
  return first >= 0x2000 && first <= 0x3fff && first !== 0x2002 && !(first === 0x2001 && (second < 0x200 || second === 0xdb8)) && !(first === 0x3fff && second < 0x1000);
}

const NO_ADDRESS = new Set(["ENOTFOUND", "ENODATA"]);
/**
 * public: wszystkie adresy są publiczne, private: choć jeden prowadzi do sieci wewnętrznej, missing: nie ma takiego hosta, unknown: DNS nie odpowiedział.
 * Między tym pytaniem a połączeniem właściciel domeny może zmienić adres, więc to druga zapora, a nie jedyna.
 */
export async function hostReach(host, { resolve4 = name => dns.resolve4(name), resolve6 = name => dns.resolve6(name), timeoutMs = 4000 } = {}) {
  if (!isPublicName(host)) return "private";
  let timer;
  const late = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("dns_timeout")), timeoutMs); });
  const answers = await Promise.allSettled([resolve4, resolve6].map(async resolve => Promise.race([resolve(host), late])));
  clearTimeout(timer);
  // Przy aliasach DNS potrafi dopisać do odpowiedzi także nazwy.
  const addresses = answers.flatMap(answer => answer.status === "fulfilled" ? answer.value : []).filter(address => isIP(address));
  if (addresses.length) return addresses.every(isPublicAddress) ? "public" : "private";
  return answers.every(answer => answer.status === "fulfilled" || NO_ADDRESS.has(answer.reason?.code)) ? "missing" : "unknown";
}
