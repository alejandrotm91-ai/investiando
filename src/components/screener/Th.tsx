import React from "react";
import { ArrowDown, ArrowUp } from "lucide-react";

/** Cabecera de columna que ordena la tabla. */
export default function Th({ id, sort, onSort, children, title, num, on, className }: { id: string; sort: { id: string; dir: 1 | -1 }; onSort: (id: string) => void; children: React.ReactNode; title?: string; num?: boolean; on?: boolean; className?: string; key?: React.Key }) {
  const me = sort.id === id;
  return (
    <th scope="col" className={[num && "sc-num", className].filter(Boolean).join(" ") || undefined} data-on={on || undefined} aria-sort={me ? (sort.dir === 1 ? "ascending" : "descending") : undefined}>
      <button type="button" title={title} data-me={me || undefined} onClick={() => onSort(id)}>{children}{me && (sort.dir === 1 ? <ArrowUp size={12} strokeWidth={2.6} /> : <ArrowDown size={12} strokeWidth={2.6} />)}</button>
    </th>
  );
}
