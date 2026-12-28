import { useLayoutEffect, useMemo, useRef } from "react";

/** One stable portal container per edited task. Moving a row between lanes
 * moves this node rather than remounting its schedule editor or losing input. */
export function useInlineTaskEditorHost(taskId: string | null) {
  return useMemo(() => taskId ? document.createElement("div") : null, [taskId]);
}

export function InlineTaskEditorMount({ host }: { host: HTMLDivElement }) {
  const slot = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const node = slot.current;
    if (!node) return;
    node.appendChild(host);
    return () => { if (host.parentElement === node) host.remove(); };
  }, [host]);
  return <div ref={slot} className="inline-task-editor-mount" data-inline-task-editor-mount="true" />;
}
