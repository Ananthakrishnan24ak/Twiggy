import React, { useEffect, useRef, useState } from "react";
import { api } from "../api";

const ENV_GOOGLE_CLIENT_ID = (
  import.meta.env.VITE_GOOGLE_CLIENT_ID ?? ""
).trim();

interface GoogleSignInButtonProps {
  isDark?: boolean;
  disabled?: boolean;
  onCredential: (credential: string) => void;
}

export function GoogleSignInButton({
  isDark = false,
  disabled = false,
  onCredential,
}: GoogleSignInButtonProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const onCredentialRef = useRef(onCredential);
  onCredentialRef.current = onCredential;

  const [clientId, setClientId] = useState<string | null>(
    ENV_GOOGLE_CLIENT_ID || null
  );
  const [checkedServer, setCheckedServer] = useState(
    Boolean(ENV_GOOGLE_CLIENT_ID)
  );
  const [scriptReady, setScriptReady] = useState(
    () => Boolean(window.google?.accounts?.id)
  );

  // If VITE_GOOGLE_CLIENT_ID wasn't baked in at build time, fetch the public client ID from the backend.
  useEffect(() => {
    if (ENV_GOOGLE_CLIENT_ID) return;
    let active = true;
    api
      .googleAuthConfig()
      .then((cfg) => {
        if (active) setClientId(cfg.enabled ? cfg.clientId : null);
      })
      .catch(() => {
        if (active) setClientId(null);
      })
      .finally(() => {
        if (active) setCheckedServer(true);
      });
    return () => {
      active = false;
    };
  }, []);

  // Poll briefly until Google's async GIS script finishes loading.
  useEffect(() => {
    if (!clientId || scriptReady) return;
    let attempts = 0;
    const timer = window.setInterval(() => {
      attempts += 1;
      if (window.google?.accounts?.id) {
        setScriptReady(true);
        window.clearInterval(timer);
      } else if (attempts >= 40) {
        window.clearInterval(timer);
      }
    }, 200);
    return () => window.clearInterval(timer);
  }, [clientId, scriptReady]);

  // Render Google's official button synced with Light/Dark theme.
  useEffect(() => {
    const gis = window.google?.accounts?.id;
    const el = containerRef.current;
    if (!clientId || !scriptReady || !gis || !el) return;

    el.innerHTML = "";
    gis.initialize({
      client_id: clientId,
      callback: (response) => {
        if (response.credential) {
          onCredentialRef.current(response.credential);
        }
      },
      auto_select: false,
      cancel_on_tap_outside: true,
    });

    const width = Math.min(Math.max(el.clientWidth || 320, 220), 400);
    gis.renderButton(el, {
      type: "standard",
      theme: isDark ? "filled_black" : "outline",
      size: "large",
      text: "continue_with",
      shape: "rectangular",
      logo_alignment: "left",
      width,
    });
  }, [clientId, scriptReady, isDark]);

  if (!checkedServer) {
    return null;
  }

  if (!clientId) {
    return (
      <div className="mt-4 rounded-lg border border-ink/10 bg-canvas px-3.5 py-2.5 text-center text-xs text-muted">
        Google Sign-In is ready — add{" "}
        <span className="font-mono text-ink">GOOGLE_CLIENT_ID</span> to your
        environment variables to activate the button.
      </div>
    );
  }

  return (
    <div
      className={`mt-4 flex flex-col items-center ${
        disabled ? "pointer-events-none opacity-50" : ""
      }`}
    >
      <div ref={containerRef} className="flex w-full justify-center min-h-[44px]" />
    </div>
  );
}
