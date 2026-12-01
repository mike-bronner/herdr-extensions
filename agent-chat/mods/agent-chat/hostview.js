export const HOST_LINES = 40;
export const HOST_MS = 2000;
export const HOST_CHARS = 8192;

export const hostListArgs = (id) => ["ls", "--json", "--all", "--label", `agent-chat.session=${id}`];
export const hostReadArgs = (address) => ["read", address, "--lines", String(HOST_LINES)];

function terminalsIn(text) {
  try {
    const list = JSON.parse(text)?.terminals;
    return Array.isArray(list) ? list.filter((item) => typeof item?.address === "string" && item.address !== "") : [];
  } catch {
    return [];
  }
}

export function hostAddress(text) {
  const list = terminalsIn(text);
  return (list.find((item) => item.state === "live") ?? list.at(-1))?.address ?? null;
}

const FAILED = { address: null, text: null, failed: true };

export async function readHost({ id, address = null, hc }) {
  try {
    let found = address;
    if (!found) {
      const listed = await hc(hostListArgs(id));
      if (listed?.code !== 0) return FAILED;
      found = hostAddress(listed.stdout);
      if (!found) return { address: null, text: null, failed: false };
    }
    const result = await hc(hostReadArgs(found));
    return result?.code === 0 ? { address: found, text: String(result.stdout ?? "").slice(-HOST_CHARS), failed: false } : FAILED;
  } catch {
    return FAILED;
  }
}
