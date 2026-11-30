import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { AdminPageHeader } from "@/components/admin/AdminPageHeader";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "sonner";
import { Inbox, RefreshCw, Mail } from "lucide-react";

type Stage = "new" | "contacted" | "proposal" | "won" | "lost" | "test";
type Brief = {
  id: string; created_at: string; name: string | null; email: string;
  mode: string; summary: string; source: string; status: string;
  sales_stage: Stage; sales_notes: string | null; sales_updated_at: string | null;
  pricing_package: string | null; guide_origin: string | null; language: string | null;
};
const labels: Record<Stage, string> = {
  new: "Nová", contacted: "Kontaktováno", proposal: "Nabídka odeslána",
  won: "Získaná zakázka", lost: "Nezískaná", test: "Test / spam"
};
const stages = Object.keys(labels) as Stage[];
const date = (value: string) => new Intl.DateTimeFormat("cs-CZ", { dateStyle: "medium", timeStyle: "short" }).format(new Date(value));

export default function AdminBriefs() {
  // Generated Supabase TS schema has not yet been refreshed for this private view.
  const client = supabase as any;
  const queryClient = useQueryClient();
  const [filter, setFilter] = useState<Stage | "all">("all");
  const [search, setSearch] = useState("");
  const [expanded, setExpanded] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const briefsQuery = useQuery({
    queryKey: ["atmosferi-project-brief-pipeline"],
    queryFn: async (): Promise<Brief[]> => {
      // security_invoker view respects owner-only RLS and excludes IP hashes.
      const { data, error } = await client.from("atmosferi_brief_pipeline")
        .select("id,created_at,name,email,mode,summary,source,status,sales_stage,sales_notes,sales_updated_at,pricing_package,guide_origin,language")
        .order("created_at", { ascending: false }).limit(300);
      if (error) throw error;
      return (data || []) as Brief[];
    }
  });
  const mutation = useMutation({
    mutationFn: async ({ id, changes }: { id: string; changes: Partial<Pick<Brief, "sales_stage" | "sales_notes">> }) => {
      const { error } = await client.from("project_briefs")
        .update({ ...changes, sales_updated_at: new Date().toISOString() }).eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["atmosferi-project-brief-pipeline"] });
      toast.success("Poptávka aktualizována");
    },
    onError: (error: Error) => toast.error("Uložení selhalo: " + error.message)
  });
  const briefs = briefsQuery.data || [];
  const totals = useMemo(() => ({
    total: briefs.filter(b => b.sales_stage !== "test").length,
    open: briefs.filter(b => b.sales_stage === "new" || b.sales_stage === "contacted").length,
    proposals: briefs.filter(b => b.sales_stage === "proposal").length,
    won: briefs.filter(b => b.sales_stage === "won").length
  }), [briefs]);
  const shown = briefs.filter(b => {
    if (filter !== "all" && b.sales_stage !== filter) return false;
    const q = search.toLocaleLowerCase("cs").trim();
    return !q || [b.name, b.email, b.summary, b.pricing_package, b.guide_origin]
      .some(v => String(v || "").toLocaleLowerCase("cs").includes(q));
  });
  return (
    <div className="space-y-6 max-w-7xl mx-auto">
      <AdminPageHeader icon={Inbox} title="Poptávky" subtitle="Odeslané formuláře, obchodní stav a interní poznámky. Stav e-mailového upozornění zůstává oddělený." />
      <div className="grid gap-3 grid-cols-2 lg:grid-cols-4">
        {([
          ["Záznamy bez testů", totals.total],
          ["Nové a rozpracované", totals.open],
          ["Nabídky odeslané", totals.proposals],
          ["Získané zakázky", totals.won]
        ] as const).map(([label, count]) => (
          <Card key={label} className="rounded-xl shadow-none">
            <CardContent className="p-5">
              <p className="text-xs text-muted-foreground">{label}</p>
              <p className="text-3xl font-semibold mt-2">{count}</p>
            </CardContent>
          </Card>
        ))}
      </div>
      <p className="text-xs text-muted-foreground">Přehled vychází z nejnovějších až 300 poptávek. Zakázku označte jako získanou teprve po potvrzení. Míru konverze návštěvnosti bez spolehlivého měření neodhaduji.</p>
      <div className="flex flex-col sm:flex-row gap-3">
        <Input aria-label="Hledat poptávku" className="sm:max-w-sm" placeholder="Hledat klienta, zakázku nebo zdroj..." value={search} onChange={e => setSearch(e.target.value)} />
        <select aria-label="Obchodní stav" className="h-10 rounded-md border border-input bg-background px-3 text-sm" value={filter} onChange={e => setFilter(e.target.value as Stage | "all")}>
          <option value="all">Všechny stavy</option>
          {stages.map(stage => <option value={stage} key={stage}>{labels[stage]}</option>)}
        </select>
        <Button type="button" variant="outline" disabled={briefsQuery.isFetching} onClick={() => briefsQuery.refetch()}>
          <RefreshCw className="h-4 w-4 mr-2" /> Obnovit
        </Button>
      </div>
      {briefsQuery.isLoading && <p className="text-sm text-muted-foreground">Načítám poptávky...</p>}
      {briefsQuery.isError && <p role="alert" className="text-sm text-destructive">Poptávky nelze načíst: {String((briefsQuery.error as Error)?.message || "Neznámá chyba")}</p>}
      {!briefsQuery.isLoading && !briefsQuery.isError && shown.length === 0 && <p className="text-sm text-muted-foreground">Pro tento filtr nejsou žádné poptávky.</p>}
      <div className="grid gap-3">
        {shown.map(brief => (
          <Card className="rounded-xl shadow-none" key={brief.id}>
            <CardContent className="p-4 sm:p-5 space-y-3">
              <div className="flex flex-wrap gap-3 items-start justify-between">
                <div className="min-w-0">
                  <div className="font-semibold text-lg break-words">{brief.name || "Bez jména"}</div>
                  <a className="text-sm underline break-all" href={"mailto:" + brief.email}>{brief.email}</a>
                  <p className="text-xs text-muted-foreground mt-1">{date(brief.created_at)} · {brief.mode === "viz" ? "Vizualizace" : "Web"} · {brief.source}</p>
                </div>
                <select aria-label={"Stav od " + (brief.name || brief.email)} className="h-10 max-w-full rounded-md border border-input bg-background px-3 text-sm"
                  value={brief.sales_stage} disabled={mutation.isPending}
                  onChange={e => mutation.mutate({ id: brief.id, changes: { sales_stage: e.target.value as Stage } })}>
                  {stages.map(stage => <option value={stage} key={stage}>{labels[stage]}</option>)}
                </select>
              </div>
              <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
                <span>Upozornění: {brief.status === "notified" ? "odesláno" : brief.status === "notification_failed" ? "selhalo" : brief.status}</span>
                {brief.pricing_package && <span>Balíček: {brief.pricing_package}</span>}
                {brief.guide_origin && <span>SEO zdroj: {brief.guide_origin}</span>}
                {brief.language && <span>Jazyk: {brief.language}</span>}
              </div>
              <p className="whitespace-pre-wrap break-words text-sm text-foreground/80">
                {expanded === brief.id ? brief.summary : (brief.summary || "").slice(0, 260) + ((brief.summary || "").length > 260 ? "…" : "")}
              </p>
              <div className="flex gap-2 flex-wrap">
                <Button type="button" size="sm" variant="outline" onClick={() => {
                  setExpanded(v => v === brief.id ? null : brief.id);
                  setDrafts(v => ({ ...v, [brief.id]: v[brief.id] ?? (brief.sales_notes || "") }));
                }}>{expanded === brief.id ? "Skrýt detail" : "Detail a poznámky"}</Button>
                <a className="inline-flex items-center gap-1 h-9 px-3 rounded-md border text-sm hover:bg-muted" href={"mailto:" + brief.email + "?subject=" + encodeURIComponent("Re: Poptávka Atmosferi")}>
                  <Mail className="w-4 h-4" /> Odpovědět
                </a>
              </div>
              {expanded === brief.id && <div className="space-y-3 pt-2 border-t">
                <label className="block text-sm font-medium" htmlFor={"notes-" + brief.id}>Interní poznámka</label>
                <Textarea id={"notes-" + brief.id} rows={3} maxLength={4000} value={drafts[brief.id] ?? (brief.sales_notes || "")}
                  onChange={e => setDrafts(v => ({ ...v, [brief.id]: e.target.value }))} placeholder="Další krok, domluvená cena, termín odpovědi..." />
                <Button type="button" size="sm" disabled={mutation.isPending}
                  onClick={() => mutation.mutate({ id: brief.id, changes: { sales_notes: drafts[brief.id] ?? (brief.sales_notes || "") } })}>Uložit poznámku</Button>
                {brief.sales_updated_at && <p className="text-xs text-muted-foreground">Poslední změna: {date(brief.sales_updated_at)}</p>}
              </div>}
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  );
}
