# Sběr kontaktů – jak panel běží

Panel na `http://127.0.0.1:4317/` je jeden proces Node (`de-agency-dashboard.mjs`) pod hlídačem
(`run-lead-dashboard.mjs`), spouštěný naplánovanou úlohou „Atmosferi - Lead Dashboard“.
Hlavní vlákno jen odpovídá a rozděluje práci; vše, co dlouho čte, zapisuje nebo čeká na síť, běží ve vláknech.

## Procesy

| Proces | Spouští | Co dělá | Zapisuje do |
| --- | --- | --- | --- |
| Hlídač `run-lead-dashboard.mjs` | úloha Lead Dashboard | spustí panel znovu, když skončí (3 s → 1 min) | `dashboard-node.log` |
| Panel `de-agency-dashboard.mjs` | hlídač | API, rozdělování práce, noční import | plan.sqlite (nastavení, profily) |
| Sběrač Atmosferi `find-business-leads.mjs --continuous` | úloha DE Marketing Agencies (každou minutu) | hledání agentur v Německu | plan.sqlite, `pending/` |
| Obnova katalogů `refresh-lead-catalogs.mjs` | panel | stažení Overture Places (Python + DuckDB) | zrobee-catalog.sqlite, katalogy projektů |

## Vlákna panelu

| Vlákno | Soubor | Co dělá |
| --- | --- | --- |
| Obsluha HTTP | `local-dashboard-http.mjs` | port 4317, statické soubory, uložený přehled, přeposílání na panel |
| Sběr | `lib/work-worker.mjs` | hledání Zrobee a projektů, Bing Maps (obce i mezery), weby katalogů, nové prověření, index kontaktů |
| Katalog | `lib/catalog-worker.mjs` | admin Zrobee (klíč, synchronizace, import), párování s adminem, mapa území, seznam firem, zkracování logu, zálohy |
| Přehledy | `lib/read-worker.mjs` | jen čtení plan.sqlite: plán Atmosferi, historie, přehled projektu |
| Pokrytí | `zrobee-coverage-worker.mjs` | pokrytí podkategorií po zemích (výsledek i na disku `coverage-XX.json`) |

## Databáze (artifacts/private/lead-finder/de-agencies)

- `plan.sqlite` – plán Atmosferi, profily a výsledky hledání, nastavení projektů. Píše sběrač i vlákno sběru.
- `zrobee-catalog.sqlite` – firmy z Overture (`places`), zrcadlo adminu (`admin_leads`, `admin_sync`), importy.
  Hlavní vlákno nedělá checkpoint logu (`wal_autocheckpoint=0`), dělá ho vlákno katalogu.
- `projects/<slug>.sqlite` – katalogy projektů z průvodce.
- `backups/` (o úroveň výš) – týdenní kopie obou databází, drží se dvě poslední.

## Admin Zrobee (Supabase)

- Synchronizace: jednou za hodinu jedním dotazem pro všechny země (`zeme=in.(…)`, kurzor `aktualizovano_at`),
  úplné přečtení jedné země jednou za měsíc; nová země se načítá po minutě, 20 stránek po 1000.
- Import: noční, po 25 firmách přes `commit_katalog_firem_at` (migrace v repu zrobee), přepočet akvizice jednou za dávku,
  přesný bod a adresa firmy.

## Než restartuješ panel po změně

```
node scripts/run-tests.mjs
```

Spustí všechny testy a nakonec druhý panel na portu 4399 (`test-dashboard-start.mjs`), který ověří, že se vůbec rozjede.
Stav běžícího panelu: patička → „Zdraví panelu“, podrobnosti v `dashboard-node.log`.
