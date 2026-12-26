/* Only what the pages draw and the worker compares: Deplo itself says what a subnet is. */

/** Past this a picture of every address says nothing. */
const MOST = 256;

const number = (address: string) =>
  address.split(".").reduce((n, part) => n * 256 + Number(part), 0);
const text = (n: number) =>
  [24, 16, 8, 0].map((by) => Math.floor(n / 2 ** by) % 256).join(".");

function v4(cidr: string): { first: number; size: number } | null {
  const m = /^(\d{1,3}(?:\.\d{1,3}){3})\/(\d{1,2})$/.exec(cidr.trim());
  if (!m || Number(m[2]) > 32 || m[1].split(".").some((n) => Number(n) > 255))
    return null;
  const size = 2 ** (32 - Number(m[2]));
  return { first: Math.floor(number(m[1]) / size) * size, size };
}

/** As Deplo writes it: 203.0.113.9/29 is 203.0.113.8/29. */
export const canon = (cidr: string) => {
  const s = v4(cidr);
  return s
    ? `${text(s.first)}/${32 - Math.log2(s.size)}`
    : cidr.trim().toLowerCase();
};

/** Whether it is written like a subnet; Deplo then says if it can be one. */
export const looksRight = (cidr: string) =>
  v4(cidr) !== null || /^[\da-f:]*:[\da-f:.]*\/\d{1,3}$/i.test(cidr.trim());

/** Every address of a small IPv4 subnet, in order; null of any other. */
export function addressesOf(cidr: string): string[] | null {
  const s = v4(cidr);
  return s && s.size <= MOST
    ? Array.from({ length: s.size }, (_, i) => text(s.first + i))
    : null;
}
