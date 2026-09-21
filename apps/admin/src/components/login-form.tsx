"use client";

import { FormEvent, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  KeyRound,
  LoaderCircle,
  LockKeyhole,
  Mail,
} from "lucide-react";
import { useRouter } from "next/navigation";

type RecoveryStep = "login" | "request" | "reset";

async function postJson(path: string, body: unknown) {
  const response = await fetch(path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const payload = (await response.json().catch(() => ({}))) as {
    detail?: string;
    message?: string;
  };
  if (!response.ok) throw new Error(payload.detail ?? "Request failed");
  return payload;
}

export function LoginForm() {
  const router = useRouter();
  const [step, setStep] = useState<RecoveryStep>("login");
  const [email, setEmail] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [loading, setLoading] = useState(false);

  function changeStep(next: RecoveryStep) {
    setStep(next);
    setError("");
    setNotice("");
  }

  async function submitLogin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setNotice("");
    setLoading(true);
    const form = new FormData(event.currentTarget);
    const address = String(form.get("email") ?? "").trim().toLowerCase();
    setEmail(address);

    try {
      await postJson("/api/auth/login", {
        email: address,
        password: form.get("password"),
      });
      router.replace("/dashboard");
      router.refresh();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Unable to sign in");
    } finally {
      setLoading(false);
    }
  }

  async function requestReset(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setNotice("");
    setLoading(true);
    const form = new FormData(event.currentTarget);
    const address = String(form.get("email") ?? "").trim().toLowerCase();

    try {
      await postJson("/api/auth/request-password-reset", { email: address });
      setEmail(address);
      setStep("reset");
      setNotice(
        "If an account exists for that address, a six-digit reset code is on its way.",
      );
    } catch (reason) {
      setError(
        reason instanceof Error ? reason.message : "Unable to send a reset code",
      );
    } finally {
      setLoading(false);
    }
  }

  async function submitReset(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setLoading(true);
    const form = new FormData(event.currentTarget);
    const password = String(form.get("new_password") ?? "");
    if (password !== form.get("confirm_password")) {
      setError("Passwords do not match.");
      setLoading(false);
      return;
    }

    try {
      await postJson("/api/auth/reset-password", {
        email,
        code: form.get("code"),
        new_password: password,
      });
      setStep("login");
      setNotice("Password updated. Sign in with your new password.");
    } catch (reason) {
      setError(
        reason instanceof Error ? reason.message : "Unable to update the password",
      );
    } finally {
      setLoading(false);
    }
  }

  const icon = step === "login" ? <LockKeyhole size={20} aria-hidden="true" />
    : step === "request" ? <Mail size={20} aria-hidden="true" />
      : <KeyRound size={20} aria-hidden="true" />;

  return (
    <div className="login-card">
      <div className="login-card__icon">{icon}</div>
      <p className="eyebrow">
        {step === "login" ? "Welcome back" : "Account recovery"}
      </p>
      <h2>
        {step === "login"
          ? "Sign in to admin"
          : step === "request"
            ? "Forgot your password?"
            : "Reset your password"}
      </h2>
      <p className="muted">
        {step === "login"
          ? "Use your administrator account to continue."
          : step === "request"
            ? "Enter your email and we’ll send a six-digit reset code."
            : "Enter the code from your email and choose a new password."}
      </p>

      {step === "login" ? (
        <form onSubmit={submitLogin} className="form-stack">
          <label>
            Email address
            <input
              name="email"
              type="email"
              autoComplete="email"
              defaultValue={email}
              required
            />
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
          <button className="text-button" type="button" onClick={() => changeStep("request")}>
            Forgot password?
          </button>
          <FormMessage error={error} notice={notice} />
          <SubmitButton loading={loading} title="Sign in" />
        </form>
      ) : step === "request" ? (
        <form onSubmit={requestReset} className="form-stack">
          <label>
            Email address
            <input
              name="email"
              type="email"
              autoComplete="email"
              defaultValue={email}
              required
            />
          </label>
          <FormMessage error={error} notice={notice} />
          <SubmitButton loading={loading} title="Send reset code" />
          <BackButton onClick={() => changeStep("login")} />
        </form>
      ) : (
        <form onSubmit={submitReset} className="form-stack">
          <label>
            Email address
            <input value={email} type="email" autoComplete="email" readOnly />
          </label>
          <label>
            Six-digit reset code
            <input
              name="code"
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              minLength={6}
              maxLength={6}
              pattern="[0-9]{6}"
              required
            />
          </label>
          <label>
            New password
            <input
              name="new_password"
              type="password"
              autoComplete="new-password"
              minLength={10}
              maxLength={128}
              required
            />
          </label>
          <label>
            Confirm new password
            <input
              name="confirm_password"
              type="password"
              autoComplete="new-password"
              minLength={10}
              maxLength={128}
              required
            />
          </label>
          <FormMessage error={error} notice={notice} />
          <SubmitButton loading={loading} title="Update password" />
          <BackButton onClick={() => changeStep("login")} />
        </form>
      )}

      <p className="form-help">
        Having trouble? Contact the system owner to verify your access.
      </p>
    </div>
  );
}

function FormMessage({ error, notice }: { error: string; notice: string }) {
  if (error) return <div className="alert alert--error" role="alert">{error}</div>;
  if (notice) return <div className="alert alert--success" role="status">{notice}</div>;
  return null;
}

function SubmitButton({ loading, title }: { loading: boolean; title: string }) {
  return (
    <button className="button button--primary button--wide" disabled={loading} type="submit">
      {loading ? <LoaderCircle className="spin" size={19} /> : <>{title} <ArrowRight size={18} /></>}
    </button>
  );
}

function BackButton({ onClick }: { onClick: () => void }) {
  return (
    <button className="text-button text-button--back" type="button" onClick={onClick}>
      <ArrowLeft size={15} /> Back to sign in
    </button>
  );
}
