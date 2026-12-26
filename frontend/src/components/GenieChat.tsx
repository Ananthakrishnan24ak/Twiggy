import React, { useEffect, useRef, useState } from "react";
import { ChevronDown, ChevronRight, RotateCcw, Send } from "lucide-react";
import { api, streamGenieChat } from "../api";
import type {
  CartView,
  ChatMessage,
  OrderRecord,
  ToolTrace,
  UserProfile,
} from "../types";

interface GenieChatProps {
  token: string;
  user: UserProfile;
  onCartUpdated: (cart: CartView) => void;
  onOrderUpdated: (order: OrderRecord) => void;
}

interface MealSuggestionSet {
  label: string;
  heading: string;
  prompts: string[];
}

function getMealSuggestions(hour: number, budget: number): MealSuggestionSet {
  const snackCap = Math.min(budget, 200);
  const mealCap = Math.min(budget, 300);
  const dinnerCap = Math.min(budget, 350);

  if (hour >= 5 && hour < 11) {
    return {
      label: "Breakfast suggestions",
      heading: "Good morning! Ready for breakfast?",
      prompts: [
        `South Indian breakfast like idli or dosa under ₹${snackCap}`,
        "Light, quick breakfast that arrives in 25 minutes",
        `Healthy morning meal under ₹${mealCap}`,
        "Suggest something warm and filling for breakfast",
      ],
    };
  }

  if (hour >= 11 && hour < 16) {
    return {
      label: "Lunch suggestions",
      heading: "Good afternoon! What's for lunch?",
      prompts: [
        `Filling biryani or meals under ₹${mealCap}`,
        "Something spicy for lunch that arrives in 30 minutes",
        "Suggest a good thali or rice bowl matching my diet",
        `Quick office lunch combo under ₹${dinnerCap}`,
      ],
    };
  }

  if (hour >= 16 && hour < 19) {
    return {
      label: "Evening snack suggestions",
      heading: "Good evening! Craving a snack?",
      prompts: [
        `Hot evening snacks or chaat under ₹${snackCap}`,
        "Quick tea-time bites arriving in 25 minutes",
        "Suggest light crispy starters before dinner",
        `Something spicy and small under ₹${mealCap}`,
      ],
    };
  }

  if (hour >= 19 && hour < 23) {
    return {
      label: "Dinner suggestions",
      heading: "Good evening! Ready for dinner?",
      prompts: [
        `Comforting dinner under ₹${dinnerCap}`,
        "Spicy biryani or curry arriving in 35 minutes",
        "Something nice for dinner matching my diet",
        "Suggest a hearty dinner combo for two",
      ],
    };
  }

  return {
    label: "Late-night suggestions",
    heading: "Late-night cravings? Genie's got you.",
    prompts: [
      `Open-now biryani under ₹${mealCap}`,
      "Quick comfort food arriving in 30 minutes",
      "Suggest a light late-night meal matching my diet",
      `Spicy midnight bite under ₹${snackCap}`,
    ],
  };
}

function ToolTraceRow({ trace }: { trace: ToolTrace }) {
  const [open, setOpen] = useState(false);

  return (
    <div className="rounded-lg border border-[#1A1A18]/10 bg-[#FAFAF8]">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs hover:bg-[#F3F2EE]/70 transition-colors"
      >
        <div className="flex min-w-0 items-center gap-2">
          {open ? (
            <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[#5C5C57]" />
          ) : (
            <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[#5C5C57]" />
          )}
          <span className="font-mono font-medium text-[#1A1A18]">
            {trace.name}
          </span>
          <span
            className={`truncate ${
              trace.ok ? "text-[#5C5C57]" : "font-medium text-red-700"
            }`}
          >
            {trace.summary}
          </span>
        </div>
        <span className="shrink-0 font-mono text-[11px] text-[#73736D] tabular-nums">
          {trace.ok ? "ok" : "blocked"} · {trace.durationMs}ms
        </span>
      </button>

      {open && (
        <div className="space-y-2 border-t border-[#1A1A18]/8 px-3 py-2 font-mono text-[11px] text-[#1A1A18]">
          <div>
            <div className="text-[#73736D]">Arguments</div>
            <pre className="mt-0.5 overflow-x-auto whitespace-pre-wrap rounded bg-[#F3F2EE] p-2">
              {JSON.stringify(trace.args, null, 2)}
            </pre>
          </div>
          {trace.resultPreview !== undefined && (
            <div>
              <div className="text-[#73736D]">Result</div>
              <pre className="mt-0.5 max-h-48 overflow-auto whitespace-pre-wrap rounded bg-[#F3F2EE] p-2">
                {JSON.stringify(trace.resultPreview, null, 2)}
              </pre>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export function GenieChat({
  token,
  user,
  onCartUpdated,
  onOrderUpdated,
}: GenieChatProps) {
  const [sessionId, setSessionId] = useState(() => crypto.randomUUID());
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [streaming, setStreaming] = useState(false);
  const [localHour, setLocalHour] = useState(() => new Date().getHours());
  const bottomRef = useRef<HTMLDivElement>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    const timer = window.setInterval(() => {
      setLocalHour(new Date().getHours());
    }, 60_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  useEffect(() => {
    return () => abortRef.current?.abort();
  }, []);

  const mealSuggestions = getMealSuggestions(localHour, user.budget);

  async function handleSend(textRaw?: string) {
    const text = (textRaw ?? input).trim();
    if (!text || streaming) return;

    setInput("");
    const userMsgId = crypto.randomUUID();
    const assistantMsgId = crypto.randomUUID();

    setMessages((prev) => [
      ...prev,
      { id: userMsgId, role: "user", text, traces: [] },
      {
        id: assistantMsgId,
        role: "assistant",
        text: "",
        traces: [],
        pendingTool: null,
      },
    ]);

    setStreaming(true);
    const controller = new AbortController();
    abortRef.current = controller;

    try {
      await streamGenieChat(
        token,
        { message: text, sessionId, localHour: new Date().getHours() },
        (event) => {
          if (event.type === "tool_call") {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantMsgId ? { ...m, pendingTool: event.name } : m
              )
            );
          } else if (event.type === "tool_result") {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantMsgId
                  ? {
                      ...m,
                      pendingTool: null,
                      traces: [...m.traces, event.trace],
                    }
                  : m
              )
            );
          } else if (event.type === "cart_updated") {
            onCartUpdated(event.cart);
          } else if (event.type === "order_updated") {
            onOrderUpdated(event.order);
          } else if (event.type === "token") {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantMsgId
                  ? { ...m, text: m.text + event.text }
                  : m
              )
            );
          } else if (event.type === "error") {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantMsgId
                  ? { ...m, pendingTool: null, error: event.message }
                  : m
              )
            );
          } else if (event.type === "done") {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantMsgId
                  ? {
                      ...m,
                      pendingTool: null,
                      text: m.text || event.text,
                    }
                  : m
              )
            );
          }
        },
        controller.signal
      );
    } catch (err) {
      if (!controller.signal.aborted) {
        const message =
          err instanceof Error ? err.message : "Could not reach Genie.";
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantMsgId
              ? { ...m, pendingTool: null, error: message }
              : m
          )
        );
      }
    } finally {
      setStreaming(false);
    }
  }

  async function handleReset() {
    abortRef.current?.abort();
    await api.clearAgentSession(token, sessionId).catch(() => {});
    setSessionId(crypto.randomUUID());
    setMessages([]);
    setStreaming(false);
  }

  return (
    <section className="flex h-full min-h-[540px] flex-col rounded-xl border border-[#1A1A18]/10 bg-[#FFFFFF]">
      <div className="flex items-center justify-between border-b border-[#1A1A18]/8 px-5 py-4">
        <div>
          <h1 className="text-base font-semibold text-[#1A1A18]">Genie</h1>
          <p className="text-xs text-[#5C5C57]">
            {user.city} · {user.diet}
            {user.allergens.length > 0
              ? ` · avoids ${user.allergens.join(", ")}`
              : ""}
            {" · "}₹{user.budget} default budget
          </p>
        </div>
        {messages.length > 0 && (
          <button
            type="button"
            onClick={() => void handleReset()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#1A1A18]/12 px-2.5 py-1.5 text-xs font-medium text-[#5C5C57] hover:bg-[#F3F2EE] hover:text-[#1A1A18] transition-colors"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            New chat
          </button>
        )}
      </div>

      <div className="flex-1 space-y-5 overflow-y-auto px-5 py-5">
        {messages.length === 0 ? (
          <div className="mx-auto max-w-xl py-8">
            <p className="text-xs font-medium uppercase tracking-wide text-[#C2410C]">
              {mealSuggestions.label}
            </p>
            <h2 className="mt-1.5 text-2xl font-semibold tracking-tight text-[#1A1A18] [text-wrap:balance]">
              {mealSuggestions.heading}
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-[#5C5C57]">
              Every search, cart edit, and order automatically enforces your
              diet, allergen safety rules, and order confirmation before
              placing.
            </p>
            <div className="mt-6 grid grid-cols-1 gap-2 sm:grid-cols-2">
              {mealSuggestions.prompts.map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  onClick={() => void handleSend(prompt)}
                  className="rounded-lg border border-[#1A1A18]/10 bg-[#FAFAF8] px-3.5 py-2.5 text-left text-xs text-[#1A1A18] hover:border-[#C2410C]/40 hover:bg-[#FFFFFF] transition-colors"
                >
                  {prompt}
                </button>
              ))}
            </div>
          </div>
        ) : (
          messages.map((msg) => (
            <div
              key={msg.id}
              className={`flex flex-col ${
                msg.role === "user" ? "items-end" : "items-start"
              }`}
            >
              {msg.role === "user" ? (
                <div className="max-w-[82%] rounded-xl bg-[#1A1A18] px-4 py-2.5 text-sm text-white">
                  {msg.text}
                </div>
              ) : (
                <div className="w-full max-w-[92%] space-y-2">
                  {msg.traces.length > 0 && (
                    <div className="space-y-1.5">
                      {msg.traces.map((trace, idx) => (
                        <ToolTraceRow key={`${msg.id}-${idx}`} trace={trace} />
                      ))}
                    </div>
                  )}

                  {msg.pendingTool && (
                    <div className="text-xs text-[#5C5C57]">
                      Calling <span className="font-mono">{msg.pendingTool}</span>…
                    </div>
                  )}

                  {msg.error && (
                    <div
                      role="alert"
                      className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-800"
                    >
                      {msg.error}
                    </div>
                  )}

                  {msg.text && (
                    <div className="whitespace-pre-wrap text-sm leading-relaxed text-[#1A1A18]">
                      {msg.text}
                    </div>
                  )}

                  {!msg.text && !msg.error && !msg.pendingTool && streaming && (
                    <p className="text-xs text-[#73736D]">Thinking…</p>
                  )}
                </div>
              )}
            </div>
          ))
        )}
        <div ref={bottomRef} />
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          void handleSend();
        }}
        className="flex items-center gap-2 border-t border-[#1A1A18]/8 px-4 py-3"
      >
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          disabled={streaming}
          placeholder="Ask Genie — e.g. make it two, swap for something milder, yes place it"
          className="flex-1 rounded-lg border border-[#1A1A18]/12 bg-[#FAFAF8] px-3.5 py-2.5 text-sm text-[#1A1A18] placeholder:text-[#73736D] focus:border-[#C2410C] focus:outline-none disabled:opacity-60"
        />
        <button
          type="submit"
          disabled={streaming || !input.trim()}
          aria-label="Send message"
          className="inline-flex h-10 items-center gap-1.5 rounded-lg bg-[#C2410C] px-4 text-sm font-medium text-white hover:bg-[#9A3412] disabled:opacity-45 transition-colors"
        >
          <Send className="h-4 w-4" />
          Send
        </button>
      </form>
    </section>
  );
}
