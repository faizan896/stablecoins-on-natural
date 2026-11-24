import { createServer, type IncomingMessage } from "node:http";
import { createHash, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { RailAdapter } from "./adapter.js";
import { Fault, instruction, requireThat, ref } from "./domain.js";

async function body(req: IncomingMessage) {
  requireThat(
    req.headers["content-type"]?.split(";")[0] === "application/json",
    "json_required",
    415,
  );
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    requireThat(size <= 8192, "payload_too_large", 413);
    chunks.push(chunk);
  }
  try {
    // Modern JSON.parse exposes the original numeric token. Reject sub-cent fractions
    // that binary floating point would otherwise round to a valid-looking integer.
    return JSON.parse(
      Buffer.concat(chunks).toString(),
      (key, value, ctx?: { source?: string }) => {
        if (key === "amount" && !/^[1-9][0-9]{0,15}$/.test(ctx?.source ?? ""))
          throw new Error();
        return value;
      },
    );
  } catch {
    throw new Fault("invalid_json_or_amount", 400);
  }
}
const hash = (value: string) => createHash("sha256").update(value).digest();
export function api(adapter: RailAdapter, agent: string, operator: string) {
  requireThat(
    agent.length >= 32 && operator.length >= 32 && agent !== operator,
    "distinct_credentials_required",
  );
  return createServer(async (req, res) => {
    const send = (code: number, data: unknown) => {
      res.writeHead(code, {
        "content-type": "application/json",
        "cache-control": "no-store",
      });
      res.end(JSON.stringify(data));
    };
    try {
      if (req.method === "GET" && req.url === "/health")
        return send(200, { mode: adapter.chain.mode });
      const provided = hash(req.headers.authorization ?? "");
      const isAgent = timingSafeEqual(provided, hash("Bearer " + agent));
      const isOperator = timingSafeEqual(provided, hash("Bearer " + operator));
      requireThat(isAgent || isOperator, "unauthorized", 401);
      if (req.method === "POST" && adapter.chain.mode === "testnet") {
        requireThat(
          req.headers["x-rail-mode"] === "testnet",
          "testnet_command_opt_in_required",
          403,
        );
      }
      if (req.method === "POST" && req.url === "/prototype/legs") {
        requireThat(isAgent, "agent_required", 403);
        const id = await adapter.create(
          instruction.parse(await body(req)),
          ref.parse(req.headers["x-route-leg"]),
          ref.parse(req.headers["idempotency-key"]),
          ref.parse(req.headers["x-instance-id"]),
        );
        return send(200, await adapter.read(id));
      }
      const path = req.url?.match(
        /^\/prototype\/legs\/([0-9a-f-]{36})(?:\/(approve|execute|reconcile|rebroadcast|cancel))?$/,
      );
      requireThat(path, "unknown_route", 404);
      const id = z.string().uuid().parse(path[1]);
      if (req.method === "GET" && !path[2])
        return send(200, await adapter.read(id));
      requireThat(req.method === "POST" && path[2], "unknown_route", 404);
      requireThat(isOperator, "operator_required", 403);
      if (path[2] === "approve") {
        const approval = z
          .object({ approvalRef: z.string().regex(/^[a-f0-9]{64}$/) })
          .strict()
          .parse(await body(req));
        await adapter.approve(id, approval.approvalRef);
      } else {
        requireThat(
          !req.headers["transfer-encoding"] &&
            Number(req.headers["content-length"] ?? 0) === 0,
          "unexpected_body",
          400,
        );
        if (path[2] === "execute") await adapter.execute(id);
        if (path[2] === "cancel") await adapter.cancel(id);
        if (path[2] === "rebroadcast") await adapter.rebroadcast(id);
        if (path[2] === "reconcile") await adapter.reconcile(id);
      }
      send(200, await adapter.read(id));
    } catch (e) {
      if (e instanceof z.ZodError)
        return send(400, { error: "invalid_request" });
      if (e instanceof Fault) return send(e.status, { error: e.code });
      // Provider errors may contain RPC credentials, signed bytes or user input.
      send(503, { error: "dependency_unavailable" });
    }
  });
}
