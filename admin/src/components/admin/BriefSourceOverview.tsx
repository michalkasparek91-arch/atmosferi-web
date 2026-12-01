import { useMemo, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { briefOverview } from "@/lib/briefOverview.mjs";

type Lead = {
  created_at: string; sales_stage: string; mode: string; source: string;
  guide_origin: string | null; pricing_package: string | null;
  language: string | null; won_amount_eur: number | null; selected_needs: string[] | null; discovery_source: string | null;
};
type Period = "30" | "90" | "all";
type Row = { key: string; label: string; submissions: number; proposals: number; won: number; valuedWins: number; wonCents: number };
const eur = (amount: number) => new Intl.NumberFormat("cs-CZ", {
  style: "currency", currency: "EUR", maximumFractionDigits: 2
}).format(amount);

function GroupTable({ title, rows }: { title: string; rows: Row[] }) {
  return (
    <Card className="rounded-xl shadow-none">
      <CardHeader className="pb-1"><CardTitle className="text-base">{title}</CardTitle></CardHeader>
      <CardContent className="overflow-x-auto">
        <table className="w-full text-sm text-left">
          <thead><tr className="border-b text-xs text-muted-foreground">
            <th scope="col" className="py-2 font-medium">Skupina</th>
            <th scope="col" className="py-2 text-right font-medium">Poptávky</th>
            <th scope="col" className="py-2 text-right font-medium">Nabídky</th>
            <th scope="col" className="py-2 text-right font-medium">Získané</th>
          </tr></thead>
          <tbody>{rows.map(row => (
            <tr key={row.key} className="border-b last:border-b-0">
              <th scope="row" className="py-3 pr-2 font-medium">{row.label}</th>
              <td className="py-3 text-right tabular-nums">{row.submissions}</td>
              <td className="py-3 text-right tabular-nums">{row.proposals}</td>
              <td className="py-3 text-right tabular-nums">{row.won}</td>
            </tr>
          ))}</tbody>
        </table>
      </CardContent>
    </Card>
  );
}

export function BriefSourceOverview({ briefs }: { briefs: Lead[] }) {
  const [period, setPeriod] = useState<Period>("30");
  const groups = useMemo(() => briefOverview(briefs,period),[briefs,period]);
  const assigned = groups.route.filter((r: Row) => r.key !== "unassigned")
    .reduce((sum: number,r: Row) => sum+r.submissions,0);
  const knownWins = groups.route.reduce((sum: number,r: Row) => sum+r.valuedWins,0);
  const wonCents = groups.route.reduce((sum: number,r: Row) => sum+r.wonCents,0);
  return (
    <section className="space-y-3" aria-labelledby="brief-source-heading">
      <div className="flex items-start sm:items-center justify-between flex-wrap gap-3">
        <div>
          <h2 id="brief-source-heading" className="text-xl font-semibold">Cesty ke skutečným poptávkám</h2>
          <p className="text-sm text-muted-foreground">Jen odeslané formuláře; testy a spam se nepočítají.</p>
        </div>
        <div className="flex gap-1 border rounded-full p-1" role="group" aria-label="Období poptávek">
          {([["30","30 dní"],["90","90 dní"],["all","Vše"]] as const).map(([key,label])=>(
            <button key={key} type="button" aria-pressed={period===key}
              className={period===key ? "rounded-full px-3 py-1.5 text-xs bg-foreground text-background" : "rounded-full px-3 py-1.5 text-xs hover:bg-muted"}
              onClick={()=>setPeriod(key)}>{label}</button>
          ))}
        </div>
      </div>
      <div className="grid gap-3 md:grid-cols-3">
        <Card className="rounded-xl shadow-none"><CardContent className="p-5">
          <p className="text-xs text-muted-foreground">Poptávky v období</p>
          <p className="text-2xl font-semibold mt-2">{groups.submissions}</p>
        </CardContent></Card>
        <Card className="rounded-xl shadow-none"><CardContent className="p-5">
          <p className="text-xs text-muted-foreground">S doloženou cestou přes průvodce či ceník</p>
          <p className="text-2xl font-semibold mt-2">{assigned} / {groups.submissions}</p>
        </CardContent></Card>
        <Card className="rounded-xl shadow-none"><CardContent className="p-5">
          <p className="text-xs text-muted-foreground">Potvrzená hodnota získaných zakázek</p>
          <p className="text-2xl font-semibold mt-2">{knownWins ? eur(wonCents / 100) : "Nezadáno"}</p>
          <p className="text-xs text-muted-foreground mt-1">EUR bez DPH, jen ručně zadané částky.</p>
        </CardContent></Card>
      </div>
      <div className="grid gap-3 lg:grid-cols-2">
        <GroupTable title="Podle služby" rows={groups.service} />
        <GroupTable title="Podle zachycené cesty" rows={groups.route} />
        <GroupTable title="Podle jazyka" rows={groups.language} />
        <GroupTable title="Jak nás klient našel (vlastní odpověď)" rows={groups.discovery} />
      </div>
      <p className="text-xs text-muted-foreground">
        Zachycená cesta znamená předaný kód z průvodce nebo ceníku.
        Není důkazem organické návštěvy z Googlu ani úplným atribučním modelem.
        Zdroj podle vlastní odpovědi klienta je nepovinný a není měřením návštěvnosti ani potvrzením doporučení AI. Starší formuláře mohly zdroj vynechávat. Souhrn vychází z nejnovějších maximálně 300 záznamů.
      </p>
    </section>
  );
}
