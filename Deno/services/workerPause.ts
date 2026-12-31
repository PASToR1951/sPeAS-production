import { readProtectedPolicy } from "./protectedPolicy.ts";

const workers = ["abstract", "media", "import"] as const;
type WorkerGroup = typeof workers[number];
type Pause = { groups: WorkerGroup[]; expires: number };

function parsePause(text: string, modifiedAt: number, now: number): Pause {
  const value = JSON.parse(text);
  const { groups, expiresAt, reason, operator } = value;
  const expires = typeof expiresAt === "string" && expiresAt.endsWith("Z")
    ? Date.parse(expiresAt)
    : NaN;
  if (
    Object.keys(value).some((key) =>
      !["groups", "expiresAt", "reason", "operator"].includes(key)
    ) ||
    !Array.isArray(groups) || groups.length > workers.length ||
    !groups.every((group) => workers.includes(group)) ||
    typeof operator !== "string" || !operator.trim() || operator.length > 100 ||
    typeof reason !== "string" || !reason.trim() || reason.length > 300 ||
    !Number.isFinite(expires) || expires > Math.min(modifiedAt, now) + 3_600_000
  ) {
    throw new Error("Invalid worker pause");
  }
  return { groups, expires };
}

let previous: { path: string; pause: Pause } | undefined;
let warned = false;

// Each consumer reads the local file immediately before a new job claim.
// A failed replacement cannot extend a pause or interrupt work in progress.
export async function workerPaused(
  group: WorkerGroup,
  path = Deno.env.get("PEAS_WORKER_PAUSE_FILE"),
  now = Date.now(),
) {
  if (!path) return false;
  try {
    const { text, modifiedAt } = await readProtectedPolicy(path, 4096);
    previous = { path, pause: parsePause(text, modifiedAt, now) };
    warned = false;
  } catch (error) {
    if (error instanceof Deno.errors.NotFound) {
      previous = undefined;
      warned = false;
      return false;
    }
    if (!warned) {
      console.warn(
        "[worker] Ignoring unreadable or invalid worker pause policy",
      );
    }
    warned = true;
  }
  return previous?.path === path && previous.pause.expires > now &&
    previous.pause.groups.includes(group);
}
