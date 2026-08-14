import type { Metadata } from "next";
import { Fish } from "lucide-react";
import { LoginForm } from "@/components/login-form";

export const metadata: Metadata = { title: "Sign in" };

export default function LoginPage() {
  return (
    <main className="login-page">
      <section className="login-brand" aria-label="GeoFishingAssociacion">
        <div className="brand-mark brand-mark--large">
          <Fish size={27} aria-hidden="true" />
        </div>
        <div>
          <p className="eyebrow">GeoFishingAssociacion</p>
          <h1>Keep the community in good hands.</h1>
          <p className="login-intro">
            Review new members and manage account access from one calm, focused
            workspace.
          </p>
        </div>
        <p className="login-footnote">Administrator access only</p>
      </section>
      <section className="login-panel">
        <LoginForm />
      </section>
    </main>
  );
}
