// `next/link` for tests (vitest.config.mts): a plain <a>, since the app's shim needs the window's router.
import type { AnchorHTMLAttributes, Ref } from "react";
import type { Href } from "../renderer/router";

export default function Link({ href, ref, ...rest }: Omit<AnchorHTMLAttributes<HTMLAnchorElement>, "href"> & {
  href: Href; replace?: boolean; scroll?: boolean; prefetch?: boolean | null; ref?: Ref<HTMLAnchorElement>;
}) {
  const { replace, scroll, prefetch, ...attrs } = rest;
  void replace; void scroll; void prefetch;
  const to = typeof href === "string" ? href : (href.pathname ?? "");
  return <a ref={ref} href={to} {...attrs} />;
}
