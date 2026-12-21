"use client";
import { useActionState, useState } from "react";
import { apiRegister, apiSignIn } from "./workspace-actions";

const initialState = { error: "" };

export default function AuthPanel() {
  const [mode, setMode] = useState<"login" | "register">("login");
  const [loginState, loginAction, loginPending] = useActionState(apiSignIn, initialState);
  const [regState, regAction, regPending] = useActionState(apiRegister, initialState);

  const error = mode === "login" ? loginState.error : regState.error;
  const pending = mode === "login" ? loginPending : regPending;

  return (
    <section className="panel grid gap-4 w-full max-w-md">
      <div className="flex gap-2">
        <button
          type="button"
          className={mode === "login" ? "primary grow" : "grow"}
          onClick={() => setMode("login")}
        >
          Sign in
        </button>
        <button
          type="button"
          className={mode === "register" ? "primary grow" : "grow"}
          onClick={() => setMode("register")}
        >
          Create org
        </button>
      </div>

      {mode === "login" ? (
        <form action={loginAction} className="grid gap-3">
          <label>
            Organization (Tenant UUID)
            <input name="tenant" required placeholder="00000000-0000-4000-8000-000000000001" />
          </label>
          <label>
            Email
            <input name="email" type="email" required autoComplete="email" />
          </label>
          <label>
            Password
            <input name="password" type="password" required minLength={12} autoComplete="current-password" />
          </label>
          <button className="primary" disabled={pending}>
            {pending ? "Signing in…" : "Sign in to API"}
          </button>
        </form>
      ) : (
        <form action={regAction} className="grid gap-3">
          <label>
            Organization name
            <input name="name" required maxLength={120} placeholder="Northstar Studio" />
          </label>
          <label>
            Email
            <input name="email" type="email" required autoComplete="email" />
          </label>
          <label>
            Password (12+ characters)
            <input name="password" type="password" required minLength={12} autoComplete="new-password" />
          </label>
          <button className="primary" disabled={pending}>
            {pending ? "Creating…" : "Create organization"}
          </button>
        </form>
      )}

      {error && (
        <p role="alert" className="text-red-700 text-sm">
          {error}
        </p>
      )}
    </section>
  );
}
