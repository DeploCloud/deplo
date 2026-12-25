import { hmacHex } from "../shared/crypto";

/** `X-Deplo-Signature` of openapi.yaml, for a body that leaves now. */
export async function signature(secret: string, body: string): Promise<string> {
  const t = Math.floor(Date.now() / 1000);
  return `t=${t},v1=${await hmacHex(secret, `${t}.${body}`)}`;
}
