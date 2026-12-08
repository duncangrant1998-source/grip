"use client";

/**
 * Just the confirm() dialog wrapped in its own client component. Its onClick
 * is a real function value, and a function value can't be handed down as a
 * prop from a Server Component (pricing/page.tsx) into a Client Component
 * (ActionForm) — React serializes that whole subtree, and functions don't
 * survive serialization. Isolating it here, inside a module that itself
 * starts with "use client", keeps the handler on the client side from the
 * start instead of crossing that boundary.
 */
export function DeleteTierButton({ tierName }: { tierName: string }) {
  return (
    <button
      className="capitalize text-xs font-medium text-red-700 hover:underline"
      onClick={(e) => {
        if (!confirm(`Delete the "${tierName}" pricing tier? Any line using it keeps its price but loses the tier.`)) {
          e.preventDefault();
        }
      }}
    >
      Delete tier
    </button>
  );
}
