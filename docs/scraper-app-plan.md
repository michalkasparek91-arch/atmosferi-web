# Návrh univerzální aplikace pro sběr firemních kontaktů

## Jak by se aplikace používala

Na ploše zůstane jeden zástupce. V aplikaci vyberu projekt, zemi a jeden nebo více oborů. Hned vidím, odkud pochází seznam obcí, jak je úplný, kolik obcí a zdrojů výběr zahrnuje a kam budou výsledky patřit. Můžu spustit malou ukázku nebo rovnou celý plán. Po zavření okna sběr pokračuje.

Přehled ukáže právě zpracovávanou obec, počet nových unikátních kontaktů potvrzených cílovým systémem a pokrytí aktuální verze plánu. Kliknutím na obec, zdroj nebo důvod vyřazení otevřu konkrétní weby. U firmy uvidím nalezený e-mail, pobočku, doklad oboru, odkaz na kontaktní stránku a výsledek importu. Mohu opravit zařazení nebo zopakovat jen neúspěšné kontroly. Výrazy a výkon otevřu v pokročilém nastavení.

## Doporučené pořadí

| Krok | Co doplnit | Jak poznáme, že funguje |
| --- | --- | --- |
| 1. Vysvětlit každý výsledek | Propojit vyhledávací dotaz, nalezený web, kontrolu, rozhodnutí o pobočce a potvrzení importu. Evidovat nové záznamy, duplicity, dočasné chyby a kontakty čekající na prověření. Přidat opakování vybraných neúspěchů. | U kteréhokoli řádku lze zjistit, kde skončil. Opakovaný import po výpadku vytvoří jednu firmu a zachová ruční opravu. |
| 2. Přidávat země jako datové balíčky | U každé země popsat jazyky a zápisy názvů, registr a identifikátory obcí, územní členění, adresy, telefonní předvolby, obvyklé kontaktní stránky a podporované zdroje. Podporovat také vlastní seznam obcí. | Na výběru země je vidět původ a datum registru. U neúplného seznamu je pokrytí výslovně vztažené k tomuto seznamu. Stejnojmenné obce a pobočky mají samostatné výsledky. |
| 3. Přidávat kategorie přes profily projektů | Profil nese stabilní ID kategorie, místní názvy, vyhledávací výrazy, znaky skutečného poskytovatele služby a cílovou kategorii v adminu. Atmosferi a Zrobee sdílejí stažení veřejné stránky. Každý projekt má vlastní členství firmy v kategoriích, kontrolu výsledku a export. | Stejný web v různých projektech nebo více oborech zůstane správně zařazený. Více poboček jedné organizace lze odlišit i při společné doméně. |
| 4. Přidávat zdroje a škálovat běhy | Každý zdroj má vlastní stránkování, limity a obnovení. Oddělit frontu vyhledávání, kontroly webů a importu. Kapacitu přidělovat podle délky front, odezvy, paměti a skutečných přírůstků. Uložit verzi plánu i přesnou pozici každého dotazu. | Zavření aplikace, restart PC, opakovaná stránka a nedostupný admin neztratí přijatou práci. V panelu lze odlišit vyčerpání výsledků od výpadku nebo limitu poskytovatele. |
| 5. Usnadnit provoz na dalším počítači | Přidat instalátor, aktualizace s návratem k předchozí verzi, zálohu a obnovu konfigurace a front, bezpečné spárování cílového adminu a diagnostický export bez přihlašovacích údajů. | Na čistém PC lze aplikaci nainstalovat, obnovit plán a projít od vyhledání k potvrzenému importu bez pomoci Codexu. |

## Jak měřit kvalitu

- **Extrakce e-mailu** – z předem ručně ověřených webů s veřejnou firemní adresou, u kolika jsme získali správný e-mail. Do vzorku zahrnout také aliasy, kontaktní podstránky a více poboček.
- **Přesnost zařazení** – z navržených kontaktů, kolik podle ruční kontroly skutečně patří firmě ze zvoleného oboru a lokality. Zahrnout adresáře, dodavatele webu a firmy, které ve městě pouze obsluhují klienty.
- **Přínos zdroje** – počet nových unikátních kontaktů potvrzených adminem na 100 zkontrolovaných webů a na hodinu běhu. Nálezy stejné firmy napříč zdroji vykázat zvlášť.
- **Pokrytí plánu** – počet obcí s dokončenými dotazy dělit počtem obcí aktuálního plánu. Uchovat výsledky předchozích verzí i při přidání dalšího výrazu.

Jako první pilot doporučuji německé marketingové agentury a jednu českou řemeslnou podkategorii Zrobee. Oba piloty by měly mít stejný ovládací postup a oddělené výsledky. Přidávání dalších zemí a oborů pak lze ověřovat na ručně označených vzorcích před porovnáním rychlosti a výtěžnosti.
