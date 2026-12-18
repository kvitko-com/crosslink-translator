import type { FastifyInstance } from "fastify";
export function health(app: FastifyInstance, check: () => Promise<unknown>) {
  app.get("/api/v1/health/live", async () => ({ ok: true }));
  app.get("/api/v1/health/ready", async (_, reply) => {
    try {
      await check();
      return { ok: true };
    } catch {
      return reply.status(503).send({ ok: false });
    }
  });
}
