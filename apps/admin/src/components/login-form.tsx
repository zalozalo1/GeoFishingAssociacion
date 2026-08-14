"use client";

import { FormEvent, useState } from "react";
import { ArrowRight, LoaderCircle, LockKeyhole } from "lucide-react";
import { useRouter } from "next/navigation";

export function LoginForm() {
  const router = useRouter();
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setLoading(true);
    const form = new FormData(event.currentTarget);

    try {
      const response = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          email: form.get("email"),
          password: form.get("password"),
        }),
      });
      const body = (await response.json().catch(() => ({}))) as {
        detail?: string;
      };
      if (!response.ok) throw new Error(body.detail ?? "Unable to sign in");
      router.replace("/dashboard");
      router.refresh();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Unable to sign in");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="login-card">
      <div className="login-card__icon">
        <LockKeyhole size={20} aria-hidden="true" />
      </div>
      <p className="eyebrow">Welcome back</p>
      <h2>Sign in to admin</h2>
      <p className="muted">Use your administrator account to continue.</p>
      <form onSubmit={submit} className="form-stack">
        <label>
          Email address
          <input name="email" type="email" autoComplete="email" required />
        </label>
        <label>
          Password
          <input
            name="password"
            type="password"
            autoComplete="current-password"
            required
          />
        </label>
        {error ? (
          <div className="alert alert--error" role="alert">
            {error}
          </div>
        ) : null}
        <button
          className="button button--primary button--wide"
          disabled={loading}
          type="submit"
        >
          {loading ? (
            <LoaderCircle className="spin" size={19} />
          ) : (
            <>
              Sign in <ArrowRight size={18} />
            </>
          )}
        </button>
      </form>
      <p className="form-help">
        Having trouble? Contact the system owner to verify your access.
      </p>
    </div>
  );
}
