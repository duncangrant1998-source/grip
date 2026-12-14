"use client";

import { startTransition, useActionState, useEffect, useRef, useState } from "react";
import type { ActionState } from "@/lib/action";

type Action = (prev: ActionState, form: FormData) => Promise<ActionState>;

/**
 * A form bound to a server action that shows the action's error inline, dims itself
 * while submitting, and clears itself after a success.
 *
 * It deliberately does NOT use <form action={...}>. React 19 resets every uncontrolled
 * field after such an action finishes — even when the action came back with a
 * validation error — so one mistyped field would wipe everything the person had typed.
 * Submitting through a transition instead keeps the fields until we decide to clear them.
 */
export function ActionForm({
  action,
  children,
  className,
  keepAfterSuccess = false,
  id,
  prepare,
}: {
  action: Action;
  children: React.ReactNode;
  className?: string;
  keepAfterSuccess?: boolean;
  /** Lets a button elsewhere on the page submit this form. */
  id?: string;
  /** Changes the data in the browser before it is sent. A thrown Error's message is shown in the form. */
  prepare?: (data: FormData) => Promise<FormData>;
}) {
  const [state, dispatch, pending] = useActionState(action, {} as ActionState);
  const ref = useRef<HTMLFormElement>(null);
  const [preparing, setPreparing] = useState(false);
  const [prepareError, setPrepareError] = useState<string>();
  const busy = pending || preparing;
  const error = prepareError ?? state.error;

  useEffect(() => {
    if (state.ok && !keepAfterSuccess) ref.current?.reset();
  }, [state.ok, state.nonce, keepAfterSuccess]);

  // With the button elsewhere on the page, the error may be scrolled out of sight.
  useEffect(() => {
    if (id && state.error) ref.current?.querySelector('[role="alert"]')?.scrollIntoView({ block: "center" });
  }, [id, state]);

  return (
    <form
      ref={ref}
      id={id}
      onSubmit={(e) => {
        e.preventDefault();
        if (busy) return;
        const form = e.currentTarget;
        // Include the clicked submit button's name/value, as a native submit would.
        let data: FormData;
        try {
          data = new FormData(form, (e.nativeEvent as SubmitEvent).submitter);
        } catch {
          data = new FormData(form);
        }
        setPrepareError(undefined);
        if (!prepare) {
          startTransition(() => dispatch(data));
          return;
        }
        setPreparing(true);
        prepare(data)
          .then((ready) => startTransition(() => dispatch(ready)))
          .catch((err: Error) => setPrepareError(err.message))
          .finally(() => setPreparing(false));
      }}
      aria-busy={busy}
      className={`${className ?? ""} ${busy ? "pointer-events-none opacity-60" : ""}`}
    >
      {children}
      {error && (
        <p role="alert" className="mt-2 w-full rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">
          {error}
        </p>
      )}
    </form>
  );
}
