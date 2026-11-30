import { useState } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";

type FinancialBrief = {
  id: string;
  sales_stage: string;
  quoted_amount_eur: number | null;
  won_amount_eur: number | null;
};
type Amounts = { quoted_amount_eur: number | null; won_amount_eur: number | null };

const money = (amount: number) => new Intl.NumberFormat("cs-CZ", {
  style: "currency", currency: "EUR", minimumFractionDigits: 0, maximumFractionDigits: 2
}).format(amount);

// Empty means unknown, not zero. Supports Czech commas and spaces as thousand separators.
export const parseEuroAmount = (raw: string): number | null | "invalid" => {
  const clean = raw.trim().replace(/\s/g, "").replace(",", ".");
  if (!clean) return null;
  if (!/^\d+(?:\.\d{1,2})?$/.test(clean)) return "invalid";
  const amount = Number(clean);
  return Number.isFinite(amount) && amount <= 1000000000 ? amount : "invalid";
};
const cents = (amount: number | null) => Math.round(Number(amount || 0) * 100);

export function BriefFinancialSummary({ briefs }: { briefs: FinancialBrief[] }) {
  // Only proposals in progress and projects explicitly marked won count.
  const proposal = briefs.filter(brief => brief.sales_stage === "proposal");
  const wins = briefs.filter(brief => brief.sales_stage === "won");
  const knownProposals = proposal.filter(brief => brief.quoted_amount_eur !== null);
  const knownWins = wins.filter(brief => brief.won_amount_eur !== null);
  const proposalTotal = knownProposals.reduce((sum, brief) => sum + cents(brief.quoted_amount_eur), 0);
  const wonTotal = knownWins.reduce((sum, brief) => sum + cents(brief.won_amount_eur), 0);
  return (
    <div className="grid gap-3 md:grid-cols-2">
      <Card className="rounded-xl shadow-none">
        <CardContent className="p-5">
          <p className="text-xs text-muted-foreground">Hodnota rozjednaných nabídek</p>
          <p className="text-2xl font-semibold mt-2">{knownProposals.length ? money(proposalTotal / 100) : "Nezadáno"}</p>
          <p className="text-xs text-muted-foreground mt-1">Vyplněné částky u {knownProposals.length} z {proposal.length} nabídek. EUR bez DPH.</p>
        </CardContent>
      </Card>
      <Card className="rounded-xl shadow-none">
        <CardContent className="p-5">
          <p className="text-xs text-muted-foreground">Potvrzená hodnota získaných zakázek</p>
          <p className="text-2xl font-semibold mt-2">{knownWins.length ? money(wonTotal / 100) : "Nezadáno"}</p>
          <p className="text-xs text-muted-foreground mt-1">Vyplněné částky u {knownWins.length} z {wins.length} zakázek. EUR bez DPH. Není to přijatá platba.</p>
        </CardContent>
      </Card>
    </div>
  );
}

export function BriefFinancialEditor({ brief, disabled, onSave }: {
  brief: FinancialBrief;
  disabled: boolean;
  onSave: (values: Amounts) => void;
}) {
  const [quoted, setQuoted] = useState(String(brief.quoted_amount_eur ?? ""));
  const [won, setWon] = useState(String(brief.won_amount_eur ?? ""));
  const save = () => {
    const quotedValue = parseEuroAmount(quoted);
    const wonValue = parseEuroAmount(won);
    if (quotedValue === "invalid" || wonValue === "invalid") {
      toast.error("Částky musí být nezáporné, v EUR, s nejvýše dvěma desetinnými místy.");
      return;
    }
    onSave({ quoted_amount_eur: quotedValue, won_amount_eur: wonValue });
  };
  return (
    <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label htmlFor={"quoted-" + brief.id} className="block text-sm font-medium mb-2">Odeslaná nabídka (EUR bez DPH)</label>
          <Input id={"quoted-" + brief.id} type="text" inputMode="decimal" maxLength={24}
            placeholder="např. 2 400,50" value={quoted} disabled={disabled}
            onChange={event => setQuoted(event.target.value)} />
        </div>
        <div>
          <label htmlFor={"won-" + brief.id} className="block text-sm font-medium mb-2">Potvrzená zakázka (EUR bez DPH)</label>
          <Input id={"won-" + brief.id} type="text" inputMode="decimal" maxLength={24}
            placeholder="Až po potvrzení zakázky" value={won} disabled={disabled}
            onChange={event => setWon(event.target.value)} />
        </div>
      </div>
      <Button type="button" size="sm" variant="outline" disabled={disabled} onClick={save}>Uložit částky</Button>
      <p className="text-xs text-muted-foreground">Částky vyplňujete ručně. Neznámá cena zůstává prázdná. Součty zahrnují jen rozjednané nabídky a skutečně získané zakázky.</p>
    </div>
  );
}
