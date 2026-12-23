import React, { useEffect, useState } from "react";
import { Check, Copy } from "lucide-react";
import { api } from "../api";
import type { McpInfoResponse, UserProfile } from "../types";

interface McpViewProps {
  token: string;
  user: UserProfile;
}

export function McpView({ token, user }: McpViewProps) {
  const [info, setInfo] = useState<McpInfoResponse | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [evalToken, setEvalToken] = useState<string | null>(null);
  const [minting, setMinting] = useState(false);

  useEffect(() => {
    api
      .mcpInfo()
      .then(setInfo)
      .catch(() => setInfo(null));
  }, []);

  const mcpUrl = `${window.location.origin}/mcp`;
  const activeBearer = evalToken ?? token;

  const clientConfig = JSON.stringify(
    {
      mcpServers: {
        twiggy: {
          url: mcpUrl,
          headers: {
            Authorization: `Bearer ${activeBearer}`,
          },
        },
      },
    },
    null,
    2
  );

  async function copy(key: string, value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 1800);
    } catch {
      // Ignore clipboard failures in restricted iframes
    }
  }

  async function handleMintEvalToken() {
    setMinting(true);
    try {
      const res = await api.evalToken({
        diet: user.diet,
        allergens: user.allergens,
        city: user.city,
        budget: user.budget,
      });
      setEvalToken(res.token);
    } finally {
      setMinting(false);
    }
  }

  return (
    <section className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-[#1A1A18]">
          Twiggy MCP server
        </h1>
        <p className="mt-1 text-sm text-[#5C5C57]">
          Connect Claude Desktop, Cursor, or MCP Inspector over Streamable HTTP
          using a per-user bearer token.
        </p>
      </div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <div className="space-y-4 rounded-xl border border-[#1A1A18]/10 bg-[#FFFFFF] p-5">
          <div>
            <h2 className="text-sm font-semibold text-[#1A1A18]">
              Endpoint &amp; auth
            </h2>
            <p className="mt-0.5 text-xs text-[#5C5C57]">
              {info?.transport ?? "Streamable HTTP (stateless POST)"}
            </p>
          </div>

          <div className="flex items-center justify-between gap-2 rounded-lg bg-[#F3F2EE] px-3 py-2">
            <code className="truncate font-mono text-xs text-[#1A1A18]">
              {mcpUrl}
            </code>
            <button
              type="button"
              onClick={() => void copy("url", mcpUrl)}
              className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-[#C2410C]"
            >
              {copiedKey === "url" ? (
                <>
                  <Check className="h-3.5 w-3.5" /> Copied
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" /> Copy
                </>
              )}
            </button>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-[#5C5C57]">
                Client configuration snippet
              </span>
              <button
                type="button"
                onClick={() => void copy("config", clientConfig)}
                className="inline-flex items-center gap-1 text-xs font-medium text-[#C2410C]"
              >
                {copiedKey === "config" ? (
                  <>
                    <Check className="h-3.5 w-3.5" /> Copied
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" /> Copy JSON
                  </>
                )}
              </button>
            </div>
            <pre className="overflow-x-auto rounded-lg bg-[#1A1A18] p-3.5 font-mono text-[11px] leading-relaxed text-[#F3F2EE]">
              {clientConfig}
            </pre>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#1A1A18]/8 pt-3">
            <p className="text-xs text-[#5C5C57]">
              Need a fresh isolated eval token matching your current profile?
            </p>
            <button
              type="button"
              disabled={minting}
              onClick={() => void handleMintEvalToken()}
              className="rounded-lg border border-[#1A1A18]/15 px-3 py-1.5 text-xs font-medium text-[#1A1A18] hover:bg-[#F3F2EE] disabled:opacity-50"
            >
              {minting ? "Generating…" : "Generate eval token"}
            </button>
          </div>
        </div>

        <div className="rounded-xl border border-[#1A1A18]/10 bg-[#FFFFFF] p-5">
          <h2 className="text-sm font-semibold text-[#1A1A18]">
            Registered tools ({info?.tools.length ?? 8})
          </h2>
          <p className="mt-0.5 text-xs text-[#5C5C57]">
            Same schemas and code-level guardrails used by Genie and external
            MCP clients.
          </p>

          <ul className="mt-4 divide-y divide-[#1A1A18]/8">
            {(info?.tools ?? []).map((tool) => (
              <li key={tool.name} className="py-3 first:pt-0 last:pb-0">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <span className="font-mono text-xs font-semibold text-[#1A1A18]">
                    {tool.name}
                  </span>
                  <span className="font-mono text-[11px] text-[#73736D]">
                    {tool.inputs.length > 0
                      ? tool.inputs.join(", ")
                      : "no arguments"}
                  </span>
                </div>
                <p className="mt-1 text-xs text-[#5C5C57]">{tool.description}</p>
                <p className="mt-1 text-xs text-[#9A3412]">{tool.guardrail}</p>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </section>
  );
}
