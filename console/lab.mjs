import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { randomUUID } from "node:crypto";
import { fault } from "./security.mjs";

export class RecoveryLab {
  constructor(pool) {
    this.pool = pool;
  }
  async start(owner) {
    if (this.active) throw fault("A recovery run is already active", 409);
    const run = {
      id: randomUUID(),
      owner,
      state: "starting",
      startedAt: new Date().toISOString(),
    };
    this.active = run;
    try {
      run.dir = await mkdtemp(join(tmpdir(), "rail-lab-"));
      const evidence = join(run.dir, "evidence.json");
      const child = spawn(
        process.execPath,
        ["--import", "tsx", "--test", "test/recovery.test.ts"],
        {
          stdio: "ignore",
          detached: true,
          env: {
            PATH: process.env.PATH,
            HOME: process.env.HOME,
            DATABASE_URL: process.env.DATABASE_URL,
            RECOVERY_STEP_DIR: run.dir,
            RECOVERY_EVIDENCE: evidence,
          },
        },
      );
      run.pid = child.pid;
      child.once("exit", async (code) => {
        try {
          const result =
            code === 0 ? JSON.parse(await readFile(evidence, "utf8")) : null;
          await this.pool.query(
            "INSERT INTO rail_console_runs(id,started_at,result) VALUES($1,$2,$3)",
            [run.id, run.startedAt, result],
          );
        } catch {
          console.error("Recovery result persistence failed");
        } finally {
          this.active = null;
          await rm(run.dir, { recursive: true, force: true });
        }
      });
      return { id: run.id };
    } catch (e) {
      this.active = null;
      throw e;
    }
  }
  async view(owner) {
    const run = this.active;
    const { rows } = await this.pool.query(
      "SELECT id,started_at,result FROM rail_console_runs ORDER BY started_at DESC LIMIT 1",
    );
    if (!run) return { active: null, last: rows[0] ?? null };
    let status = null;
    try {
      status = JSON.parse(await readFile(join(run.dir, "status.json"), "utf8"));
    } catch {}
    return {
      active: {
        id: run.id,
        startedAt: run.startedAt,
        owned: run.owner === owner,
        status,
      },
      last: rows[0] ?? null,
    };
  }
  async advance(owner, id, step) {
    const run = this.active;
    if (!run || run.id !== id || run.owner !== owner)
      throw fault("Run belongs to another session or ended", 403);
    const status = JSON.parse(
      await readFile(join(run.dir, "status.json"), "utf8"),
    );
    if (
      !["submit", "restart", "rebroadcast", "reconcile"].includes(step) ||
      status.next !== step
    )
      throw fault("Checkpoint changed", 409);
    await writeFile(join(run.dir, "allow-" + step), "");
  }
  close() {
    if (this.active?.pid) {
      try {
        process.kill(-this.active.pid, "SIGTERM");
      } catch {}
    }
  }
}
