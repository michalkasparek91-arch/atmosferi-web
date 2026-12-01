// Attribution signals are saved only with completed enquiries.
// These codes do not prove arrival from Google or another external channel.
export const routeLabels = {
  guide: "Články a průvodce",
  pricing: "Ceník a balíčky",
  unassigned: "Bez přiřazené cesty"
};
export const serviceLabels = {
  web: "Webové projekty", viz: "Vizualizace", mixed: "Web + vizualizace", other: "Neurčeno"
};
export const languageLabels = {
  cs: "Čeština", en: "Angličtina", de: "Němčina",
  nb: "Norština", fr: "Francouzština", other: "Neuvedeno"
};
export const discoveryLabels = {
  "chatgpt": "ChatGPT",
  "gemini": "Gemini",
  "perplexity": "Perplexity",
  "claude": "Claude",
  "copilot": "Microsoft Copilot",
  "other_ai": "Jiný AI asistent",
  "search": "Vyhledávač",
  "recommendation": "Osobní doporučení",
  "social": "Sociální sítě",
  "other": "Jiný zdroj",
  "unknown": "Neuvedeno"
};
export const briefDiscovery = b => Object.hasOwn(discoveryLabels, b.discovery_source || "") ? b.discovery_source : "unknown";
const allowedGuides = new Set([
  "guide_article", "guide_digital", "guide_visualisation", "guide_development",
  "guide_technical", "guides_hub", "guides_digital", "guides_visualisation",
  "guides_development", "guides_technical"
]);
const allowedPackages = new Set(["portfolio","practice","launch"]);
export const briefRoute = b =>
  allowedGuides.has(b.guide_origin || "") ? "guide" :
    allowedPackages.has(b.pricing_package || "") ? "pricing" : "unassigned";
export const briefService = b => {
  // The backend normalizes the transport mode to web/viz. For new form-builder
  // enquiries, actual selections are stronger evidence than this fallback.
  if (b.source === "brief-builder" && Array.isArray(b.selected_needs)) {
    const web = b.selected_needs.includes("Website");
    const viz = b.selected_needs.includes("Visualisation") ||
      b.selected_needs.includes("Film or 360° tour");
    if (web && viz) return "mixed";
    if (web) return "web";
    if (viz) return "viz";
    return "other"; // Empty or 'Not sure yet' never masquerades as website.
  }
  return b.mode === "web" || b.mode === "viz" ? b.mode : "other";
};
export const briefLanguage = b =>
  Object.hasOwn(languageLabels, b.language || "") ? b.language : "other";
export function briefOverview(briefs, period = "30", now = Date.now()) {
  const cutoff = period === "30" ? now - 30 * 86400000
    : period === "90" ? now - 90 * 86400000 : null;
  const included = briefs.filter(b => b.sales_stage !== "test" &&
    (cutoff === null || (Number.isFinite(Date.parse(b.created_at)) && Date.parse(b.created_at) >= cutoff)));
  const aggregate = (mapper, labels) => {
    const rows = Object.entries(labels).map(([key,label]) =>
      ({ key, label, submissions: 0, proposals: 0, won: 0, valuedWins: 0, wonCents: 0 }));
    const byKey = new Map(rows.map(r => [r.key,r]));
    for (const b of included) {
      const row = byKey.get(mapper(b));
      row.submissions++;
      if (b.sales_stage === "proposal") row.proposals++;
      if (b.sales_stage === "won") {
        row.won++;
        if (b.won_amount_eur !== null && b.won_amount_eur !== undefined &&
            Number.isFinite(Number(b.won_amount_eur))) {
          row.valuedWins++;
          row.wonCents += Math.round(Number(b.won_amount_eur) * 100);
        }
      }
    }
    return rows;
  };
  return {
    submissions: included.length,
    service: aggregate(briefService, serviceLabels),
    route: aggregate(briefRoute, routeLabels),
    language: aggregate(briefLanguage, languageLabels),
    discovery: aggregate(briefDiscovery, discoveryLabels)
  };
}
