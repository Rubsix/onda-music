"use client";

import { lazy, Suspense, type ComponentType } from "react";

/** Code splitting compartido por Next.js y el shell Android (sin runtime Next). */
export default function lazyView<P extends object>(
  load: () => Promise<{ default: ComponentType<P> }>,
  options?: { loading?: ComponentType },
): ComponentType<P> {
  const Component = lazy(load);
  const Loading = options?.loading;
  return function LazyView(props: P) {
    return <Suspense fallback={Loading ? <Loading /> : null}><Component {...props} /></Suspense>;
  };
}
