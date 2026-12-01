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
import { BriefFinancialSummary, BriefFinancialEditor } from "@/components/admin/BriefFinancials";
import { BriefSourceOverview } from "@/components/admin/BriefSourceOverview";
import { briefService, serviceLabels } from "@/lib/briefOverview.mjs";

type Stage = "new" | "contacted" | "proposal" | "won" | "lost" | "test";
type Brief = {
  id: string; created_at: string; name: string | null; email: string;
  mode: string; summary: string; source: string; status: string;
  sales_stage: Stage; sales_notes: string | null; sales_updated_at: string | null;
  pricing_package: string | null; guide_origin: string | null; language: string | null;
  next_action_on: string | null;
  quoted_amount_eur: number | null;
  won_amount_eur: number | null;
  selected_needs: string[] | null;
  discovery_source: string | null;
};
const labels: Record<Stage, string> = {
  new: "Nová", contacted: "Kontaktováno", proposal: "Nabídka odeslána",
  won: "Získaná zakázka", lost: "Nezískaná", test: "Test / spam"
};
const stages = Object.keys(labels) as Stage[];
const date = (value: string) => new Intl.DateTimeFormat("cs-CZ", { dateStyle: "medium", timeStyle: "short" }).format(new Date(value));
const localDay = (value: Date) => [
  value.getFullYear(),
  String(value.getMonth() + 1).padStart(2, "0"),
  String(value.getDate()).padStart(2, "0")
].join("-");
const isOpenStage = (stage: Stage) => stage === "new" || stage === "contacted" || stage === "proposal";
const isDue = (brief: Brief, today: string) =>
  isOpenStage(brief.sales_stage) && !!brief.next_action_on && brief.next_action_on <= today;
const isUnreviewed = (brief: Brief) =>
  brief.sales_stage === "new" && Date.now() - new Date(brief.created_at).getTime() >= 48 * 60 * 60 * 1000;

export default function AdminBriefs() {
  // Generated Supabase TS schema has not yet been refreshed for this private view.
  const client = supabase as any;
  const queryClient = useQueryClient();
  const [filter, setFilter] = useState<Stage | "all" | "due" | "unreviewed">("all");
  const [search, setSearch] = useState("");
  const [expanded, setExpanded] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const today = localDay(new Date());
  const briefsQuery = useQuery({
    queryKey: ["atmosferi-project-brief-pipeline"],
    queryFn: async (): Promise<Brief[]> => {
      // security_invoker view respects owner-only RLS and excludes IP hashes.
      const { data, error } = await client.from("atmosferi_brief_pipeline")
        .select("id,created_at,name,email,mode,summary,source,status,sales_stage,sales_notes,sales_updated_at,pricing_package,guide_origin,language,next_action_on,quoted_amount_eur,won_amount_eur,selected_needs,discovery_source")
        .order("created_at", { ascending: false }).limit(300);
      if (error) throw error;
      return (data || []) as Brief[];
    }
  });
  const mutation = useMutation({
    mutationFn: async ({ id, changes }: { id: string; changes: Partial<Pick<Brief, "sales_stage" | "sales_notes" | "next_action_on" | "quoted_amount_eur" | "won_amount_eur">> }) => {
      const { error } = await client.from("project_briefs")
        .update({ ...changes, sales_updated_at: new Date().toISOString() })
        .eq("id", id).select("id").single();
      // Report success only when a record was actually updated.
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
    won: briefs.filter(b => b.sales_stage === "won").length,
    due: briefs.filter(b => isDue(b, today)).length,
    unreviewed: briefs.filter(isUnreviewed).length
  }), [briefs, today]);
  const shown = briefs.filter(b => {
    if (filter === "due" && !isDue(b, today)) return false;
    if (filter === "unreviewed" && !isUnreviewed(b)) return false;
    if (filter !== "all" && filter !== "due" && filter !== "unreviewed" && b.sales_stage !== filter) return false;
    const q = search.toLocaleLowerCase("cs").trim();
    return !q || [b.name, b.email, b.summary, b.pricing_package, b.guide_origin]
      .some(v => String(v || "").toLocaleLowerCase("cs").includes(q));
  }).sort((a, b) => {
    const aDue = isDue(a, today), bDue = isDue(b, today);
    if (aDue !== bDue) return aDue ? -1 : 1;
    if (aDue && bDue) return (a.next_action_on || "").localeCompare(b.next_action_on || "");
    const aOld = isUnreviewed(a), bOld = isUnreviewed(b);
    if (aOld !== bOld) return aOld ? -1 : 1;
    return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
  });
  return (
    <div className="space-y-6 max-w-7xl mx-auto">
      <AdminPageHeader icon={Inbox} title="Poptávky" subtitle="Odeslané formuláře, obchodní stav a interní poznámky. Stav e-mailového upozornění zůstává oddělený." />
      <div className="grid gap-3 grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
        {([
          ["Záznamy bez testů", totals.total],
          ["Nové a rozpracované", totals.open],
          ["Nabídky odeslané", totals.proposals],
          ["Získané zakázky", totals.won],
          ["K řešení dnes", totals.due],
          ["Nové přes 48 h", totals.unreviewed]
        ] as const).map(([label, count]) => (
          <Card key={label} className="rounded-xl shadow-none">
            <CardContent className="p-5">
              <p className="text-xs text-muted-foreground">{label}</p>
              <p className="text-3xl font-semibold mt-2">{count}</p>
            </CardContent>
          </Card>
        ))}
      </div>
      <BriefFinancialSummary briefs={briefs} />
      <BriefSourceOverview briefs={briefs} />
      <p className="text-xs text-muted-foreground">Přehled vychází z nejnovějších až 300 poptávek. Zakázku označte jako získanou teprve po potvrzení. Míru konverze návštěvnosti bez spolehlivého měření neodhaduji.</p>
      <div className="flex flex-col sm:flex-row gap-3">
        <Input aria-label="Hledat poptávku" className="sm:max-w-sm" placeholder="Hledat klienta, zakázku nebo zdroj..." value={search} onChange={e => setSearch(e.target.value)} />
        <select aria-label="Obchodní stav" className="h-10 rounded-md border border-input bg-background px-3 text-sm" value={filter} onChange={e => setFilter(e.target.value as Stage | "all" | "due" | "unreviewed")}>
          <option value="all">Všechny stavy</option>
          <option value="due">K řešení dnes / po termínu</option>
          <option value="unreviewed">Nové déle než 48 hodin</option>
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
                  <p className="text-xs text-muted-foreground mt-1">{date(brief.created_at)} · {serviceLabels[briefService(brief)] || "Neurčeno"} · {brief.source}</p>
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
                {Array.isArray(brief.selected_needs) && brief.selected_needs.length > 0 && <span>Zvolená služba: {brief.selected_needs.join(", ")}</span>}
                {brief.next_action_on && <span>Další kontakt: {brief.next_action_on}</span>}
                {brief.quoted_amount_eur !== null && <span>Nabídka: {new Intl.NumberFormat("cs-CZ", { style: "currency", currency: "EUR" }).format(Number(brief.quoted_amount_eur))}</span>}
                {brief.won_amount_eur !== null && <span>Zakázka: {new Intl.NumberFormat("cs-CZ", { style: "currency", currency: "EUR" }).format(Number(brief.won_amount_eur))}</span>}
              </div>
              {isDue(brief, today) && <p className="text-sm font-semibold text-amber-700">Kontaktování je naplánované na dnes nebo už po termínu.</p>}
              {isUnreviewed(brief) && <p className="text-sm font-medium text-amber-700">Tato nová poptávka zatím nemá zaznamenané zpracování více než 48 hodin.</p>}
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
                <div>
                  <label className="block text-sm font-medium mb-2" htmlFor={"next-action-" + brief.id}>Další kontaktování</label>
                  <input id={"next-action-" + brief.id} type="date"
                    className="h-10 rounded-md border border-input bg-background px-3 text-sm max-w-full"
                    value={brief.next_action_on || ""} disabled={mutation.isPending}
                    onChange={e => mutation.mutate({ id: brief.id, changes: { next_action_on: e.target.value || null } })} />
                  <p className="text-xs text-muted-foreground mt-1">Datum slouží jen pro přehled v administraci. Automatický e-mail klientovi se neposílá.</p>
                </div>
                <BriefFinancialEditor
                  brief={brief}
                  disabled={mutation.isPending}
                  onSave={values => mutation.mutate({ id: brief.id, changes: values })}
                />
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
