import {
  deepStrictEqual as assertEquals,
  rejects as assertRejects,
} from "node:assert/strict";
import { join } from "node:path";
import { readProtectedPolicy } from "../services/protectedPolicy.ts";
import { workerPaused } from "../services/workerPause.ts";

const pause = (expires: number, groups = ["abstract", "media"]) => ({
  groups,
  operator: "test",
  reason: "staging",
  expiresAt: new Date(expires).toISOString(),
});

async function withFile(run: (path: string, now: number) => Promise<void>) {
  const dir = await Deno.makeTempDir({ prefix: "peas-pause-test-" });
  try {
    await run(join(dir, "pause.json"), Date.now());
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
}

Deno.test("worker pause expires on the clock and an operator can resume selected groups", () =>
  withFile(async (path, now) => {
    assertEquals(await workerPaused("media", path, now), false);
    const expires = now + 60000;
    await Deno.writeTextFile(path, JSON.stringify(pause(expires)), {
      mode: 0o600,
    });
    assertEquals(await workerPaused("abstract", path, now), true);
    assertEquals(await workerPaused("media", path, now), true);
    assertEquals(await workerPaused("import", path, now), false);
    await Deno.writeTextFile(path, JSON.stringify(pause(expires, ["media"])));
    assertEquals(await workerPaused("abstract", path, now), false);
    assertEquals(await workerPaused("media", path, expires - 1), true);
    assertEquals(await workerPaused("media", path, expires), false);
    await Deno.writeTextFile(
      path,
      JSON.stringify(pause(expires + 10000, ["import"])),
    );
    assertEquals(await workerPaused("import", path, expires), true);
    await Deno.remove(path);
    assertEquals(await workerPaused("import", path, expires), false);
  }));

Deno.test("invalid replacements cannot start or extend a pause", () =>
  withFile(async (path, now) => {
    const expires = now + 60000;
    for (
      const invalid of [
        pause(now + 3600001),
        pause(expires, ["media", "unsupported"]),
        { ...pause(expires), reason: " " },
        { ...pause(expires), operator: 2 },
        { ...pause(expires), extra: true },
      ]
    ) {
      await Deno.writeTextFile(path, JSON.stringify(invalid), { mode: 0o600 });
      assertEquals(await workerPaused("media", path, now), false);
    }
    await Deno.writeTextFile(path, JSON.stringify(pause(expires)));
    assertEquals(await workerPaused("media", path, now), true);
    await Deno.writeTextFile(path, "{");
    assertEquals(await workerPaused("media", path, now), true);
    assertEquals(await workerPaused("media", path, expires), false);
  }));

Deno.test("policy files require bounded regular files, absolute paths and protected POSIX permissions", () =>
  withFile(async (path) => {
    await Deno.writeTextFile(path, "sample", { mode: 0o600 });
    assertEquals((await readProtectedPolicy(path, 6)).text, "sample");
    await assertRejects(() => readProtectedPolicy(path, 5));
    await assertRejects(() => readProtectedPolicy("pause.json", 100));
    if (Deno.build.os !== "windows") {
      await Deno.symlink(path, path + ".link");
      await assertRejects(() => readProtectedPolicy(path + ".link", 100));
      await Deno.chmod(path, 0o666);
      await assertRejects(() => readProtectedPolicy(path, 100));
    }
  }));
