"use client"

import { ArrowDown, ArrowUp, ArrowUpDown } from "lucide-react"
import { cn } from "@/lib/utils"

export type SortDirection = "asc" | "desc"

export interface SortState<K extends string = string> {
  key: K
  direction: SortDirection
}

/**
 * Toggles sorting for a column key.
 * When switching to a new column, starts with `defaultDirection` (e.g. "desc" for dates/metrics, "asc" for names).
 */
export function toggleSortState<K extends string>(
  current: SortState<K> | null,
  key: K,
  defaultDirection: SortDirection = "desc"
): SortState<K> {
  if (current && current.key === key) {
    return {
      key,
      direction: current.direction === "asc" ? "desc" : "asc",
    }
  }
  return { key, direction: defaultDirection }
}

interface SortableHeaderProps<K extends string> {
  label: string
  sortKey: K
  activeSort: SortState<K> | null
  onSort: (key: K, defaultDirection?: SortDirection) => void
  defaultDirection?: SortDirection
  align?: "left" | "center" | "right"
  className?: string
  buttonClassName?: string
}

export function SortableHeader<K extends string>({
  label,
  sortKey,
  activeSort,
  onSort,
  defaultDirection = "desc",
  align = "left",
  className,
  buttonClassName,
}: SortableHeaderProps<K>) {
  const isActive = activeSort?.key === sortKey
  const direction = isActive ? activeSort.direction : null

  return (
    <th
      aria-sort={
        direction === "asc"
          ? "ascending"
          : direction === "desc"
            ? "descending"
            : "none"
      }
      className={cn(
        align === "right"
          ? "text-right"
          : align === "center"
            ? "text-center"
            : "text-left",
        className
      )}
    >
      <button
        type="button"
        onClick={() => onSort(sortKey, defaultDirection)}
        className={cn(
          "group inline-flex cursor-pointer select-none items-center gap-1 uppercase transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-primary/50 rounded",
          align === "right" && "flex-row-reverse",
          align === "center" && "justify-center",
          isActive ? "text-foreground" : "text-muted-foreground",
          buttonClassName
        )}
      >
        <span>{label}</span>
        {direction === "asc" ? (
          <ArrowUp className="h-3 w-3 shrink-0 text-primary" />
        ) : direction === "desc" ? (
          <ArrowDown className="h-3 w-3 shrink-0 text-primary" />
        ) : (
          <ArrowUpDown className="h-3 w-3 shrink-0 opacity-35 transition-opacity group-hover:opacity-80" />
        )}
      </button>
    </th>
  )
}
