import express from "express";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { SSEServerTransport } from "@modelcontextprotocol/sdk/server/sse.js";
import { z } from "zod";

const RESEND_API_KEY = process.env.RESEND_API_KEY;
const MCP_SECRET = process.env.MCP_SECRET;
const DEFAULT_FROM = process.env.DEFAULT_FROM || "briefing@thomassmith.site";
const PORT = process.env.PORT || 3000;

if (!RESEND_API_KEY) { console.error("RESEND_API_KEY niet ingesteld"); process.exit(1); }

const app = express();
app.use(express.json());

const transports = new Map();

function isAuthorized(req) {
  if (!MCP_SECRET) return true;
  return req.headers.authorization === `Bearer ${MCP_SECRET}`;
}

function buildServer() {
  const server = new McpServer({ name: "resend-email", version: "1.0.0" });

  server.tool("send_email", "Verstuur een HTML e-mail via Resend", {
    to: z.string().email().describe("Ontvanger"),
    subject: z.string().describe("Onderwerp"),
    html: z.string().describe("HTML inhoud"),
    text: z.string().optional().describe("Platte tekst (optioneel)"),
    from: z.string().email().optional().describe("Afzender (optioneel)"),
  }, async ({ to, subject, html, text, from }) => {
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${RESEND_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from: from ?? DEFAULT_FROM, to: [to], subject, html, ...(text && { text }) }),
    });
    const data = await response.json();
    if (!response.ok) return { content: [{ type: "text", text: `Fout: ${data?.message ?? JSON.stringify(data)}` }], isError: true };
    return { content: [{ type: "text", text: `Verstuurd! ID: ${data.id}` }] };
  });

  return server;
}

app.get("/sse", async (req, res) => {
  if (!isAuthorized(req)) { res.status(401).json({ error: "Unauthorized" }); return; }
  const transport = new SSEServerTransport("/messages", res);
  const server = buildServer();
  transports.set(transport.sessionId, transport);
  res.on("close", () => transports.delete(transport.sessionId));
  await server.connect(transport);
});

app.post("/messages", async (req, res) => {
  if (!isAuthorized(req)) { res.status(401).json({ error: "Unauthorized" }); return; }
  const transport = transports.get(req.query.sessionId);
  if (!transport) { res.status(404).json({ error: "Sessie niet gevonden" }); return; }
  await transport.handlePostMessage(req, res, req.body);
});

app.get("/health", (_req, res) => res.json({ status: "ok" }));

app.listen(PORT, () => console.log(`Resend MCP draait op poort ${PORT}`));
