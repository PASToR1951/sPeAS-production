import { isAbsolute } from "node:path";

// Keep the parent directory operator-controlled. On Windows the service identity
// needs read-only access via the host ACL. Never read a link or a special file.
export async function readProtectedPolicy(path: string, maxBytes: number) {
  if (!isAbsolute(path)) throw new Error("Policy path must be absolute");
  const before = await Deno.lstat(path);
  if (!before.isFile) throw new Error("Expected a regular policy file");
  const file = await Deno.open(path, { read: true });
  try {
    const info = await file.stat();
    if (
      !info.isFile || info.size > maxBytes || !info.mtime ||
      info.dev !== before.dev || info.ino !== before.ino ||
      (info.mode !== null && (info.mode & 0o022) !== 0)
    ) {
      throw new Error("Unsafe policy file");
    }
    // Enforce the limit even if the file grows during the read.
    const data = new Uint8Array(info.size + 1);
    let offset = 0;
    while (offset < data.length) {
      const bytes = await file.read(data.subarray(offset));
      if (bytes === null) break;
      offset += bytes;
    }
    if (offset !== info.size) throw new Error("Policy changed while reading");
    return {
      text: new TextDecoder("utf-8", { fatal: true }).decode(
        data.subarray(0, offset),
      ),
      modifiedAt: info.mtime.getTime(),
    };
  } finally {
    file.close();
  }
}
