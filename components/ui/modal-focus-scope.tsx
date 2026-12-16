"use client"

import * as React from "react"
import { FocusScope } from "@radix-ui/react-focus-scope"
import { Slot } from "@radix-ui/react-slot"

type ModalFocusScopeProps = {
  /** The dialog panel. It must be a single element that accepts a ref. */
  children: React.ReactElement
  /** Plain-English name read out by screen readers, e.g. "New task". */
  label?: string
  /** Use "alertdialog" for confirmations that need an answer. */
  role?: "dialog" | "alertdialog"
  /** Called when Escape is pressed inside the dialog. Leave out if the dialog already closes on Escape. */
  onEscape?: () => void
  /** Where focus goes on close when the control that opened the dialog is gone, e.g. a menu item or an earlier dialog. */
  returnFocusTo?: React.RefObject<HTMLElement | null>
}

/**
 * Keeps keyboard focus inside a hand-built dialog while it is open, moves focus
 * to the first control on open, and puts focus back on whatever opened it when
 * the dialog goes away. Wrap the dialog panel; mount it only while the dialog
 * is open. Dialogs built on `components/ui/dialog` already do this.
 */
export function ModalFocusScope({
  children,
  label,
  role = "dialog",
  onEscape,
  returnFocusTo,
}: ModalFocusScopeProps) {
  const opener = React.useRef<HTMLElement | null>(null)

  React.useInsertionEffect(() => {
    // React's autoFocus runs before Radix's mount effect can capture the opener.
    const active = document.activeElement
    if (active instanceof HTMLElement && active !== document.body) opener.current = active
  }, [])

  return (
    <FocusScope
      asChild
      trapped
      loop
      onUnmountAutoFocus={(event) => {
        const target = opener.current?.isConnected ? opener.current : returnFocusTo?.current
        if (!target?.isConnected) return
        event.preventDefault()
        target.focus({ preventScroll: true })
      }}
    >
      <Slot
        role={role}
        aria-modal="true"
        aria-label={label}
        tabIndex={-1}
        className="outline-none"
        onKeyDown={(event: React.KeyboardEvent) => {
          if (event.key !== "Escape" || !onEscape || event.defaultPrevented) return
          if (event.target instanceof Element && event.target.closest('[aria-modal="true"]') !== event.currentTarget) return
          event.stopPropagation()
          onEscape()
        }}
      >
        {children}
      </Slot>
    </FocusScope>
  )
}
