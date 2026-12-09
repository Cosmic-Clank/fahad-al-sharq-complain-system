"use client"

import * as React from "react"
import { useNavRouter } from "@/lib/use-nav-router"

import { cn } from "@/lib/utils"

/**
 * Clicks on these inside a row belong to the control, never to the row.
 * Add data-no-row-nav to any other element that needs the same.
 */
const INTERACTIVE =
  'a,button,input,select,textarea,label,summary,option,[contenteditable="true"],[data-no-row-nav],' +
  '[role="button"],[role="checkbox"],[role="radio"],[role="switch"],[role="menuitem"],[role="menuitemcheckbox"],' +
  '[role="menuitemradio"],[role="combobox"],[role="option"],[role="tab"],[role="link"],[role="dialog"],[role="menu"]'

/** True when the event came from a control (or something inside one) that sits in the row. */
export function isFromInteractive(row: Element, target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false
  // Portalled dialogs and menus bubble React events to the row but are not DOM descendants of it.
  if (!row.contains(target)) return true
  const hit = target.closest(INTERACTIVE)
  return hit !== null && hit !== row && row.contains(hit)
}

type Nav = { push: (href: string) => void }

/**
 * Shared click rule for a clickable row, also used by react-data-table rows.
 * Plain click goes to href; Ctrl/Cmd/Shift/middle click opens a new tab.
 */
export function navigateFromRowEvent(
  router: Nav,
  href: string,
  e: { button: number; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean; currentTarget: EventTarget | null; target: EventTarget | null; defaultPrevented?: boolean }
) {
  if (e.defaultPrevented) return
  const row = e.currentTarget
  if (row instanceof Element && isFromInteractive(row, e.target)) return
  // Dragging to select text inside a row is not a click on the row.
  if (typeof window !== "undefined" && window.getSelection()?.toString()) return
  if (e.button === 1 || e.ctrlKey || e.metaKey || e.shiftKey) {
    window.open(href, "_blank", "noopener")
    return
  }
  if (e.button === 0) {
    if (row instanceof HTMLElement) markRowOpening(row)
    router.push(href)
  }
}

/** Dims the clicked row (see [data-row-opening] in globals.css) until the next page replaces it; cleared after 30 s in case it never does. */
function markRowOpening(row: HTMLElement) {
  row.setAttribute("data-row-opening", "")
  window.setTimeout(() => row.removeAttribute("data-row-opening"), 30_000)
}

type LinkRowProps = React.ComponentProps<"tr"> & {
  /** Where the row leads. Leave undefined for a row with no destination: it then stays a plain row. */
  href?: string | null
}

/**
 * A table row that is a link as a whole. Keep a real <a> in the first cell (keyboard, screen readers,
 * "open in new tab" menu); this makes the rest of the row follow it.
 */
function LinkRow({ href, className, onClick, onAuxClick, onMouseDown, onKeyDown, ...props }: LinkRowProps) {
  const router = useNavRouter()
  if (!href) {
    return (
      <tr
        data-slot="table-row"
        className={cn("hover:bg-muted/50 data-[state=selected]:bg-muted border-b transition-colors", className)}
        onClick={onClick}
        onAuxClick={onAuxClick}
        onMouseDown={onMouseDown}
        onKeyDown={onKeyDown}
        {...props}
      />
    )
  }
  return (
    <tr
      data-slot="table-row"
      data-row-link=""
      tabIndex={-1}
      className={cn(
        "hover:bg-muted/50 data-[state=selected]:bg-muted border-b transition-colors cursor-pointer focus-visible:outline-none focus-visible:bg-muted/60",
        className
      )}
      onClick={(e) => {
        onClick?.(e)
        navigateFromRowEvent(router, href, e)
      }}
      onAuxClick={(e) => {
        onAuxClick?.(e)
        if (e.button === 1) navigateFromRowEvent(router, href, e)
      }}
      onMouseDown={(e) => {
        onMouseDown?.(e)
        // Stops the browser's middle-click autoscroll so a middle click can open the new tab.
        if (e.button === 1 && !isFromInteractive(e.currentTarget, e.target)) e.preventDefault()
      }}
      onKeyDown={(e) => {
        onKeyDown?.(e)
        // Enter on the focused row itself (the link in the first cell handles its own Enter).
        if (e.key === "Enter" && e.target === e.currentTarget) {
          if (e.ctrlKey || e.metaKey) window.open(href, "_blank", "noopener")
          else router.push(href)
        }
      }}
      {...props}
    />
  )
}

/**
 * Wraps a react-data-table-component. The library only reports a row click when the click lands on the
 * bare cell container, so a click on a badge or text inside a custom cell does nothing. This listens on
 * the wrapper instead and follows the library's `row-<keyField>` ids, with the same click rules as LinkRow.
 * Use it without the table's own onRowClicked.
 */
function DataTableRowNav({ hrefForRow, children, className }: { hrefForRow: (rowId: string) => string | null; children: React.ReactNode; className?: string }) {
  const router = useNavRouter()
  const rowOf = (target: EventTarget | null): { row: Element; href: string } | null => {
    if (!(target instanceof Element)) return null
    const row = target.closest('[role="row"][id^="row-"]')
    if (!row) return null
    const href = hrefForRow(row.id.slice(4))
    return href ? { row, href } : null
  }
  return (
    <div
      className={className}
      onClick={(e) => {
        const hit = rowOf(e.target)
        if (hit) navigateFromRowEvent(router, hit.href, { ...e, currentTarget: hit.row, target: e.target, defaultPrevented: e.defaultPrevented, button: e.button })
      }}
      onAuxClick={(e) => {
        if (e.button !== 1) return
        const hit = rowOf(e.target)
        if (hit) navigateFromRowEvent(router, hit.href, { ...e, currentTarget: hit.row, target: e.target, defaultPrevented: e.defaultPrevented, button: e.button })
      }}
      onMouseDown={(e) => {
        if (e.button === 1 && rowOf(e.target)) e.preventDefault()
      }}
    >
      {children}
    </div>
  )
}

export { LinkRow, DataTableRowNav }
