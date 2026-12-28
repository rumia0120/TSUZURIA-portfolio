import type { ReactNode } from "react";
import { useLayoutEffect, useRef } from "react";

// The first screen keeps the focus and the position that the browser gave it.
let firstScreen = true;

type ScreenHeadingProps = {
  // Goes into the tab title and the browser history, so it never holds the name of a group or a person.
  name: string;
  id?: string;
  children?: ReactNode;
};

// The diary screens share one page, so the tab title, the focus and the position have to be moved by hand.
export function ScreenHeading({ name, id, children = name }: ScreenHeadingProps) {
  const heading = useRef<HTMLHeadingElement>(null);
  const shownName = useRef("");

  // Every other screen starts at the top, before it is painted. After this, a list goes back to the card that was open.
  useLayoutEffect(() => {
    // In development, React runs this twice. The second time must not undo the way back.
    const isNew = shownName.current !== name;
    shownName.current = name;
    if (isNew && !firstScreen) {
      window.scrollTo(0, 0);
      heading.current?.focus({ preventScroll: true });
    }
    firstScreen = false;

    const title = `${name} | TSUZURIA`;
    document.title = title;
    // On the first screen, Next.js writes the name of the app over it a moment later.
    const observer = new MutationObserver(() => { if (document.title === "TSUZURIA") document.title = title; });
    observer.observe(document.head, { childList: true, subtree: true, characterData: true });
    return () => observer.disconnect();
  }, [name]);

  return <h1 id={id} ref={heading} tabIndex={-1}>{children}</h1>;
}
