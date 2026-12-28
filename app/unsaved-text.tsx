import Link from "next/link";
import { useRouter } from "next/navigation";
import type { ComponentProps, ReactNode } from "react";
import { createContext, useContext, useEffect, useState } from "react";
import { ConfirmDialog } from "./confirm-dialog";

// "kept": this browser holds a copy of the unsaved text. "at-risk": it could not store one.
export type Unsaved = "kept" | "at-risk" | null;

type UnsavedText = {
  unsaved: Unsaved;
  setUnsaved: (unsaved: Unsaved) => void;
  askBeforeLeaving: (href: string) => void;
};

const UnsavedTextContext = createContext<UnsavedText>({
  unsaved: null,
  setUnsaved: () => {},
  askBeforeLeaving: () => {},
});

export function useUnsavedText(): Unsaved {
  return useContext(UnsavedTextContext).unsaved;
}

export function UnsavedTextProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const [unsaved, setUnsaved] = useState<Unsaved>(null);
  const [destination, setDestination] = useState<string>();

  return (
    <UnsavedTextContext value={{ unsaved, setUnsaved, askBeforeLeaving: setDestination }}>
      {children}
      {destination !== undefined && (
        <ConfirmDialog
          danger={unsaved === "at-risk"}
          title="保存していない文章があります"
          cancelLabel="書き続ける"
          confirmLabel={unsaved === "at-risk" ? "保存せずに離れる" : "このまま離れる"}
          onConfirm={() => router.push(destination)}
          onClose={() => setDestination(undefined)}
        >
          {unsaved === "at-risk"
            ? <p>この端末には控えを残せませんでした。このまま離れると、保存していない文章は消えます。</p>
            : <p>書いた文章はこの端末に残り、次に開いたときに戻せます。日がたつと消えることがあるので、あとで続きを書くときや、ほかの端末で書くときは、先に下書きを保存してください。</p>}
        </ConfirmDialog>
      )}
    </UnsavedTextContext>
  );
}

// The browser's own back button cannot be stopped. The copy in this browser covers that case.
export function useUnsavedTextGuard(unsaved: Unsaved) {
  const { setUnsaved } = useContext(UnsavedTextContext);

  useEffect(() => {
    setUnsaved(unsaved);
    return () => setUnsaved(null);
  }, [unsaved, setUnsaved]);

  useEffect(() => {
    if (!unsaved) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [unsaved]);
}

type GuardedLinkProps = Omit<ComponentProps<typeof Link>, "href" | "onNavigate"> & { href: string };

export function GuardedLink({ href, ...props }: GuardedLinkProps) {
  const { unsaved, askBeforeLeaving } = useContext(UnsavedTextContext);
  return (
    <Link
      {...props}
      href={href}
      onNavigate={(event) => {
        if (!unsaved) return;
        event.preventDefault();
        askBeforeLeaving(href);
      }}
    />
  );
}
