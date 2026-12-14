import { requireSession } from "@/lib/auth";
import { getTheme } from "@/lib/theme";
import { card, navActive } from "@/components/ui";
import { setTheme } from "./actions";

const OPTIONS = [
  { value: "light", label: "Light Mode", detail: "Bright background, dark text." },
  { value: "dark", label: "Dark Mode", detail: "Dark background, easier on the eyes." },
] as const;

export default async function SettingsPage() {
  await requireSession();
  const theme = await getTheme();

  return (
    <div className="max-w-xl space-y-4">
      <h1 className="text-2xl font-bold">Settings</h1>

      <section className={`${card} p-5`}>
        <h2 className="font-semibold">Appearance</h2>
        <p className="mt-1 text-sm text-steel">Applies to this device. Printed pages are always light.</p>

        <form action={setTheme} className="mt-4 grid gap-3 sm:grid-cols-2">
          {OPTIONS.map((option) => (
            <button
              key={option.value}
              name="theme"
              value={option.value}
              aria-pressed={theme === option.value}
              className={`rounded-md border px-3.5 py-3 text-left text-sm transition ${
                theme === option.value ? `border-shop ${navActive}` : "border-slate-300 hover:bg-slate-50"
              }`}
            >
              <span className="block font-semibold">{option.label}</span>
              <span className="mt-0.5 block text-steel">{option.detail}</span>
            </button>
          ))}
        </form>
      </section>
    </div>
  );
}
