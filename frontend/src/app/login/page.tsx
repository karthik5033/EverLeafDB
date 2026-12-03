"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Trees, ArrowRight, User, ShieldCheck } from "lucide-react";
import { SYSTEM_USERS } from "@/lib/auth-rbac";

const AUTHORITY_USERS = SYSTEM_USERS.filter((u) => u.role !== "citizen_reporter");
const CITIZEN_USER = SYSTEM_USERS.find((u) => u.role === "citizen_reporter")!;

export default function LoginPage() {
  const router = useRouter();
  const [portal, setPortal] = useState<"citizen" | "authority">("citizen");

  // Citizen state
  const [citizenName, setCitizenName] = useState("");
  const [citizenEmail, setCitizenEmail] = useState("");

  // Authority state
  const [selectedAuthorityId, setSelectedAuthorityId] = useState(
    AUTHORITY_USERS[0]?.user_id || ""
  );
  const [passcode, setPasscode] = useState("everleaf2026");

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleCitizenSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch("/api/auth/session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          portal: "citizen",
          user_id: CITIZEN_USER.user_id,
          name: citizenName,
          email: citizenEmail,
        }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || "Unable to start citizen session.");
      }
      router.push("/report");
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Sign-in failed.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleAuthoritySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch("/api/auth/session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          portal: "authority",
          user_id: selectedAuthorityId,
          passcode,
        }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || "Unable to authenticate authority account.");
      }
      router.push("/analytics");
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Sign-in failed.");
    } finally {
      setSubmitting(false);
    }
  };

  const selectedAuthority = AUTHORITY_USERS.find(
    (u) => u.user_id === selectedAuthorityId
  );

  return (
    <div className="min-h-screen bg-transparent flex flex-col font-sans text-slate-900 relative overflow-hidden">
      {/* Minimal Floating Top Bar */}
      <header className="relative z-10 h-16 px-5 sm:px-8 flex items-center justify-between max-w-6xl w-full mx-auto">
        <Link
          href="/"
          className="flex items-center gap-2 hover:opacity-80 transition-opacity"
        >
          <div className="w-6 h-6 rounded-md bg-[#84cc16] text-slate-950 flex items-center justify-center">
            <Trees className="w-3.5 h-3.5" />
          </div>
          <span className="font-mono font-semibold text-sm tracking-tight text-slate-950">
            everleafdb
          </span>
        </Link>

        <Link
          href="/"
          className="inline-flex items-center justify-center rounded-full bg-white/95 hover:bg-white px-4 py-2 text-xs font-medium text-slate-900 border border-black/5 transition-colors"
        >
          Back to home
        </Link>
      </header>

      {/* Centered Login Card */}
      <main className="relative z-10 flex-1 flex items-center justify-center px-4 py-10">
        <div className="w-full max-w-md">
          <div className="text-center mb-6">
            <h1 className="font-serif text-4xl sm:text-[44px] leading-tight tracking-tight text-[#14171a]">
              Sign in to <span className="italic">EverLeafDB</span>
            </h1>
            <p className="mt-2 text-xs sm:text-sm text-[#4a5568]">
              Choose your portal to continue to an independent workspace.
            </p>
          </div>

          <div className="rounded-2xl border border-white/80 bg-white/98 shadow-[0_24px_70px_-20px_rgba(15,23,42,0.16)] p-6 sm:p-7">
            {/* Portal Switcher */}
            <div className="grid grid-cols-2 gap-1.5 rounded-xl bg-[#f5f5f3] p-1 border border-border mb-6">
              <button
                type="button"
                onClick={() => {
                  setPortal("citizen");
                  setError(null);
                }}
                className={`flex items-center justify-center gap-2 rounded-lg py-2 text-xs font-medium transition-colors ${
                  portal === "citizen"
                    ? "bg-white text-slate-950 border border-border"
                    : "text-slate-600 hover:text-slate-950"
                }`}
              >
                <User className="w-3.5 h-3.5" />
                Citizen Portal
              </button>
              <button
                type="button"
                onClick={() => {
                  setPortal("authority");
                  setError(null);
                }}
                className={`flex items-center justify-center gap-2 rounded-lg py-2 text-xs font-medium transition-colors ${
                  portal === "authority"
                    ? "bg-white text-slate-950 border border-border"
                    : "text-slate-600 hover:text-slate-950"
                }`}
              >
                <ShieldCheck className="w-3.5 h-3.5" />
                Authority &amp; Admin
              </button>
            </div>

            {error && (
              <div className="mb-4 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                {error}
              </div>
            )}

            {portal === "citizen" ? (
              <form onSubmit={handleCitizenSubmit} className="space-y-4">
                <p className="text-xs text-slate-500 leading-relaxed">
                  For residents and community stewards. Report hazardous trees or
                  track existing municipal submissions.
                </p>

                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-slate-700">
                    Your Name
                  </label>
                  <input
                    type="text"
                    value={citizenName}
                    onChange={(e) => setCitizenName(e.target.value)}
                    placeholder="Ananya Sen"
                    className="w-full rounded-lg border border-border bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-1 focus:ring-slate-900"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-slate-700">
                    Email Address
                  </label>
                  <input
                    type="email"
                    value={citizenEmail}
                    onChange={(e) => setCitizenEmail(e.target.value)}
                    placeholder="resident@example.com"
                    className="w-full rounded-lg border border-border bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-1 focus:ring-slate-900"
                  />
                </div>

                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full inline-flex items-center justify-center gap-2 rounded-full bg-[#1e3a42] hover:bg-[#162d33] text-white py-2.5 px-4 text-xs font-medium transition-colors disabled:opacity-50"
                >
                  {submitting ? "Opening Portal..." : "Continue to Citizen Portal"}
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </form>
            ) : (
              <form onSubmit={handleAuthoritySubmit} className="space-y-4">
                <p className="text-xs text-slate-500 leading-relaxed">
                  For municipal foresters, supervisors, inspectors, and system
                  administrators.
                </p>

                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-slate-700">
                    Authority Account
                  </label>
                  <select
                    value={selectedAuthorityId}
                    onChange={(e) => setSelectedAuthorityId(e.target.value)}
                    className="w-full rounded-lg border border-border bg-white px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-1 focus:ring-slate-900"
                  >
                    {AUTHORITY_USERS.map((u) => (
                      <option key={u.user_id} value={u.user_id}>
                        {u.name} ({u.role.replace("_", " ")})
                      </option>
                    ))}
                  </select>
                </div>

                {selectedAuthority && (
                  <div className="rounded-lg border border-border bg-[#fbfbfa] px-3 py-2.5 text-xs text-slate-600 space-y-0.5">
                    <div className="font-medium text-slate-900">
                      {selectedAuthority.title}
                    </div>
                    <div className="font-mono text-[11px] text-slate-500">
                      {selectedAuthority.email} ·{" "}
                      {selectedAuthority.assigned_ward_name}
                    </div>
                  </div>
                )}

                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-slate-700">
                    Passcode
                  </label>
                  <input
                    type="password"
                    value={passcode}
                    onChange={(e) => setPasscode(e.target.value)}
                    placeholder="everleaf2026"
                    className="w-full rounded-lg border border-border bg-white px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-1 focus:ring-slate-900"
                  />
                  <p className="text-[11px] text-slate-400">
                    Demo passcode: <span className="font-mono text-slate-600">everleaf2026</span>
                  </p>
                </div>

                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full inline-flex items-center justify-center gap-2 rounded-full bg-[#1e3a42] hover:bg-[#162d33] text-white py-2.5 px-4 text-xs font-medium transition-colors disabled:opacity-50"
                >
                  {submitting
                    ? "Signing in..."
                    : "Enter Authority & Admin Console"}
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </form>
            )}
          </div>
        </div>
      </main>
    </div>
  );
}
