import { createFileRoute, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useState } from "react";
import ChemSearch from "@/components/ChemSearch";
import { getAccess, login, logout } from "@/lib/gate.functions";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "Chem Search — Search import records across spreadsheets" },
      { name: "description", content: "Upload Excel files and instantly search chemical import records by GD number, item, importer, supplier and more." },
      { property: "og:title", content: "Chem Search" },
      { property: "og:description", content: "Upload Excel files and instantly search chemical import records." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  loader: () => getAccess(),
  component: Page,
});

function Page() {
  const { status } = Route.useLoaderData();
  if (status === "locked") return <Login />;
  if (status === "blocked") return <Blocked />;
  return <ChemSearch />;
}

function Login() {
  const router = useRouter();
  const doLogin = useServerFn(login);
  const checkAccess = useServerFn(getAccess);
  const [error, setError] = useState<"incorrect" | "session" | "network" | null>(null);
  const [busy, setBusy] = useState(false);
  const [embedded, setEmbedded] = useState(false);

  useEffect(() => {
    try {
      setEmbedded(window.self !== window.top);
    } catch {
      setEmbedded(true);
    }
  }, []);

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <form
        className="w-full max-w-sm rounded-xl border border-border bg-card p-8"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setError(null);
          const password = new FormData(e.currentTarget).get("password") as string;
          try {
            const result = await doLogin({ data: { password } });
            if (!result.ok) {
              setError("incorrect");
              return;
            }

            const access = await checkAccess();
            if (access.status === "locked") {
              setError("session");
              return;
            }

            if (result.admin) await router.navigate({ to: "/admin" });
            else await router.invalidate();
          } catch {
            setError("network");
          } finally {
            setBusy(false);
          }
        }}
      >
        <h1 className="text-xl font-semibold text-foreground">ChemSearch</h1>
        <p className="mt-1 text-sm text-muted-foreground">Enter your access password</p>
        <input
          name="password"
          type="password"
          autoFocus
          className="mt-6 w-full rounded-md border border-border bg-input px-3 py-2 text-foreground outline-none focus:ring-2 focus:ring-ring"
        />
        {error === "incorrect" && <p role="alert" className="mt-2 text-sm text-destructive">Incorrect password</p>}
        {error === "session" && (
          <p role="alert" className="mt-2 text-sm text-destructive">
            Your password was accepted, but sign-in was not saved. If this page is inside another app, open Chem Search directly in your browser and sign in there.
          </p>
        )}
        {error === "network" && (
          <p role="alert" className="mt-2 text-sm text-destructive">
            Sign-in could not be completed. Check your connection and try again.
          </p>
        )}
        {embedded && (
          <p className="mt-3 text-sm text-muted-foreground">
            Sign-in may not stay active inside this preview. <a href="/" target="_blank" rel="noopener noreferrer" className="text-primary underline">Open Chem Search directly</a>.
          </p>
        )}
        <button
          disabled={busy}
          className="mt-4 w-full rounded-md bg-primary px-4 py-2 font-medium text-primary-foreground disabled:opacity-60"
        >
          {busy ? "Checking…" : "Enter"}
        </button>
      </form>
    </div>
  );
}

function Blocked() {
  const router = useRouter();
  const doLogout = useServerFn(logout);
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-background/95 px-4 backdrop-blur">
      <div role="alertdialog" aria-modal="true" className="w-full max-w-md rounded-xl border border-destructive/50 bg-card p-8 text-center">
        <h2 className="text-2xl font-semibold text-foreground">Subscription expired</h2>
        <p className="mt-3 text-muted-foreground">
          Please renew your subscription to continue using ChemSearch.
        </p>
        <button
          onClick={async () => {
            await doLogout();
            router.invalidate();
          }}
          className="mt-6 text-sm text-muted-foreground underline"
        >
          Use a different password
        </button>
      </div>
    </div>
  );
}
